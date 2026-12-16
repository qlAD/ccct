use crate::error::AppResult;
use crate::services::transfer_service;
use crate::state::AppState;
use serde_json::Value;
use tauri::State;

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn import_config(
    state: State<'_, AppState>,
    text: String,
    kind: Option<String>,
    mode: Option<String>,
    profile_id: Option<String>,
    name: Option<String>,
    mcp_scope: Option<String>,
) -> AppResult<Value> {
    let paths = state.paths();
    let conn = state.db.lock().unwrap();
    transfer_service::import_into_workspace(
        &conn,
        &paths,
        &state.catalog,
        &text,
        kind.as_deref(),
        mode.as_deref(),
        profile_id.as_deref(),
        name.as_deref(),
        mcp_scope.as_deref(),
    )
}
