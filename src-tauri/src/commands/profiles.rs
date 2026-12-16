use crate::error::AppResult;
use crate::models::{CreateProfileInput, Profile, UpdateProfileInput};
use crate::services::profile_service;
use crate::state::AppState;
use serde_json::Value;
use tauri::State;

#[tauri::command]
pub fn profile_get(state: State<'_, AppState>, id: String) -> AppResult<Profile> {
    let conn = state.db.lock().unwrap();
    profile_service::get_profile(&conn, &id)
}

#[tauri::command]
pub fn profile_create(state: State<'_, AppState>, input: CreateProfileInput) -> AppResult<Profile> {
    let conn = state.db.lock().unwrap();
    profile_service::create_profile(&conn, &state.catalog, input)
}

#[tauri::command]
pub fn profile_update(state: State<'_, AppState>, id: String, patch: UpdateProfileInput) -> AppResult<Profile> {
    let conn = state.db.lock().unwrap();
    profile_service::update_profile(&conn, &id, patch)
}

#[tauri::command]
pub fn profile_delete(state: State<'_, AppState>, id: String) -> AppResult<Value> {
    let conn = state.db.lock().unwrap();
    profile_service::delete_profile(&conn, &id)
}

#[tauri::command]
pub fn profile_activate(state: State<'_, AppState>, id: String) -> AppResult<Profile> {
    let conn = state.db.lock().unwrap();
    profile_service::activate_profile(&conn, &id)
}

#[tauri::command]
pub fn profile_duplicate(state: State<'_, AppState>, id: String, name: Option<String>) -> AppResult<Profile> {
    let conn = state.db.lock().unwrap();
    profile_service::duplicate_profile(&conn, &id, name)
}

#[tauri::command]
pub fn profile_from_scope(state: State<'_, AppState>, scope: Option<String>, name: Option<String>) -> AppResult<Profile> {
    let paths = state.paths();
    let conn = state.db.lock().unwrap();
    profile_service::profile_from_scope(&conn, &state.catalog, &paths, scope.as_deref().unwrap_or("user"), name)
}
