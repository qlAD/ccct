use crate::error::AppResult;
use crate::models::ExportContent;
use crate::services::{transfer_service, workspace};
use crate::state::AppState;
use serde_json::Value;
use tauri::State;

#[tauri::command]
pub fn preview_apply(
    state: State<'_, AppState>,
    profile_id: Option<String>,
    settings: Option<Value>,
    scope: Option<String>,
) -> AppResult<Value> {
    let paths = state.paths();
    let conn = state.db.lock().unwrap();
    workspace::preview_apply(
        &conn,
        &paths,
        &state.catalog,
        profile_id.as_deref(),
        settings.as_ref(),
        scope.as_deref().unwrap_or("user"),
    )
}

#[tauri::command]
pub fn apply_profile(
    state: State<'_, AppState>,
    profile_id: Option<String>,
    settings: Option<Value>,
    scope: Option<String>,
    note: Option<String>,
) -> AppResult<Value> {
    let paths = state.paths();
    let conn = state.db.lock().unwrap();
    workspace::apply_profile(
        &conn,
        &paths,
        &state.catalog,
        profile_id.as_deref(),
        settings.as_ref(),
        scope.as_deref().unwrap_or("user"),
        note.as_deref(),
    )
}

#[tauri::command]
pub fn history_list(state: State<'_, AppState>) -> AppResult<Vec<Value>> {
    let conn = state.db.lock().unwrap();
    workspace::history_list(&conn)
}

#[tauri::command]
pub fn rollback_apply(state: State<'_, AppState>, history_id: Option<String>) -> AppResult<Value> {
    let conn = state.db.lock().unwrap();
    workspace::rollback(&conn, history_id.as_deref())
}

#[tauri::command]
pub fn export_content(
    state: State<'_, AppState>,
    what: Option<String>,
    profile_id: Option<String>,
    scope: Option<String>,
) -> AppResult<ExportContent> {
    let paths = state.paths();
    let conn = state.db.lock().unwrap();
    transfer_service::export_from_workspace(
        &conn,
        &paths,
        &state.catalog,
        what.as_deref().unwrap_or("profile"),
        profile_id.as_deref(),
        scope.as_deref(),
    )
}
