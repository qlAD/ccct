use crate::error::AppResult;
use crate::models::BootstrapResponse;
use crate::services::workspace;
use crate::state::AppState;
use serde_json::Value;
use tauri::State;

#[tauri::command]
pub fn catalog_get(state: State<'_, AppState>) -> Value {
    state.catalog.catalog_response()
}

#[tauri::command]
pub fn bootstrap_get(state: State<'_, AppState>) -> AppResult<BootstrapResponse> {
    let paths = state.paths();
    let conn = state.db.lock().unwrap();
    workspace::bootstrap(&conn, &paths, &state.catalog)
}
