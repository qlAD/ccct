use crate::catalog::Catalog;
use crate::database::{self, BackupRow};
use crate::error::{ApiError, AppResult};
use crate::fsutil::{
    compact_json, directory, hash_hex, iso_from_ms, list, now_iso, now_ms, parse_object, path_string,
    pretty_json, read_text, replace_text, MIB,
};
use crate::locations::{
    is_global_scope, is_instruction_scope, is_mcp_scope, is_project_scope, is_readonly_scope,
    revision, target_id, Locations, PROJECT_CONFLICT, TARGETS,
};
use crate::models::{BackupMeta, DeviceSettings, Profile, ScopeState, StateResponse};
use crate::validation::{cached_regex, validate_scope};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use uuid::Uuid;

fn is_uuid(value: &str) -> bool {
    cached_regex(r"^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$")
        .map(|r| r.is_match(value))
        .unwrap_or(false)
}

pub fn scope_default(scope: &str) -> Value {
    if is_instruction_scope(scope) {
        json!({ "content": "" })
    } else if is_mcp_scope(scope) {
        json!({ "mcpServers": {} })
    } else if scope == "keybindings" {
        json!({ "bindings": [] })
    } else {
        json!({})
    }
}

/* --------------------------- device settings --------------------------- */

pub fn read_device_settings(private_dir: &Path) -> DeviceSettings {
    let path = private_dir.join("device-settings.json");
    match read_text(&path, MIB) {
        Ok(Some(text)) => match serde_json::from_str::<DeviceSettings>(&text) {
            Ok(mut s) => {
                if s.version == 0 {
                    s.version = 1;
                }
                s
            }
            Err(_) => DeviceSettings { version: 1, last_project: None, close_behavior: None },
        },
        _ => DeviceSettings { version: 1, last_project: None, close_behavior: None },
    }
}

pub fn write_device_settings(private_dir: &Path, settings: &DeviceSettings) -> AppResult<()> {
    directory(private_dir, true)?;
    let path = private_dir.join("device-settings.json");
    let current = match read_text(&path, MIB) {
        Ok(v) => v,
        Err(_) => return Err(ApiError::new(403, "设备设置文件无法读取。")),
    };
    let value = serde_json::to_value(settings).unwrap_or(json!({}));
    let text = pretty_json(&value);
    if current.as_deref() == Some(text.as_str()) {
        return Ok(());
    }
    replace_text(&path, Some(&text), current.as_deref())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

/* ------------------------------ validation ----------------------------- */

pub fn check_value(scope: &str, value: &Value, applying: bool, catalog: &Catalog) -> AppResult<()> {
    if !TARGETS.contains(&scope) {
        return Err(ApiError::new(400, "未知配置范围。"));
    }
    if !value.is_object() {
        return Err(ApiError::new(400, "配置必须是 JSON 对象。"));
    }
    crate::fsutil::check_tree(value, 0)?;
    let markdown = is_instruction_scope(scope);
    if !markdown && pretty_json(value).len() > (2 * MIB) as usize {
        return Err(ApiError::new(413, "配置超过 2 MiB。"));
    }
    if scope == "global" {
        let allowed = catalog.global_key_set();
        if value
            .as_object()
            .map(|o| o.keys().any(|k| !allowed.contains(k.as_str())))
            .unwrap_or(false)
        {
            return Err(ApiError::new(400, "仅允许写入官方公开的全局偏好。"));
        }
    }
    if is_mcp_scope(scope)
        && scope != "mcp"
        && value
            .as_object()
            .map(|o| o.keys().any(|k| k != "mcpServers" && k != "$schema"))
            .unwrap_or(false)
    {
        return Err(ApiError::new(400, "该范围只允许修改 mcpServers。"));
    }
    if applying || markdown {
        let issues = validate_scope(value, scope, catalog);
        if issues.iter().any(|i| i.level == "error") {
            return Err(ApiError::with_issues(422, "配置未通过校验。", issues));
        }
    }
    Ok(())
}

/* ------------------------- policy / shared views ----------------------- */

fn merge_policy(base: &Value, patch: &Value, depth: usize) -> Value {
    let mut result = base.as_object().cloned().unwrap_or_default();
    let Some(patch_obj) = patch.as_object() else {
        return Value::Object(result);
    };
    for (k, v) in patch_obj {
        let prev = result.get(k).cloned();
        if depth == 0 && (k == "modelPicker" || k == "fallbackModel") {
            result.insert(k.clone(), v.clone());
        } else if matches!((&prev, v), (Some(Value::Array(_)), Value::Array(_))) {
            let prev_arr = prev.as_ref().and_then(|p| p.as_array()).cloned().unwrap_or_default();
            let v_arr = v.as_array().cloned().unwrap_or_default();
            let mut seen: HashSet<String> = HashSet::new();
            let mut merged = Vec::new();
            for item in prev_arr.into_iter().chain(v_arr) {
                let key = compact_json(&item);
                if seen.insert(key) {
                    merged.push(item);
                }
            }
            result.insert(k.clone(), Value::Array(merged));
        } else if let (Some(Value::Object(_)), Value::Object(_)) = (&prev, v) {
            let prev_obj = prev.clone().unwrap_or(json!({}));
            let merged = if depth == 0 && (k == "extraKnownMarketplaces" || k == "managedMcpServers") {
                let mut m = prev_obj.as_object().cloned().unwrap_or_default();
                if let Some(vo) = v.as_object() {
                    for (kk, vv) in vo {
                        m.insert(kk.clone(), vv.clone());
                    }
                }
                Value::Object(m)
            } else {
                merge_policy(&prev_obj, v, depth + 1)
            };
            result.insert(k.clone(), merged);
        } else {
            result.insert(k.clone(), v.clone());
        }
    }
    Value::Object(result)
}

fn read_policy(path: &Path, dir: &Path) -> AppResult<ScopeState> {
    let drop_ins = dir.join("managed-settings.d");
    let mut files: Vec<std::path::PathBuf> = vec![path.to_path_buf()];
    if directory(dir, false)? {
        for name in list(&drop_ins)? {
            if name.starts_with('.') || !name.ends_with(".json") {
                continue;
            }
            files.push(drop_ins.join(name));
        }
    }
    let mut sources: Vec<String> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    let mut value = json!({});
    for file in files {
        let raw = match read_text(&file, 2 * MIB) {
            Ok(v) => v,
            Err(_) => {
                errors.push(path_string(&file));
                continue;
            }
        };
        let Some(raw) = raw else { continue };
        sources.push(path_string(&file));
        match parse_object(&raw) {
            Ok(parsed) => value = merge_policy(&value, &parsed, 0),
            Err(_) => errors.push(path_string(&file)),
        }
    }
    let mut state = ScopeState {
        path: path_string(path),
        readonly: true,
        exists: !sources.is_empty(),
        revision: hash_hex(&pretty_json(&value)),
        value,
        error: None,
        raw: None,
        sources: Some(sources),
    };
    if !errors.is_empty() {
        state.error = Some(format!("部分托管策略无法读取或解析：{}", errors.join("、")));
    }
    Ok(state)
}

struct SharedCache {
    raw_loaded: bool,
    raw: Option<String>,
    data: Option<Value>,
}

fn project_entry(data: &Value, project: &str) -> AppResult<(String, Option<Value>, Map<String, Value>)> {
    let Some(obj) = data.as_object() else {
        return Err(ApiError::new(400, "JSON 顶层必须是对象。"));
    };
    if let Some(projects_val) = obj.get("projects") {
        if !projects_val.is_object() {
            return Err(ApiError::new(400, ".claude.json 中的 projects 须为对象。"));
        }
    }
    let projects = obj
        .get("projects")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();
    let key = if cfg!(windows) {
        let normalized = project.replace('\\', "/").to_lowercase();
        projects
            .keys()
            .find(|path| path.replace('\\', "/").to_lowercase() == normalized)
            .cloned()
            .unwrap_or_else(|| project.replace('\\', "/"))
    } else {
        project.to_string()
    };
    let entry = projects.get(&key).cloned();
    if let Some(v) = &entry {
        if !v.is_object() {
            return Err(ApiError::new(400, "当前项目的全局记录须为对象。"));
        }
    }
    Ok((key, entry, projects))
}

fn select_keys(obj: &Map<String, Value>, keys: &HashSet<&str>) -> Value {
    let mut out = Map::new();
    for (k, v) in obj {
        if keys.contains(k.as_str()) {
            out.insert(k.clone(), v.clone());
        }
    }
    Value::Object(out)
}

fn is_empty_object(v: &Value) -> bool {
    v.as_object().map(|o| o.is_empty()).unwrap_or(false)
}

#[derive(Debug, Clone)]
struct Snapshot {
    // For non-global scopes: Some(None) means the file was absent (JSON null),
    // Some(Some(text)) is the raw file text. None for global-scope views.
    raw: Option<Option<String>>,
    value: Option<Value>,
    had_project: Option<bool>,
    had_projects: Option<bool>,
    existed: bool,
}

impl Snapshot {
    fn to_json(&self) -> Value {
        let mut m = Map::new();
        if let Some(raw) = &self.raw {
            m.insert(
                "raw".into(),
                match raw {
                    Some(s) => Value::String(s.clone()),
                    None => Value::Null,
                },
            );
        } else {
            m.insert("value".into(), self.value.clone().unwrap_or(json!({})));
            if let Some(hp) = self.had_project {
                m.insert("hadProject".into(), Value::Bool(hp));
            }
            if let Some(hps) = self.had_projects {
                m.insert("hadProjects".into(), Value::Bool(hps));
            }
        }
        m.insert("existed".into(), Value::Bool(self.existed));
        Value::Object(m)
    }

    fn from_json(v: &Value) -> Self {
        let obj = v.as_object().cloned().unwrap_or_default();
        let existed = obj.get("existed").and_then(|x| x.as_bool()).unwrap_or(false);
        if let Some(raw) = obj.get("raw") {
            let raw_val = match raw {
                Value::Null => None,
                Value::String(s) => Some(s.clone()),
                _ => None,
            };
            Self {
                raw: Some(raw_val),
                value: None,
                had_project: None,
                had_projects: None,
                existed,
            }
        } else {
            Self {
                raw: None,
                value: Some(obj.get("value").cloned().unwrap_or(json!({}))),
                had_project: obj.get("hadProject").and_then(|x| x.as_bool()),
                had_projects: obj.get("hadProjects").and_then(|x| x.as_bool()),
                existed,
            }
        }
    }
}

fn snapshot(
    scope: &str,
    raw: Option<&str>,
    project: &str,
    allowed: &HashSet<&str>,
    parsed: Option<&Value>,
) -> AppResult<Snapshot> {
    let existed = raw.is_some();
    if !is_global_scope(scope) {
        return Ok(Snapshot {
            raw: Some(raw.map(|s| s.to_string())),
            value: None,
            had_project: None,
            had_projects: None,
            existed,
        });
    }
    let data: Value = match parsed {
        Some(v) => v.clone(),
        None => match raw {
            None => json!({}),
            Some(text) => parse_object(text)?,
        },
    };
    let data_obj = data.as_object().cloned().unwrap_or_default();
    if scope == "global" {
        let value = select_keys(&data_obj, allowed);
        Ok(Snapshot {
            raw: None,
            value: Some(value),
            had_project: None,
            had_projects: None,
            existed,
        })
    } else if scope == "userMcp" {
        let keys: HashSet<&str> = ["mcpServers"].into_iter().collect();
        let value = select_keys(&data_obj, &keys);
        Ok(Snapshot {
            raw: None,
            value: Some(value),
            had_project: None,
            had_projects: None,
            existed,
        })
    } else {
        let (_key, entry, _projects) = project_entry(&data, project)?;
        let entry_obj = entry.as_ref().and_then(|v| v.as_object());
        let keys: HashSet<&str> = ["mcpServers"].into_iter().collect();
        let value = entry_obj.map(|o| select_keys(o, &keys)).unwrap_or_else(|| json!({}));
        Ok(Snapshot {
            raw: None,
            value: Some(value),
            had_project: Some(entry.is_some()),
            had_projects: Some(data_obj.contains_key("projects")),
            existed,
        })
    }
}

fn read_scope(
    path: &Path,
    scope: &str,
    project: &str,
    allowed: &HashSet<&str>,
    policy_dir: &Path,
    cache: &mut SharedCache,
) -> ScopeState {
    let mut state = ScopeState {
        path: path_string(path),
        readonly: is_readonly_scope(scope),
        exists: false,
        revision: String::new(),
        value: scope_default(scope),
        error: None,
        raw: None,
        sources: None,
    };
    let inner = (|| -> AppResult<()> {
        if scope == "managed" {
            let policy = read_policy(path, policy_dir)?;
            state = policy;
            return Ok(());
        }
        let shared = is_global_scope(scope);
        let raw: Option<String> = if shared {
            if !cache.raw_loaded {
                let r = read_text(path, 64 * MIB)?;
                cache.raw = r.clone();
                cache.raw_loaded = true;
            }
            cache.raw.clone()
        } else {
            read_text(path, 2 * MIB)?
        };
        state.exists = raw.is_some();
        state.revision = revision(path, scope, project, raw.as_deref());
        if is_instruction_scope(scope) {
            state.value = json!({ "content": raw.unwrap_or_default() });
            return Ok(());
        }
        if let Some(raw_str) = raw {
            let parsed_result: AppResult<Value> = if shared {
                if cache.data.is_none() {
                    let d = parse_object(&raw_str)?;
                    cache.data = Some(d);
                }
                let data = cache.data.as_ref().unwrap();
                let snap = snapshot(scope, Some(&raw_str), project, allowed, Some(data))?;
                Ok(snap.value.unwrap_or_else(|| json!({})))
            } else {
                parse_object(&raw_str)
            };
            match parsed_result {
                Ok(v) => {
                    state.value = if shared && is_empty_object(&v) {
                        scope_default(scope)
                    } else {
                        v
                    };
                }
                Err(err) => {
                    state.error = Some(err.message.clone());
                    if shared {
                        state.readonly = true;
                    } else {
                        state.raw = Some(raw_str);
                    }
                }
            }
        }
        Ok(())
    })();
    if let Err(err) = inner {
        state.readonly = true;
        state.error = Some(err.message);
    }
    state
}

/* ------------------------------ contents ------------------------------- */

struct NextValue {
    value: Option<Value>,
    raw: Option<String>,
    had_project: bool,
    had_projects: bool,
    existed: bool,
}

fn contents(
    scope: &str,
    raw: Option<&str>,
    next: &NextValue,
    project: &str,
    allowed: &HashSet<&str>,
) -> AppResult<Option<String>> {
    if !is_global_scope(scope) {
        return Ok(next.raw.clone());
    }
    let mut data: Map<String, Value> = match raw {
        None => Map::new(),
        Some(text) => match parse_object(text)? {
            Value::Object(m) => m,
            _ => Map::new(),
        },
    };
    let next_obj = next
        .value
        .as_ref()
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();
    if scope == "global" {
        for key in allowed {
            data.remove(*key);
        }
        for (k, v) in next_obj {
            if allowed.contains(k.as_str()) {
                data.insert(k, v);
            }
        }
    } else if scope == "userMcp" {
        if let Some(v) = next_obj.get("mcpServers") {
            data.insert("mcpServers".into(), v.clone());
        } else {
            data.remove("mcpServers");
        }
    } else {
        // localMcp
        let data_val = Value::Object(data.clone());
        let (key, entry, mut projects) = project_entry(&data_val, project)?;
        let mut target = entry
            .as_ref()
            .and_then(|v| v.as_object())
            .cloned()
            .unwrap_or_default();
        let has_mcp = next_obj.contains_key("mcpServers");
        if let Some(v) = next_obj.get("mcpServers") {
            target.insert("mcpServers".into(), v.clone());
        } else {
            target.remove("mcpServers");
        }
        if has_mcp {
            projects.insert(key, Value::Object(target));
            data.insert("projects".into(), Value::Object(projects));
        } else {
            if !next.had_project && target.is_empty() {
                projects.remove(&key);
            } else {
                projects.insert(key, Value::Object(target));
            }
            if !next.had_projects && projects.is_empty() {
                data.remove("projects");
            } else {
                data.insert("projects".into(), Value::Object(projects));
            }
        }
    }
    if !next.existed && data.is_empty() {
        Ok(None)
    } else {
        Ok(Some(pretty_json(&Value::Object(data))))
    }
}

fn deep_equal(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Null, Value::Null) => true,
        (Value::Bool(x), Value::Bool(y)) => x == y,
        (Value::String(x), Value::String(y)) => x == y,
        (Value::Number(x), Value::Number(y)) => match (x.as_f64(), y.as_f64()) {
            (Some(fx), Some(fy)) => fx == fy,
            _ => x.to_string() == y.to_string(),
        },
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y.iter()).all(|(u, v)| deep_equal(u, v))
        }
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len()
                && x.iter()
                    .all(|(k, v)| y.get(k).map(|w| deep_equal(v, w)).unwrap_or(false))
        }
        _ => false,
    }
}

/* --------------------------- legacy migration -------------------------- */

fn migrate_legacy(conn: &rusqlite::Connection, loc: &Locations, catalog: &Catalog) -> AppResult<()> {
    if database::meta_get(conn, "legacy_migrated")?.is_some() {
        return Ok(());
    }
    let mut warnings: Vec<String> = Vec::new();
    let profile_dir = loc.private_dir.join("profiles");
    if let Ok(names) = list(&profile_dir) {
        for name in names {
            if !name.ends_with(".json") {
                continue;
            }
            let stem = &name[..name.len() - 5];
            if !is_uuid(stem) {
                continue;
            }
            let path = profile_dir.join(&name);
            let parsed = read_text(&path, 16 * MIB)
                .and_then(|v| v.ok_or_else(|| ApiError::new(400, "empty")))
                .and_then(|raw| parse_object(&raw));
            let ok = match parsed {
                Ok(data) => {
                    let obj = data.as_object().cloned().unwrap_or_default();
                    let id_ok = obj.get("id").and_then(|v| v.as_str()) == Some(stem);
                    let name_ok = obj.get("name").map(|v| v.is_string()).unwrap_or(false);
                    let updated_ok = obj.get("updatedAt").map(|v| v.is_string()).unwrap_or(false);
                    let scope = obj.get("scope").and_then(|v| v.as_str()).unwrap_or("");
                    let value = obj.get("value").cloned().unwrap_or(Value::Null);
                    let valid = id_ok
                        && name_ok
                        && updated_ok
                        && TARGETS.contains(&scope)
                        && check_value(scope, &value, false, catalog).is_ok();
                    if valid {
                        let updated_at = obj
                            .get("updatedAt")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let p = Profile {
                            id: stem.to_string(),
                            scope: scope.to_string(),
                            name: obj.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                            value,
                            updated_at: updated_at.clone(),
                            created_at: Some(updated_at),
                        };
                        if database::get_profile(conn, &p.id)?.is_none() {
                            database::insert_profile(conn, &p)?;
                        }
                        true
                    } else {
                        false
                    }
                }
                Err(_) => false,
            };
            if !ok {
                warnings.push(format!("方案无法读取，原件已保留在 {}", path_string(&path)));
            }
        }
    }

    let backup_dir = loc.private_dir.join("backups");
    let project = loc.project_str();
    let mut digest_to_scope: HashMap<String, String> = HashMap::new();
    for scope in TARGETS {
        if let Some(path) = loc.target(scope) {
            digest_to_scope.insert(target_id(path, scope, &project), scope.to_string());
        }
    }
    if let Ok(names) = list(&backup_dir) {
        for name in names {
            let parts: Vec<&str> = name.split('.').collect();
            if parts.len() != 5 || parts[4] != "json" {
                continue;
            }
            let (digest, ts, present, id, _) = (parts[0], parts[1], parts[2], parts[3], parts[4]);
            if !digest_to_scope.contains_key(digest)
                || ts.len() != 13
                || !ts.chars().all(|c| c.is_ascii_digit())
                || (present != "0" && present != "1")
                || !is_uuid(id)
            {
                continue;
            }
            let path = backup_dir.join(&name);
            let Ok(Some(raw)) = read_text(&path, 128 * MIB) else { continue };
            let Ok(Value::Object(mut obj)) = parse_object(&raw) else { continue };
            let Some(Value::String(expected_checksum)) = obj.remove("checksum") else { continue };
            let saved = Value::Object(obj);
            let computed = hash_hex(&format!("{digest}{}", compact_json(&saved)));
            if computed != expected_checksum {
                continue;
            }
            let existed_saved = saved.get("existed").and_then(|v| v.as_bool()).unwrap_or(false);
            let existed_name = present == "1";
            if existed_saved != existed_name {
                continue;
            }
            let Ok(ms) = ts.parse::<i64>() else { continue };
            let scope = digest_to_scope.get(digest).cloned().unwrap_or_default();
            let row = BackupRow {
                id: id.to_string(),
                scope: scope.clone(),
                target_digest: digest.to_string(),
                project_key: String::new(),
                created_at: iso_from_ms(ms),
                created_ms: ms,
                existed: existed_name,
                snapshot_json: compact_json(&saved),
                checksum: expected_checksum,
                path: String::new(),
            };
            let project_key = if scope == "localMcp" { project.clone() } else { String::new() };
            database::insert_backup(conn, &row, &project_key, "legacy")?;
        }
    }
    let _ = database::meta_set(conn, "legacy_migrated", "1");
    let warnings_json = serde_json::to_string(&warnings).unwrap_or_else(|_| "[]".into());
    let _ = database::meta_set(conn, "legacy_warnings", &warnings_json);
    Ok(())
}

/* ------------------------------- context ------------------------------- */

pub struct Store<'a> {
    pub conn: &'a rusqlite::Connection,
    pub loc: &'a Locations,
    pub catalog: &'a Catalog,
}

impl<'a> Store<'a> {
    pub fn new(conn: &'a rusqlite::Connection, loc: &'a Locations, catalog: &'a Catalog) -> Self {
        Self { conn, loc, catalog }
    }

    pub fn project(&self) -> String {
        self.loc.project_str()
    }

    pub fn initialize(&self) -> AppResult<()> {
        migrate_legacy(self.conn, self.loc, self.catalog)
    }

    fn load_profiles(&self, warnings: &mut Vec<String>) -> AppResult<Vec<Profile>> {
        let mut out = Vec::new();
        for p in database::query_profiles(self.conn)? {
            let valid = is_uuid(&p.id)
                && TARGETS.contains(&p.scope.as_str())
                && check_value(&p.scope, &p.value, false, self.catalog).is_ok();
            if !valid {
                warnings.push(format!("方案无法读取，已跳过无效记录：{}", p.id));
                continue;
            }
            out.push(p);
        }
        out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        Ok(out)
    }

    fn load_backups(&self, project: &str) -> AppResult<Vec<BackupMeta>> {
        let mut digest_to_scope: HashMap<String, String> = HashMap::new();
        for scope in TARGETS {
            if let Some(path) = self.loc.target(scope) {
                digest_to_scope.insert(target_id(path, scope, project), scope.to_string());
            }
        }
        let mut out = Vec::new();
        for row in database::list_backups(self.conn)? {
            if let Some(scope) = digest_to_scope.get(&row.target_digest) {
                out.push(BackupMeta {
                    id: row.id,
                    scope: scope.clone(),
                    created_at: row.created_at,
                    existed: row.existed,
                    path: None,
                });
            } else if row.scope.starts_with("ext:")
                && (row.project_key.is_empty() || row.project_key == project)
            {
                out.push(BackupMeta {
                    id: row.id,
                    scope: row.scope.clone(),
                    created_at: row.created_at,
                    existed: row.existed,
                    path: Some(row.path.clone()),
                });
            }
        }
        Ok(out)
    }

    pub fn state(&self) -> AppResult<StateResponse> {
        let mut warnings: Vec<String> = database::meta_get(self.conn, "legacy_warnings")
            .ok()
            .flatten()
            .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
            .unwrap_or_default();
        let project = self.project();
        let allowed = self.catalog.global_key_set();
        let mut cache = SharedCache {
            raw_loaded: false,
            raw: None,
            data: None,
        };
        let mut scopes = Map::new();
        let conflict = self.loc.project_conflicts_with_user();
        for scope in TARGETS {
            let Some(path) = self.loc.target(scope) else { continue };
            let mut st =
                read_scope(path, scope, &project, &allowed, &self.loc.policy_dir, &mut cache);
            if conflict && is_project_scope(scope) {
                st.readonly = true;
                st.error = Some(PROJECT_CONFLICT.to_string());
            }
            scopes.insert(scope.to_string(), serde_json::to_value(&st).unwrap_or(Value::Null));
        }
        let profiles = self.load_profiles(&mut warnings)?;
        let backups = self.load_backups(&project)?;
        Ok(StateResponse {
            project,
            scopes,
            profiles,
            backups,
            warnings,
            environment: self.loc.environment(),
        })
    }

    pub fn save_profile(
        &self,
        id: Option<String>,
        scope: &str,
        name: &Value,
        value: &Value,
    ) -> AppResult<StateResponse> {
        if self.loc.target(scope).is_none() {
            return Err(ApiError::new(400, "未知配置范围。"));
        }
        check_value(scope, value, false, self.catalog)?;
        let Some(name_str) = name.as_str() else {
            return Err(ApiError::new(400, "方案名须为 1 至 80 个字符。"));
        };
        let trimmed = name_str.trim();
        let name_len = trimmed.encode_utf16().count();
        if trimmed.is_empty() || name_len > 80 {
            return Err(ApiError::new(400, "方案名须为 1 至 80 个字符。"));
        }
        if let Some(id) = &id {
            if !is_uuid(id) {
                return Err(ApiError::new(400, "无效的记录编号。"));
            }
        }
        let existing = if let Some(id) = &id {
            let p = database::get_profile(self.conn, id)?;
            if p.is_none() {
                return Err(ApiError::new(404, "方案已被删除。"));
            }
            p
        } else {
            None
        };
        let all = database::query_profiles(self.conn)?;
        let lower = trimmed.to_lowercase();
        if all.iter().any(|p| {
            Some(&p.id) != id.as_ref() && p.scope == scope && p.name.to_lowercase() == lower
        }) {
            return Err(ApiError::new(409, "此范围内已有同名方案。"));
        }
        let now = now_iso();
        let key = id.clone().unwrap_or_else(|| Uuid::new_v4().to_string());
        let profile = Profile {
            id: key.clone(),
            scope: scope.to_string(),
            name: trimmed.to_string(),
            value: value.clone(),
            updated_at: now.clone(),
            created_at: Some(
                existing
                    .as_ref()
                    .and_then(|p| p.created_at.clone())
                    .unwrap_or(now),
            ),
        };
        if existing.is_some() {
            database::update_profile(self.conn, &profile)?;
        } else {
            database::insert_profile(self.conn, &profile)?;
        }
        self.state()
    }

    pub fn delete_profile(&self, id: &str) -> AppResult<StateResponse> {
        if !is_uuid(id) {
            return Err(ApiError::new(400, "无效的记录编号。"));
        }
        if database::get_profile(self.conn, id)?.is_none() {
            return Err(ApiError::new(404, "方案不存在。"));
        }
        database::delete_profile(self.conn, id)?;
        self.state()
    }

    fn write_impl(
        &self,
        scope: &str,
        expected_revision: &str,
        value: Option<&Value>,
        restore_id: Option<&str>,
    ) -> AppResult<StateResponse> {
        let Some(path) = self.loc.target(scope) else {
            return Err(ApiError::new(400, "未知配置范围。"));
        };
        if is_readonly_scope(scope) {
            return Err(ApiError::new(403, "托管策略仅供预览和导出。"));
        }
        if self.loc.project_conflicts_with_user() && is_project_scope(scope) {
            return Err(ApiError::new(403, PROJECT_CONFLICT));
        }
        let project = self.project();
        let allowed = self.catalog.global_key_set();
        let limit = if is_global_scope(scope) { 64 * MIB } else { 2 * MIB };
        let raw = read_text(path, limit)?;
        if revision(path, scope, &project, raw.as_deref()) != expected_revision {
            return Err(ApiError::new(409, "磁盘文件已变更，请刷新后再应用。"));
        }
        let previous = snapshot(scope, raw.as_deref(), &project, &allowed, None)?;
        let digest = target_id(path, scope, &project);
        let restore = restore_id.is_some();
        let next = if let Some(id) = restore_id {
            if !is_uuid(id) {
                return Err(ApiError::new(400, "无效的记录编号。"));
            }
            let Some(row) = database::find_backup(self.conn, id)? else {
                return Err(ApiError::new(404, "备份不存在或与当前文件不匹配。"));
            };
            if row.scope != scope || row.target_digest != digest {
                return Err(ApiError::new(404, "备份不存在或与当前文件不匹配。"));
            }
            let parsed: Value = serde_json::from_str(&row.snapshot_json)
                .map_err(|_| ApiError::new(400, "备份内容已更改，校验失败。"))?;
            let computed = hash_hex(&format!("{digest}{}", compact_json(&parsed)));
            if computed != row.checksum {
                return Err(ApiError::new(400, "备份内容已更改，校验失败。"));
            }
            let snap = Snapshot::from_json(&parsed);
            if snap.existed != row.existed {
                return Err(ApiError::new(400, "备份内容已更改，校验失败。"));
            }
            if is_global_scope(scope) {
                NextValue {
                    value: snap.value.or_else(|| Some(json!({}))),
                    raw: None,
                    had_project: snap.had_project.unwrap_or(false),
                    had_projects: snap.had_projects.unwrap_or(false),
                    existed: snap.existed,
                }
            } else {
                NextValue {
                    value: None,
                    raw: snap.raw.flatten(),
                    had_project: false,
                    had_projects: false,
                    existed: snap.existed,
                }
            }
        } else {
            let value = value.ok_or_else(|| ApiError::new(400, "缺少配置内容。"))?;
            check_value(scope, value, true, self.catalog)?;
            if is_global_scope(scope) {
                NextValue {
                    value: Some(value.clone()),
                    raw: None,
                    had_project: false,
                    had_projects: false,
                    existed: true,
                }
            } else {
                let raw_next = if is_instruction_scope(scope) {
                    value
                        .get("content")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string()
                } else {
                    pretty_json(value)
                };
                NextValue {
                    value: None,
                    raw: Some(raw_next),
                    had_project: false,
                    had_projects: false,
                    existed: true,
                }
            }
        };
        let replacement = contents(scope, raw.as_deref(), &next, &project, &allowed)?;
        if replacement.as_deref() == raw.as_deref() {
            return self.state();
        }
        if !restore && is_global_scope(scope) {
            if let (Some(prev_val), Some(next_val)) = (&previous.value, &next.value) {
                if deep_equal(prev_val, next_val) {
                    return self.state();
                }
            }
        }
        if let Some(rep) = &replacement {
            if rep.len() > limit as usize {
                return Err(ApiError::new(413, "写入后文件过大。"));
            }
        }
        directory(&self.loc.private_dir, true)?;
        let backup_id = Uuid::new_v4().to_string();
        let ms = now_ms();
        let snapshot_json = compact_json(&previous.to_json());
        let checksum = hash_hex(&format!("{digest}{snapshot_json}"));
        let row = BackupRow {
            id: backup_id.clone(),
            scope: scope.to_string(),
            target_digest: digest.clone(),
            project_key: String::new(),
            created_at: iso_from_ms(ms),
            created_ms: ms,
            existed: previous.existed,
            snapshot_json: snapshot_json.clone(),
            checksum,
            path: String::new(),
        };
        let project_key = if scope == "localMcp" { project.clone() } else { String::new() };
        database::insert_backup(self.conn, &row, &project_key, "native")?;
        replace_text(path, replacement.as_deref(), raw.as_deref())?;
        self.state()
    }

    pub fn apply(&self, scope: &str, expected_revision: &str, value: &Value) -> AppResult<StateResponse> {
        self.write_impl(scope, expected_revision, Some(value), None)
    }

    pub fn restore(&self, scope: &str, expected_revision: &str, id: &str) -> AppResult<StateResponse> {
        self.write_impl(scope, expected_revision, None, Some(id))
    }
}
