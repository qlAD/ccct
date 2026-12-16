use crate::error::AppResult;
use crate::services::workspace;
use crate::state::AppState;
use serde_json::Value;
use tauri::State;

#[tauri::command]
pub fn mcp_read(state: State<'_, AppState>, scope: Option<String>) -> AppResult<Value> {
    let paths = state.paths();
    workspace::read_mcp(scope.as_deref().unwrap_or("project"), &paths, &state.catalog)
}

#[tauri::command]
pub fn mcp_save(state: State<'_, AppState>, scope: Option<String>, config: Value) -> AppResult<Value> {
    let paths = state.paths();
    let conn = state.db.lock().unwrap();
    workspace::save_mcp(&conn, &paths, &state.catalog, scope.as_deref().unwrap_or("project"), &config)
}

#[tauri::command]
pub fn keybindings_read(state: State<'_, AppState>) -> Value {
    let paths = state.paths();
    workspace::read_keybindings(&paths, &state.catalog)
}

#[tauri::command]
pub fn keybindings_save(state: State<'_, AppState>, config: Value) -> AppResult<Value> {
    let paths = state.paths();
    let conn = state.db.lock().unwrap();
    workspace::save_keybindings(&conn, &paths, &state.catalog, &config)
}
