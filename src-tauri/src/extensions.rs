use crate::database::{self, BackupRow};
use crate::error::{ApiError, AppResult};
use crate::fsutil::{
    compact_json, directory, hash_hex, iso_from_ms, now_ms, path_string, read_text, replace_text,
    MIB,
};
use crate::locations::{revision, target_id, Locations};
use crate::models::StateResponse;
use crate::store::Store;
use crate::validation::{cached_regex, validate_extension};
use serde::Serialize;
use serde_json::{json, Value};
use std::fs::{self, Metadata};
use std::path::{Path, PathBuf};
use uuid::Uuid;

const FIXED_PROJECT: [(&str, &str); 3] = [
    ("AGENTS.md", "agentsMd"),
    (".claude/AGENTS.md", "agentsMd"),
    (".worktreeinclude", "worktreeInclude"),
];

#[derive(Debug, Clone, Serialize)]
pub struct ExtensionList {
    pub paths: Vec<String>,
    pub root: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionFile {
    pub path: String,
    pub content: String,
    pub revision: String,
    pub exists: bool,
}

struct Spec {
    folder: &'static str,
    suffix: &'static str,
    nested: bool,
    skill: bool,
}

fn spec(kind: &str) -> Option<Spec> {
    let (folder, suffix, nested, skill) = match kind {
        "skills" => ("skills", "/SKILL.md", false, true),
        "commands" => ("commands", ".md", true, false),
        "agents" => ("agents", ".md", true, false),
        "rules" => ("rules", ".md", true, false),
        "workflows" => ("workflows", ".js", false, false),
        "outputStyles" => ("output-styles", ".md", false, false),
        "themes" => ("themes", ".json", false, false),
        _ => return None,
    };
    Some(Spec {
        folder,
        suffix,
        nested,
        skill,
    })
}

fn is_uuid(value: &str) -> bool {
    cached_regex(r"^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$")
        .map(|r| r.is_match(value))
        .unwrap_or(false)
}

/// Same rule as `validName` in server/extensions.mjs: 1–64 characters of
/// letters, digits, underscores, hyphens and interior dots; no trailing dot
/// and no Windows device names.
pub fn valid_name(name: &str) -> bool {
    if name.is_empty() || name.ends_with('.') {
        return false;
    }
    let Some(re) = cached_regex(r"^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,63}$") else {
        return false;
    };
    if !re.is_match(name) {
        return false;
    }
    let lower = name.to_lowercase();
    let stem = lower.split('.').next().unwrap_or("");
    if matches!(stem, "con" | "prn" | "aux" | "nul") {
        return false;
    }
    for prefix in ["com", "lpt"] {
        if let Some(rest) = stem.strip_prefix(prefix) {
            if rest.len() == 1 && matches!(rest.as_bytes()[0], b'1'..=b'9') {
                return false;
            }
        }
    }
    true
}

/// Map an allow-listed relative path (forward-slash separated, relative to the
/// user `.claude` directory or the project root) to its content kind.
pub fn classify(base: &str, path: &str) -> Option<&'static str> {
    if !matches!(base, "user" | "project") {
        return None;
    }
    if path.is_empty() || path.len() > 512 || path.contains('\\') || path.contains('\0') {
        return None;
    }
    if base == "project" {
        if let Some((_, kind)) = FIXED_PROJECT.iter().find(|(p, _)| *p == path) {
            return Some(kind);
        }
    }
    let parts: Vec<&str> = path.split('/').collect();
    if parts.iter().any(|p| p.is_empty() || *p == "." || *p == "..") {
        return None;
    }
    let rest: &[&str] = if base == "project" {
        if parts.first() != Some(&".claude") {
            return None;
        }
        &parts[1..]
    } else {
        &parts[..]
    };
    let kind = match *rest.first()? {
        "skills" => "skills",
        "commands" => "commands",
        "agents" => "agents",
        "rules" => "rules",
        "workflows" => "workflows",
        "output-styles" => "outputStyles",
        "themes" => "themes",
        _ => return None,
    };
    if kind == "themes" && base == "project" {
        return None;
    }
    let s = spec(kind)?;
    if s.skill {
        if rest.len() != 3 || rest[2] != "SKILL.md" || !valid_name(rest[1]) {
            return None;
        }
    } else if s.nested {
        let names = &rest[1..];
        if names.is_empty() || names.len() > 6 {
            return None;
        }
        let last = names.last()?;
        if !last.ends_with(s.suffix) || last.len() <= s.suffix.len() {
            return None;
        }
        if names.iter().any(|name| !valid_name(name)) {
            return None;
        }
    } else if rest.len() == 2 {
        let name = rest[1];
        if !name.ends_with(s.suffix) || name.len() <= s.suffix.len() || !valid_name(name) {
            return None;
        }
    } else {
        return None;
    }
    Some(kind)
}

fn base_root<'a>(loc: &'a Locations, base: &str) -> AppResult<&'a Path> {
    match base {
        "user" => Ok(&loc.user_dir),
        "project" => Ok(&loc.project),
        _ => Err(ApiError::new(400, "无效的扩展文件范围。")),
    }
}

fn scope_id(base: &str, kind: &str) -> String {
    format!("ext:{base}:{kind}")
}

fn full_path(root: &Path, rel: &str) -> PathBuf {
    let mut path = root.to_path_buf();
    for part in rel.split('/') {
        path.push(part);
    }
    path
}

fn created_name(kind: &str, path: &str) -> String {
    let parts: Vec<&str> = path.split('/').collect();
    match kind {
        "skills" => parts
            .get(parts.len().saturating_sub(2))
            .copied()
            .unwrap_or("")
            .to_string(),
        _ => {
            let last = parts.last().copied().unwrap_or("");
            let suffix = match kind {
                "commands" | "agents" | "rules" | "outputStyles" => ".md",
                "workflows" => ".js",
                "themes" => ".json",
                _ => "",
            };
            last.strip_suffix(suffix).unwrap_or(last).to_string()
        }
    }
}

fn reserved_name(kind: &str, name: &str) -> bool {
    let lower = name.to_lowercase();
    match kind {
        "skills" => lower == "synced" || lower == "anthropic-skills",
        "commands" | "workflows" => lower == "anthropic-skills",
        _ => false,
    }
}

#[cfg(unix)]
fn is_hard_linked(meta: &Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    meta.nlink() != 1
}

#[cfg(not(unix))]
fn is_hard_linked(_meta: &Metadata) -> bool {
    false
}

fn is_regular_no_follow(path: &Path) -> bool {
    match fs::symlink_metadata(path) {
        Ok(meta) => meta.is_file() && !meta.file_type().is_symlink() && !is_hard_linked(&meta),
        Err(_) => false,
    }
}

fn regular_file(path: &Path) -> AppResult<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_file() || is_hard_linked(&meta) {
                return Err(ApiError::new(403, "目标文件不是普通文件或为链接，已停止访问。"));
            }
            Ok(true)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
    }
}

/// Walk directory components below `root` without following symlinks. Returns
/// false when a component is missing and creation was not requested.
fn check_dirs(root: &Path, parts: &[&str], create: bool) -> AppResult<bool> {
    if !directory(root, create)? {
        return Ok(false);
    }
    let mut current = root.to_path_buf();
    for part in parts {
        current.push(part);
        match fs::symlink_metadata(&current) {
            Ok(meta) => {
                if meta.file_type().is_symlink() || !meta.is_dir() {
                    return Err(ApiError::new(403, "目标目录不是普通目录或为符号链接，已停止访问。"));
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if !create {
                    return Ok(false);
                }
                #[cfg(unix)]
                {
                    use std::os::unix::fs::DirBuilderExt;
                    fs::DirBuilder::new()
                        .mode(0o700)
                        .create(&current)
                        .map_err(|e| ApiError::new(500, format!("无法创建目录：{e}")))?;
                }
                #[cfg(not(unix))]
                {
                    fs::DirBuilder::new()
                        .create(&current)
                        .map_err(|e| ApiError::new(500, format!("无法创建目录：{e}")))?;
                }
            }
            Err(e) => return Err(e.into()),
        }
    }
    Ok(true)
}

fn parent_parts(path: &str) -> Vec<&str> {
    let mut parts: Vec<&str> = path.split('/').collect();
    parts.pop();
    parts
}

fn walk_nested(
    dir: &Path,
    rel: &str,
    suffix: &str,
    depth: usize,
    visited: &mut usize,
    out: &mut Vec<String>,
) -> AppResult<()> {
    let entries = fs::read_dir(dir).map_err(|e| ApiError::new(500, format!("无法读取目录：{e}")))?;
    for entry in entries {
        let entry = entry.map_err(|e| ApiError::new(500, format!("无法读取目录：{e}")))?;
        *visited += 1;
        if *visited > 10000 {
            return Err(ApiError::new(413, "目录中的文件过多，无法列出。"));
        }
        let file_type = entry
            .file_type()
            .map_err(|e| ApiError::new(500, format!("无法读取目录：{e}")))?;
        let name = entry.file_name().to_string_lossy().to_string();
        if file_type.is_file() {
            if valid_name(&name)
                && name.ends_with(suffix)
                && name.len() > suffix.len()
                && is_regular_no_follow(&entry.path())
            {
                out.push(format!("{rel}/{name}"));
            }
        } else if file_type.is_dir() && depth < 5 && valid_name(&name) {
            walk_nested(
                &entry.path(),
                &format!("{rel}/{name}"),
                suffix,
                depth + 1,
                visited,
                out,
            )?;
        }
    }
    Ok(())
}

pub fn list(store: &Store, base: &str, kind: &str) -> AppResult<ExtensionList> {
    let root = base_root(store.loc, base)?;
    if kind == "projectExtra" {
        if base != "project" {
            return Err(ApiError::new(400, "项目补充文件仅支持项目级范围。"));
        }
        return Ok(ExtensionList {
            paths: FIXED_PROJECT.iter().map(|(path, _)| path.to_string()).collect(),
            root: path_string(root),
        });
    }
    let Some(s) = spec(kind) else {
        return Err(ApiError::new(400, "未知的扩展文件类型。"));
    };
    if kind == "themes" && base != "user" {
        return Err(ApiError::new(400, "终端主题仅支持用户级范围。"));
    }
    let dir_rel = if base == "project" {
        format!(".claude/{}", s.folder)
    } else {
        s.folder.to_string()
    };
    let dir_parts: Vec<&str> = dir_rel.split('/').collect();
    if !check_dirs(root, &dir_parts, false)? {
        return Ok(ExtensionList {
            paths: Vec::new(),
            root: path_string(root),
        });
    }
    let dir = full_path(root, &dir_rel);
    let mut paths: Vec<String> = Vec::new();
    let mut visited = 0usize;
    if s.skill {
        let entries =
            fs::read_dir(&dir).map_err(|e| ApiError::new(500, format!("无法读取目录：{e}")))?;
        for entry in entries {
            let entry = entry.map_err(|e| ApiError::new(500, format!("无法读取目录：{e}")))?;
            visited += 1;
            if visited > 10000 {
                return Err(ApiError::new(413, "目录中的文件过多，无法列出。"));
            }
            let file_type = entry
                .file_type()
                .map_err(|e| ApiError::new(500, format!("无法读取目录：{e}")))?;
            if !file_type.is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if !valid_name(&name) {
                continue;
            }
            if is_regular_no_follow(&entry.path().join("SKILL.md")) {
                paths.push(format!("{dir_rel}/{name}/SKILL.md"));
            }
        }
    } else if s.nested {
        walk_nested(&dir, &dir_rel, s.suffix, 0, &mut visited, &mut paths)?;
    } else {
        let entries =
            fs::read_dir(&dir).map_err(|e| ApiError::new(500, format!("无法读取目录：{e}")))?;
        for entry in entries {
            let entry = entry.map_err(|e| ApiError::new(500, format!("无法读取目录：{e}")))?;
            visited += 1;
            if visited > 10000 {
                return Err(ApiError::new(413, "目录中的文件过多，无法列出。"));
            }
            let file_type = entry
                .file_type()
                .map_err(|e| ApiError::new(500, format!("无法读取目录：{e}")))?;
            if !file_type.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if valid_name(&name)
                && name.ends_with(s.suffix)
                && name.len() > s.suffix.len()
                && is_regular_no_follow(&entry.path())
            {
                paths.push(format!("{dir_rel}/{name}"));
            }
        }
    }
    paths.sort();
    Ok(ExtensionList {
        paths,
        root: path_string(root),
    })
}

pub fn read(store: &Store, base: &str, path: &str) -> AppResult<ExtensionFile> {
    let kind = classify(base, path).ok_or_else(|| ApiError::new(403, "此范围不允许访问该路径。"))?;
    let root = base_root(store.loc, base)?;
    let full = full_path(root, path);
    let _ = check_dirs(root, &parent_parts(path), false)?;
    let _ = regular_file(&full)?;
    let raw = read_text(&full, 2 * MIB)?;
    let project = store.project();
    let sid = scope_id(base, kind);
    let exists = raw.is_some();
    let rev = revision(&full, &sid, &project, raw.as_deref());
    Ok(ExtensionFile {
        path: path.to_string(),
        content: raw.unwrap_or_default(),
        revision: rev,
        exists,
    })
}

fn write_impl(
    store: &Store,
    base: &str,
    path: &str,
    expected_revision: &str,
    content: Option<&str>,
    restore_id: Option<&str>,
) -> AppResult<StateResponse> {
    let kind = classify(base, path).ok_or_else(|| ApiError::new(403, "此范围不允许访问该路径。"))?;
    let root = base_root(store.loc, base)?;
    let full = full_path(root, path);
    check_dirs(root, &parent_parts(path), true)?;
    let _ = regular_file(&full)?;
    let raw = read_text(&full, 2 * MIB)?;
    let project = store.project();
    let sid = scope_id(base, kind);
    let current_revision = revision(&full, &sid, &project, raw.as_deref());
    if current_revision != expected_revision {
        return Err(ApiError::new(409, "磁盘文件已变更，请刷新后再应用。"));
    }
    let digest = target_id(&full, &sid, &project);
    let next_raw: Option<String> = if let Some(id) = restore_id {
        if !is_uuid(id) {
            return Err(ApiError::new(400, "无效的记录编号。"));
        }
        let Some(row) = database::find_backup(store.conn, id)? else {
            return Err(ApiError::new(404, "备份不存在或与当前文件不匹配。"));
        };
        if row.scope != sid || row.target_digest != digest {
            return Err(ApiError::new(404, "备份不存在或与当前文件不匹配。"));
        }
        let parsed: Value = serde_json::from_str(&row.snapshot_json)
            .map_err(|_| ApiError::new(400, "备份内容已更改，校验失败。"))?;
        let computed = hash_hex(&format!("{digest}{}", compact_json(&parsed)));
        if computed != row.checksum {
            return Err(ApiError::new(400, "备份内容已更改，校验失败。"));
        }
        let Some(obj) = parsed.as_object() else {
            return Err(ApiError::new(400, "备份内容已更改，校验失败。"));
        };
        let existed = obj.get("existed").and_then(|v| v.as_bool()).unwrap_or(false);
        if existed != row.existed {
            return Err(ApiError::new(400, "备份内容已更改，校验失败。"));
        }
        let snapshot_raw = match obj.get("raw") {
            Some(Value::String(text)) => Some(text.clone()),
            Some(Value::Null) | None => None,
            _ => return Err(ApiError::new(400, "备份内容已更改，校验失败。")),
        };
        if existed != snapshot_raw.is_some() {
            return Err(ApiError::new(400, "备份内容已更改，校验失败。"));
        }
        snapshot_raw
    } else {
        let text = content.ok_or_else(|| ApiError::new(400, "缺少文件内容。"))?;
        let issues = validate_extension(kind, text);
        if issues.iter().any(|issue| issue.level == "error") {
            return Err(ApiError::with_issues(422, "文件未通过校验。", issues));
        }
        if text.len() > (2 * MIB) as usize {
            return Err(ApiError::new(413, "写入后文件过大。"));
        }
        if raw.is_none() {
            let name = created_name(kind, path);
            if reserved_name(kind, &name) {
                return Err(ApiError::new(400, "这是保留名称，请选择其他名称。"));
            }
            if kind == "agents" && name.starts_with('-') {
                return Err(ApiError::new(400, "子代理名称不能以 - 开头"));
            }
        }
        Some(text.to_string())
    };
    if let Some(text) = &next_raw {
        if text.len() > (2 * MIB) as usize {
            return Err(ApiError::new(413, "写入后文件过大。"));
        }
    }
    if next_raw == raw {
        return store.state();
    }
    directory(&store.loc.private_dir, true)?;
    let snapshot = json!({"raw": raw.clone(), "existed": raw.is_some()});
    let snapshot_json = compact_json(&snapshot);
    let checksum = hash_hex(&format!("{digest}{snapshot_json}"));
    let ms = now_ms();
    let project_key = if base == "project" { project.clone() } else { String::new() };
    let row = BackupRow {
        id: Uuid::new_v4().to_string(),
        scope: sid,
        target_digest: digest,
        project_key: project_key.clone(),
        created_at: iso_from_ms(ms),
        created_ms: ms,
        existed: raw.is_some(),
        snapshot_json,
        checksum,
        path: path.to_string(),
    };
    database::insert_backup(store.conn, &row, &project_key, "native")?;
    replace_text(&full, next_raw.as_deref(), raw.as_deref())?;
    store.state()
}

pub fn write(
    store: &Store,
    base: &str,
    path: &str,
    expected_revision: &str,
    content: &str,
) -> AppResult<StateResponse> {
    write_impl(store, base, path, expected_revision, Some(content), None)
}

pub fn restore(
    store: &Store,
    base: &str,
    path: &str,
    expected_revision: &str,
    id: &str,
) -> AppResult<StateResponse> {
    write_impl(store, base, path, expected_revision, None, Some(id))
}
