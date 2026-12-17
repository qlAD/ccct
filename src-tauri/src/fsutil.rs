use crate::error::{ApiError, AppResult};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::{self, DirBuilder, Metadata, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub const MIB: u64 = 1024 * 1024;

pub fn hash_hex(text: &str) -> String {
    let mut h = Sha256::new();
    h.update(text.as_bytes());
    format!("{:x}", h.finalize())
}

pub fn compact_json(v: &Value) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| "null".to_string())
}

pub fn pretty_json(v: &Value) -> String {
    let mut s = serde_json::to_string_pretty(v).unwrap_or_else(|_| "null".to_string());
    s.push('\n');
    s
}

/// Validate a parsed JSON tree the same way the old Node helper did.
pub fn check_tree(value: &Value, depth: usize) -> AppResult<()> {
    if depth > 96 {
        return Err(ApiError::new(400, "JSON 嵌套层级过多。"));
    }
    if let Value::Number(n) = value {
        if let Some(f) = n.as_f64() {
            if !f.is_finite() {
                return Err(ApiError::new(400, "数值超出 JSON 可表示范围。"));
            }
        }
    }
    if let Value::Object(obj) = value {
        if obj.contains_key("__proto__") {
            return Err(ApiError::new(400, "不支持 __proto__ 属性。"));
        }
        for child in obj.values() {
            check_tree(child, depth + 1)?;
        }
    } else if let Value::Array(arr) = value {
        for child in arr {
            check_tree(child, depth + 1)?;
        }
    }
    Ok(())
}

/// Parse a JSON object text with strict UTF-8 input already decoded. Numbers keep
/// their original literal thanks to serde_json's arbitrary_precision feature.
pub fn parse_object(text: &str) -> AppResult<Value> {
    let stripped = text.strip_prefix('\u{feff}').unwrap_or(text);
    let value: Value = match serde_json::from_str(stripped) {
        Ok(v) => v,
        Err(err) => {
            let line = err.line();
            let col = err.column();
            let suffix = if line > 0 && col > 0 {
                format!("，第 {line} 行第 {col} 列")
            } else {
                String::new()
            };
            return Err(ApiError::new(400, format!("JSON 语法错误{suffix}。")));
        }
    };
    if !value.is_object() {
        return Err(ApiError::new(400, "JSON 顶层必须是对象。"));
    }
    check_tree(&value, 0)?;
    Ok(value)
}

fn is_symlink(meta: &Metadata) -> bool {
    meta.file_type().is_symlink()
}

fn stat(path: &Path) -> AppResult<Option<Metadata>> {
    match fs::symlink_metadata(path) {
        Ok(m) => Ok(Some(m)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// Never follow a repository-controlled .claude symlink/junction.
pub fn directory(dir: &Path, create: bool) -> AppResult<bool> {
    let mut info = stat(dir)?;
    if info.is_none() && create {
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            DirBuilder::new()
                .recursive(true)
                .mode(0o700)
                .create(dir)
                .map_err(|e| ApiError::new(500, format!("无法创建目录：{e}")))?;
        }
        #[cfg(not(unix))]
        {
            DirBuilder::new()
                .recursive(true)
                .create(dir)
                .map_err(|e| ApiError::new(500, format!("无法创建目录：{e}")))?;
        }
        info = stat(dir)?;
    }
    let Some(info) = info else { return Ok(false) };
    if !info.is_dir() || is_symlink(&info) {
        return Err(ApiError::new(403, "目标目录不是普通目录或为符号链接，已停止访问。"));
    }
    Ok(true)
}

pub fn list(dir: &Path) -> AppResult<Vec<String>> {
    if !directory(dir, false)? {
        return Ok(vec![]);
    }
    let mut names = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| ApiError::new(500, format!("无法读取目录：{e}")))? {
        let entry = entry.map_err(|e| ApiError::new(500, format!("无法读取目录：{e}")))?;
        if let Some(name) = entry.file_name().to_str() {
            names.push(name.to_string());
        }
    }
    names.sort();
    Ok(names)
}

fn is_hard_linked(meta: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        meta.nlink() != 1
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        false
    }
}

fn regular(path: &Path) -> AppResult<Option<Metadata>> {
    let Some(info) = stat(path)? else { return Ok(None) };
    if !info.is_file() || is_symlink(&info) || is_hard_linked(&info) {
        return Err(ApiError::new(403, "目标不是普通文件或为链接，已停止访问。"));
    }
    Ok(Some(info))
}

pub fn read_text(path: &Path, max: u64) -> AppResult<Option<String>> {
    let Some(parent) = path.parent() else { return Ok(None) };
    if !directory(parent, false)? {
        return Ok(None);
    }
    let Some(info) = regular(path)? else { return Ok(None) };
    if info.len() > max {
        return Err(ApiError::new(
            413,
            format!("文件超过 {} MiB，已停止读取。", max / MIB),
        ));
    }
    #[cfg(unix)]
    let bytes = {
        use std::io::Read;
        use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
        // Open without following links, then verify the opened descriptor still
        // matches the metadata we checked so a concurrent swap is rejected.
        let file = match OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(path)
        {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) if e.raw_os_error() == Some(libc::ELOOP) => {
                return Err(ApiError::new(403, "目标不是普通文件或为链接，已停止访问。"));
            }
            Err(e) => return Err(ApiError::new(400, format!("无法读取文件：{e}"))),
        };
        let opened = file
            .metadata()
            .map_err(|e| ApiError::new(400, format!("无法读取文件：{e}")))?;
        if !opened.is_file()
            || is_hard_linked(&opened)
            || opened.dev() != info.dev()
            || opened.ino() != info.ino()
        {
            return Err(ApiError::new(403, "目标不是普通文件或为链接，已停止访问。"));
        }
        if opened.len() > max {
            return Err(ApiError::new(
                413,
                format!("文件超过 {} MiB，已停止读取。", max / MIB),
            ));
        }
        let mut bytes = Vec::with_capacity(opened.len() as usize);
        let mut handle = file.take(max + 1);
        handle
            .read_to_end(&mut bytes)
            .map_err(|e| ApiError::new(400, format!("无法读取文件：{e}")))?;
        if bytes.len() as u64 > max {
            return Err(ApiError::new(
                413,
                format!("文件超过 {} MiB，已停止读取。", max / MIB),
            ));
        }
        bytes
    };
    #[cfg(not(unix))]
    let bytes = fs::read(path).map_err(|e| ApiError::new(400, format!("无法读取文件：{e}")))?;
    match String::from_utf8(bytes) {
        Ok(s) => Ok(Some(s)),
        Err(_) => Err(ApiError::new(400, "文件不是有效的 UTF-8 文本。")),
    }
}

fn write_new_file(path: &Path, bytes: &[u8], mode: u32) -> AppResult<()> {
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(mode);
    }
    let mut file = opts.open(path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            ApiError::new(409, "磁盘文件已被其他程序修改，请刷新后重试。")
        } else {
            ApiError::new(500, format!("无法写入文件：{e}"))
        }
    })?;
    let res = (|| -> std::io::Result<()> {
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();
    #[cfg(unix)]
    if res.is_ok() {
        use std::os::unix::fs::PermissionsExt;
        let _ = file.set_permissions(fs::Permissions::from_mode(mode));
    }
    drop(file);
    res.map_err(|e| ApiError::new(500, format!("无法写入文件：{e}")))
}

/// Stage and fsync in the same directory. Recheck the original immediately before
/// replacing it so an editor or Claude changing it during preparation wins.
pub fn replace_text(path: &Path, next: Option<&str>, expected: Option<&str>) -> AppResult<()> {
    let verify = |path: &Path| -> AppResult<()> {
        if read_text(path, 64 * MIB)?.as_deref() != expected {
            return Err(ApiError::new(409, "磁盘文件已被其他程序修改，请刷新后重试。"));
        }
        Ok(())
    };
    let Some(next) = next else {
        verify(path)?;
        if expected.is_some() {
            fs::remove_file(path).map_err(|e| ApiError::new(500, format!("无法删除文件：{e}")))?;
        }
        return Ok(());
    };
    let parent = path.parent().ok_or_else(|| ApiError::new(400, "无效的文件路径。"))?;
    directory(parent, true)?;
    let original = regular(path)?;
    #[cfg(unix)]
    let mode = {
        use std::os::unix::fs::PermissionsExt;
        original.as_ref().map(|m| m.permissions().mode() & 0o777).unwrap_or(0o600)
    };
    #[cfg(not(unix))]
    let mode = 0o600u32;
    let temp = parent.join(format!(".ccct-{}.tmp", Uuid::new_v4()));
    let cleanup = |temp: &Path| {
        let _ = fs::remove_file(temp);
    };
    if let Err(e) = write_new_file(&temp, next.as_bytes(), mode) {
        cleanup(&temp);
        return Err(e);
    }
    if let Err(e) = verify(path) {
        cleanup(&temp);
        return Err(e);
    }
    if expected.is_none() {
        // Creating a new file: never rename over a file another program may have
        // created during preparation. Link is atomic and fails on existing targets;
        // filesystems without hard links fall back to an exclusive create.
        match fs::hard_link(&temp, path) {
            Ok(()) => {
                cleanup(&temp);
                return Ok(());
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                cleanup(&temp);
                return Err(ApiError::new(409, "磁盘文件已被其他程序修改，请刷新后重试。"));
            }
            Err(_) => {
                if let Err(e) = write_new_file(path, next.as_bytes(), mode) {
                    cleanup(&temp);
                    return Err(e);
                }
                cleanup(&temp);
                return Ok(());
            }
        }
    }
    if let Err(e) = fs::rename(&temp, path) {
        cleanup(&temp);
        return Err(ApiError::new(500, format!("无法替换文件：{e}")));
    }
    Ok(())
}

pub fn normalize_path(path: &Path) -> PathBuf {
    use std::path::Component;
    let abs = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")).join(path)
    };
    let mut out = PathBuf::new();
    for comp in abs.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                if !out.pop() {
                    out.push("..");
                }
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

pub fn path_string(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

pub fn now_iso() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

pub fn iso_from_ms(ms: i64) -> String {
    chrono::DateTime::<chrono::Utc>::from_timestamp_millis(ms)
        .map(|d| d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
        .unwrap_or_else(now_iso)
}

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub fn home_dir() -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(p) = std::env::var_os("USERPROFILE") {
            if !p.is_empty() {
                return PathBuf::from(p);
            }
        }
    }
    if let Some(p) = std::env::var_os("HOME") {
        if !p.is_empty() {
            return PathBuf::from(p);
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}
