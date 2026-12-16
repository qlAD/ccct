use crate::error::AppResult;
use crate::models::ValidationResult;
use crate::services::workspace;
use crate::state::AppState;
use crate::validation::settings::{validate_keybindings_config, validate_mcp_config, validate_settings as validate_settings_impl};
use serde_json::Value;
use tauri::State;

#[tauri::command]
pub fn validate_settings(state: State<'_, AppState>, settings: Value, scope: Option<String>) -> ValidationResult {
    validate_settings_impl(&settings, scope.as_deref().unwrap_or("user"), &state.catalog, true)
}

#[tauri::command]
pub fn validate_mcp(state: State<'_, AppState>, config: Value) -> ValidationResult {
    validate_mcp_config(&config, &state.catalog)
}

#[tauri::command]
pub fn validate_keybindings(state: State<'_, AppState>, config: Value) -> ValidationResult {
    validate_keybindings_config(&config, &state.catalog)
}

#[tauri::command]
pub fn effective_config(
    state: State<'_, AppState>,
    scope: Option<String>,
    settings: Option<Value>,
) -> AppResult<Value> {
    let paths = state.paths();
    workspace::effective_config(&paths, &state.catalog, scope.as_deref(), settings.as_ref())
}
