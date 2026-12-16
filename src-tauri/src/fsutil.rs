use crate::paths::normalize_path;
use serde_json::Value;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Default)]
pub struct ReadFileInfo {
    pub exists: bool,
    pub is_symlink: bool,
    pub raw: Option<String>,
    pub data: Option<Value>,
    pub parse_error: Option<String>,
    pub read_error: Option<String>,
    pub mode: Option<u32>,
    pub size: u64,
    pub mtime_ms: Option<f64>,
}

fn io_err_kind(e: &io::Error) -> Option<io::ErrorKind> {
    Some(e.kind())
}

/// Read a text file (following symlinks) and attempt JSON parsing. Never throws for missing files.
pub fn read_text_file(file_path: &Path) -> ReadFileInfo {
    let lst = match fs::symlink_metadata(file_path) {
        Ok(m) => m,
        Err(err) => {
            if matches!(io_err_kind(&err), Some(io::ErrorKind::NotFound) | Some(io::ErrorKind::NotADirectory)) {
                return ReadFileInfo::default();
            }
            return ReadFileInfo {
                read_error: Some(err.to_string()),
                ..Default::default()
            };
        }
    };

    let mut raw: Option<String> = None;
    let mut read_error: Option<String> = None;
    let mut mode: Option<u32> = None;
    let mut size: u64 = 0;
    let mut mtime_ms: Option<f64> = None;

    match fs::metadata(file_path).and_then(|m| {
        let bytes = fs::read(file_path)?;
        Ok((m, bytes))
    }) {
        Ok((st, bytes)) => {
            mode = file_mode(&st);
            mtime_ms = st
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs_f64() * 1000.0);
            size = bytes.len() as u64;
            raw = Some(String::from_utf8_lossy(&bytes).to_string());
        }
        Err(err) => {
            if err.kind() == io::ErrorKind::NotFound {
                read_error = Some("符号链接目标不存在".to_string());
            } else {
                read_error = Some(err.to_string());
            }
        }
    }

    let mut data: Option<Value> = None;
    let mut parse_error: Option<String> = None;
    if let Some(text) = &raw {
        match serde_json::from_str::<Value>(text) {
            Ok(v) => data = Some(v),
            Err(err) => parse_error = Some(err.to_string()),
        }
    }

    ReadFileInfo {
        exists: true,
        is_symlink: lst.file_type().is_symlink(),
        raw,
        data,
        parse_error,
        read_error,
        mode,
        size,
        mtime_ms,
    }
}

#[cfg(unix)]
fn file_mode(meta: &fs::Metadata) -> Option<u32> {
    use std::os::unix::fs::PermissionsExt;
    Some(meta.permissions().mode() & 0o777)
}

#[cfg(not(unix))]
fn file_mode(_meta: &fs::Metadata) -> Option<u32> {
    None
}

/// Follow a symlink (single level, like the original CCCT behavior) and return the actual write target.
pub fn resolve_write_target(file_path: &Path) -> io::Result<(PathBuf, bool)> {
    match fs::symlink_metadata(file_path) {
        Ok(lst) if lst.file_type().is_symlink() => {
            let link = fs::read_link(file_path)?;
            let resolved = if link.is_absolute() {
                normalize_path(&link)
            } else {
                normalize_path(&file_path.parent().unwrap_or_else(|| Path::new(".")).join(link))
            };
            Ok((resolved, true))
        }
        Ok(_) => Ok((file_path.to_path_buf(), false)),
        Err(err) if matches!(err.kind(), io::ErrorKind::NotFound | io::ErrorKind::NotADirectory) => {
            Ok((file_path.to_path_buf(), false))
        }
        Err(err) => Err(err),
    }
}

/// Atomically write a file: temp in the same directory + fsync + rename.
/// Follows symlink targets. New files default to 0600; existing files keep their mode unless `mode` is given.
pub fn atomic_write_file(file_path: &Path, content: &[u8], mode: Option<u32>) -> io::Result<PathBuf> {
    let (dest, _via) = resolve_write_target(file_path)?;
    if let Some(dir) = dest.parent() {
        fs::create_dir_all(dir)?;
    }
    let final_mode = match mode {
        Some(m) => m,
        None => fs::metadata(&dest)
            .ok()
            .and_then(|m| file_mode(&m))
            .unwrap_or(0o600),
    };

    let parent = dest.parent().unwrap_or_else(|| Path::new("."));
    let base = dest.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "file".to_string());
    let tmp = parent.join(format!(".{base}.ccct-{}-{}.tmp", std::process::id(), uuid::Uuid::new_v4().simple()));

    let result = (|| -> io::Result<()> {
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(final_mode);
        }
        let mut file = opts.open(&tmp)?;
        file.write_all(content)?;
        file.sync_all().ok();
        drop(file);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&tmp, fs::Permissions::from_mode(final_mode)).ok();
        }
        #[cfg(not(unix))]
        {
            let _ = final_mode;
        }
        fs::rename(&tmp, &dest)?;
        Ok(())
    })();

    if let Err(err) = result {
        let _ = fs::remove_file(&tmp);
        return Err(err);
    }
    Ok(dest)
}

pub fn json_pretty(value: &Value) -> String {
    let mut s = serde_json::to_string_pretty(value).unwrap_or_else(|_| "null".to_string());
    s.push('\n');
    s
}

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

pub fn new_id(prefix: &str) -> String {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let ts = to_base36(ms);
    let rand = uuid::Uuid::new_v4().simple().to_string();
    format!("{prefix}_{ts}_{}", &rand[..10])
}

fn to_base36(mut n: u64) -> String {
    const DIGITS: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if n == 0 {
        return "0".to_string();
    }
    let mut out = Vec::new();
    while n > 0 {
        out.push(DIGITS[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

#[cfg(unix)]
fn access(path: &Path, mode: i32) -> bool {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    extern "C" {
        fn access(pathname: *const i8, mode: i32) -> i32;
    }
    match CString::new(path.as_os_str().as_bytes()) {
        Ok(c) => unsafe { access(c.as_ptr(), mode) == 0 },
        Err(_) => false,
    }
}

/// Check whether we can likely write to `file_path` (existing file or nearest existing parent).
pub fn is_writable_target(file_path: &Path) -> bool {
    let dest = match resolve_write_target(file_path) {
        Ok((p, _)) => p,
        Err(_) => return false,
    };
    #[cfg(unix)]
    {
        let mut probe = dest.clone();
        for _ in 0..64 {
            if probe.exists() {
                let ok = access(&probe, 2) && (if probe.is_dir() { access(&probe, 1) } else { true });
                return ok;
            }
            match probe.parent() {
                Some(parent) if parent != probe => probe = parent.to_path_buf(),
                _ => return false,
            }
        }
        false
    }
    #[cfg(not(unix))]
    {
        let mut probe = dest;
        for _ in 0..64 {
            if probe.exists() {
                return fs::metadata(&probe).map(|m| !m.permissions().readonly()).unwrap_or(false);
            }
            match probe.parent() {
                Some(parent) if parent != probe => probe = parent.to_path_buf(),
                _ => return false,
            }
        }
        false
    }
}

pub fn is_dir(path: &Path) -> bool {
    fs::metadata(path).map(|m| m.is_dir()).unwrap_or(false)
}
