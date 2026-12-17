use crate::error::{ApiError, AppResult};
use crate::extensions::{ExtensionFile, ExtensionList};
use crate::fsutil::{now_iso, path_string};
use crate::models::StateResponse;
use crate::state::AppState;
use crate::usage::UsageStats;
use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_opener::OpenerExt;

fn pathbuf_from_dialog(fp: FilePath) -> AppResult<PathBuf> {
    fp.into_path()
        .map_err(|e| ApiError::new(400, format!("不支持的文件路径：{e}")))
}

fn sanitize_filename(name: Option<&str>) -> String {
    let raw = name.unwrap_or("ccct-export.json").replace('\\', "/");
    let base = raw.rsplit('/').next().unwrap_or("");
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control())
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        "ccct-export.json".to_string()
    } else {
        trimmed.to_string()
    }
}

#[tauri::command]
pub fn get_state(state: State<'_, AppState>) -> AppResult<StateResponse> {
    state.with_store(|store| store.state())
}

#[tauri::command]
pub async fn get_usage_stats(app: AppHandle, days: Option<u32>) -> AppResult<UsageStats> {
    tauri::async_runtime::spawn_blocking(move || app.state::<AppState>().usage_stats(days))
        .await
        .map_err(|e| ApiError::new(500, format!("用量统计任务失败：{e}")))?
}

#[tauri::command]
pub fn apply_change(
    state: State<'_, AppState>,
    scope: String,
    revision: String,
    value: Value,
) -> AppResult<StateResponse> {
    state.with_store(|store| store.apply(&scope, &revision, &value))
}

#[tauri::command]
pub fn restore_backup(
    state: State<'_, AppState>,
    scope: String,
    revision: String,
    id: String,
) -> AppResult<StateResponse> {
    state.with_store(|store| store.restore(&scope, &revision, &id))
}

#[tauri::command]
pub fn save_profile(
    state: State<'_, AppState>,
    id: Option<String>,
    scope: String,
    name: Value,
    value: Value,
) -> AppResult<StateResponse> {
    state.with_store(|store| store.save_profile(id, &scope, &name, &value))
}

#[tauri::command]
pub fn delete_profile(state: State<'_, AppState>, id: String) -> AppResult<StateResponse> {
    state.with_store(|store| store.delete_profile(&id))
}

#[tauri::command]
pub fn list_extension_files(
    state: State<'_, AppState>,
    base: String,
    kind: String,
) -> AppResult<ExtensionList> {
    state.with_store(|store| crate::extensions::list(store, &base, &kind))
}

#[tauri::command]
pub fn read_extension_file(
    state: State<'_, AppState>,
    base: String,
    path: String,
) -> AppResult<ExtensionFile> {
    state.with_store(|store| crate::extensions::read(store, &base, &path))
}

#[tauri::command]
pub fn write_extension_file(
    state: State<'_, AppState>,
    base: String,
    path: String,
    revision: String,
    content: String,
) -> AppResult<StateResponse> {
    state.with_store(|store| crate::extensions::write(store, &base, &path, &revision, &content))
}

#[tauri::command]
pub fn restore_extension_backup(
    state: State<'_, AppState>,
    base: String,
    path: String,
    revision: String,
    id: String,
) -> AppResult<StateResponse> {
    state.with_store(|store| crate::extensions::restore(store, &base, &path, &revision, &id))
}

#[tauri::command]
pub async fn choose_project(app: AppHandle, state: State<'_, AppState>) -> AppResult<Option<String>> {
    let default_dir = state.current_project()?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("选择项目根目录")
        .set_directory(default_dir)
        .pick_folder(move |fp| {
            let _ = tx.send(fp);
        });
    let picked = rx
        .await
        .map_err(|_| ApiError::new(500, "目录选择对话框已关闭。"))?;
    let Some(fp) = picked else { return Ok(None) };
    let path = pathbuf_from_dialog(fp)?;
    let project = state.switch_project(&path)?;
    Ok(Some(project))
}

#[tauri::command]
pub async fn save_export_file(
    app: AppHandle,
    filename: Option<String>,
    content: String,
) -> AppResult<Option<String>> {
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
        .set_title("导出配置")
        .set_directory(base_dir)
        .set_file_name(&suggested)
        .add_filter("JSON / Markdown 文件", &["json", "md", "txt"])
        .save_file(move |fp| {
            let _ = tx.send(fp);
        });
    let picked = rx
        .await
        .map_err(|_| ApiError::new(500, "保存对话框已关闭。"))?;
    let Some(fp) = picked else { return Ok(None) };
    let path = pathbuf_from_dialog(fp)?;
    write_export(&path, content.as_bytes())?;
    Ok(Some(path.to_string_lossy().to_string()))
}

fn write_export(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let mut opts = OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts
        .open(path)
        .map_err(|e| ApiError::new(500, format!("保存文件失败：{e}")))?;
    file.write_all(bytes)
        .map_err(|e| ApiError::new(500, format!("保存文件失败：{e}")))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

#[tauri::command]
pub fn open_external(app: AppHandle, url: String) -> AppResult<bool> {
    let parsed = url::Url::parse(&url).map_err(|_| ApiError::new(400, "链接格式无效。"))?;
    match parsed.scheme() {
        "http" | "https" | "mailto" => {
            app.opener()
                .open_url(url, None::<&str>)
                .map_err(|e| ApiError::new(500, format!("无法打开链接：{e}")))?;
            Ok(true)
        }
        _ => Err(ApiError::new(400, "仅支持打开 http/https/mailto 链接。")),
    }
}

/// Lightweight boot health hook for smoke tests; no-op unless CCCT_SMOKE_REPORT is set.
#[tauri::command]
pub fn frontend_ready(info: Option<Value>) -> bool {
    if let Ok(path) = std::env::var("CCCT_SMOKE_REPORT") {
        let payload = json!({
            "ready": true,
            "at": now_iso(),
            "info": info.unwrap_or(Value::Null),
        });
        let _ = fs::write(&path, serde_json::to_string(&payload).unwrap_or_else(|_| "{}".into()));
    }
    true
}

#[allow(dead_code)]
pub fn path_string_export(path: &Path) -> String {
    path_string(path)
}
