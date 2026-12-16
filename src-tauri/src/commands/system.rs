use crate::error::{AppError, AppResult};
use crate::models::ImportFile;
use crate::state::AppState;
use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_opener::OpenerExt;

const MAX_IMPORT_BYTES: u64 = 8 * 1024 * 1024;

fn file_path_to_pathbuf(fp: FilePath) -> AppResult<PathBuf> {
    fp.into_path()
        .map_err(|e| AppError::new(400, "INVALID_FILE", format!("不支持的文件路径：{e}")))
}

fn sanitize_filename(name: Option<&str>) -> String {
    let raw = name.unwrap_or("ccct-export.json").replace('\\', "/");
    let base = raw.rsplit('/').next().unwrap_or("");
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control())
        .map(|c| if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') { '_' } else { c })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        "ccct-export.json".to_string()
    } else {
        trimmed.to_string()
    }
}

#[tauri::command]
pub fn get_desktop_info(state: State<'_, AppState>) -> Value {
    let paths = state.paths();
    json!({
        "version": crate::VERSION,
        "platform": std::env::consts::OS,
        "paths": {
            "home": paths.home.to_string_lossy(),
            "project": paths.project.to_string_lossy(),
            "configDir": paths.config_dir.to_string_lossy(),
            "dataDir": paths.data_dir.to_string_lossy(),
            "managedDir": paths.managed_dir.as_ref().map(|p| p.to_string_lossy().to_string()),
            "globalConfigFile": paths.files.global_config.to_string_lossy(),
        },
        "files": paths.files_json(),
        "dbFile": paths.db_file().to_string_lossy(),
        "deviceSettingsFile": paths.device_settings_file().to_string_lossy(),
    })
}

#[tauri::command]
pub async fn choose_project(app: AppHandle, state: State<'_, AppState>) -> AppResult<Option<String>> {
    let default_dir = state.paths().project;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("选择项目目录")
        .set_directory(default_dir)
        .pick_folder(move |fp| {
            let _ = tx.send(fp);
        });
    let picked = rx
        .await
        .map_err(|_| AppError::new(500, "DIALOG_FAILED", "目录选择对话框已关闭。"))?;
    let Some(fp) = picked else { return Ok(None) };
    let path = file_path_to_pathbuf(fp)?;
    let project = state.switch_project(&path)?;
    Ok(Some(project))
}

#[tauri::command]
pub async fn choose_import_file(app: AppHandle) -> AppResult<Option<ImportFile>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("选择要导入的配置文件")
        .add_filter("JSON 配置文件", &["json"])
        .add_filter("所有文件", &["*"])
        .pick_file(move |fp| {
            let _ = tx.send(fp);
        });
    let picked = rx
        .await
        .map_err(|_| AppError::new(500, "DIALOG_FAILED", "文件选择对话框已关闭。"))?;
    let Some(fp) = picked else { return Ok(None) };
    let path = file_path_to_pathbuf(fp)?;
    let meta = fs::metadata(&path).map_err(|e| AppError::new(400, "READ_FAILED", format!("读取文件失败：{e}")))?;
    if !meta.is_file() {
        return Err(AppError::new(400, "INVALID_FILE", "所选路径不是普通文件。"));
    }
    if meta.len() > MAX_IMPORT_BYTES {
        return Err(AppError::new(413, "FILE_TOO_LARGE", "文件超过 8 MiB 上限。"));
    }
    let bytes = fs::read(&path).map_err(|e| AppError::new(400, "READ_FAILED", format!("读取文件失败：{e}")))?;
    let text = String::from_utf8_lossy(&bytes).to_string();
    let filename = path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "import.json".to_string());
    Ok(Some(ImportFile { filename, text }))
}

#[tauri::command]
pub async fn save_export_file(app: AppHandle, filename: Option<String>, text: String) -> AppResult<Option<String>> {
    let suggested = sanitize_filename(filename.as_deref());
    let base_dir = app
        .path()
        .document_dir()
        .ok()
        .filter(|p| p.exists())
        .or_else(|| app.path().home_dir().ok())
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("保存导出文件")
        .set_directory(base_dir)
        .set_file_name(&suggested)
        .add_filter("JSON 文件", &["json"])
        .save_file(move |fp| {
            let _ = tx.send(fp);
        });
    let picked = rx
        .await
        .map_err(|_| AppError::new(500, "DIALOG_FAILED", "保存对话框已关闭。"))?;
    let Some(fp) = picked else { return Ok(None) };
    let path = file_path_to_pathbuf(fp)?;
    write_export_file(&path, &text)?;
    Ok(Some(path.to_string_lossy().to_string()))
}

fn write_export_file(path: &Path, text: &str) -> AppResult<()> {
    let mut opts = OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts
        .open(path)
        .map_err(|e| AppError::new(500, "WRITE_FAILED", format!("保存文件失败：{e}")))?;
    file.write_all(text.as_bytes())
        .map_err(|e| AppError::new(500, "WRITE_FAILED", format!("保存文件失败：{e}")))?;
    Ok(())
}

#[tauri::command]
pub fn open_config_dir(app: AppHandle, state: State<'_, AppState>, kind: Option<String>) -> AppResult<bool> {
    let paths = state.paths();
    let dir = match kind.as_deref().unwrap_or("config") {
        "data" => paths.data_dir.clone(),
        "project" => paths.project.clone(),
        _ => paths.config_dir.clone(),
    };
    fs::create_dir_all(&dir)
        .map_err(|e| AppError::new(500, "OPEN_FAILED", format!("无法创建目录 {}：{e}", dir.display())))?;
    app.opener()
        .open_path(dir.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| AppError::new(500, "OPEN_FAILED", format!("无法打开目录 {}：{e}", dir.display())))?;
    Ok(true)
}

#[tauri::command]
pub fn open_external(app: AppHandle, url: String) -> AppResult<bool> {
    let parsed = url::Url::parse(&url)
        .map_err(|_| AppError::new(400, "INVALID_URL", "链接格式无效。"))?;
    match parsed.scheme() {
        "http" | "https" | "mailto" => {
            app.opener()
                .open_url(url, None::<&str>)
                .map_err(|e| AppError::new(500, "OPEN_FAILED", format!("无法打开链接：{e}")))?;
            Ok(true)
        }
        _ => Err(AppError::new(400, "INVALID_URL", "仅支持打开 http/https/mailto 链接。")),
    }
}

/// Lightweight boot health hook used by smoke tests. No-op unless CCCT_SMOKE_REPORT is set.
#[tauri::command]
pub fn frontend_ready(info: Option<Value>) -> bool {
    if let Ok(path) = std::env::var("CCCT_SMOKE_REPORT") {
        let payload = json!({
            "ready": true,
            "at": crate::fsutil::now_iso(),
            "info": info.unwrap_or(Value::Null),
        });
        let _ = fs::write(&path, serde_json::to_string(&payload).unwrap_or_else(|_| "{}".into()));
    }
    true
}
