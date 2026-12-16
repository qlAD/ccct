//! Best-effort migration of legacy JSON stores (profiles.json, history.json, backups/<id>/meta.json)
//! into SQLite on first run. Only runs when the profiles table is empty.

use crate::database::dao::{backups, history, meta, profiles};
use crate::error::AppResult;
use crate::fsutil::{now_iso, read_text_file};
use crate::models::{AppliedInfo, Profile};
use crate::paths::WorkspacePaths;
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::path::Path;

fn parse_applied(v: Option<&Value>) -> BTreeMap<String, AppliedInfo> {
    let mut out = BTreeMap::new();
    if let Some(Value::Object(obj)) = v {
        for (scope, info) in obj {
            if let Ok(parsed) = serde_json::from_value::<AppliedInfo>(info.clone()) {
                out.insert(scope.clone(), parsed);
            }
        }
    }
    out
}

fn normalize_legacy_profile(raw: &Value) -> Option<Profile> {
    let obj = raw.as_object()?;
    let now = now_iso();
    let id = obj
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| crate::fsutil::new_id("p"));
    let name = obj
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| "未命名方案".to_string());
    let description = obj.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let tags: Vec<String> = obj
        .get("tags")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default();
    let settings = match obj.get("settings") {
        Some(v) if v.is_object() => v.clone(),
        _ => Value::Object(Map::new()),
    };
    let created_at = obj.get("createdAt").and_then(|v| v.as_str()).map(|s| s.to_string()).unwrap_or_else(|| now.clone());
    let updated_at = obj
        .get("updatedAt")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| created_at.clone());
    let applied = parse_applied(obj.get("applied"));
    let template_id = obj.get("templateId").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string());
    Some(Profile {
        id,
        name,
        description,
        tags,
        settings,
        created_at,
        updated_at,
        applied,
        template_id,
        dirty: false,
    })
}

fn import_backup_if_present(conn: &rusqlite::Connection, paths: &WorkspacePaths, backup_id: &str, fallback_at: &str) {
    if backup_id.is_empty() {
        return;
    }
    let meta_file = paths.data_dir.join("backups").join(backup_id).join("meta.json");
    if !meta_file.exists() {
        return;
    }
    let info = read_text_file(&meta_file);
    let data = match info.data.as_ref().and_then(|v| v.as_object()) {
        Some(o) => o,
        None => return,
    };
    let files = match data.get("files").filter(|v| v.is_array()) {
        Some(f) => f.clone(),
        None => return,
    };
    let created_at = data
        .get("createdAt")
        .and_then(|v| v.as_str())
        .unwrap_or(fallback_at)
        .to_string();
    let _ = backups::insert_backup(conn, backup_id, &created_at, &files);
}

/// Returns true when legacy profiles were migrated into SQLite.
pub fn migrate_legacy(conn: &rusqlite::Connection, paths: &WorkspacePaths) -> AppResult<bool> {
    let profile_file = paths.data_dir.join("profiles.json");
    if !profile_file.exists() {
        return Ok(false);
    }
    let info = read_text_file(&profile_file);
    let parsed = match info.data.as_ref().and_then(|v| v.as_object()) {
        Some(o) if info.parse_error.is_none() && info.read_error.is_none() => o,
        _ => {
            // Preserve the unreadable store rather than crashing; caller will seed fresh templates.
            let corrupt = paths
                .data_dir
                .join(format!("profiles.json.corrupt-{}", chrono::Utc::now().timestamp_millis()));
            let _ = std::fs::copy(&profile_file, corrupt);
            return Ok(false);
        }
    };
    let raw_profiles = match parsed.get("profiles").and_then(|v| v.as_array()) {
        Some(a) if !a.is_empty() => a,
        _ => return Ok(false),
    };
    let mut profiles_out: Vec<Profile> = Vec::new();
    for raw in raw_profiles {
        if let Some(p) = normalize_legacy_profile(raw) {
            profiles_out.push(p);
        }
    }
    if profiles_out.is_empty() {
        return Ok(false);
    }
    let legacy_active = parsed.get("activeProfileId").and_then(|v| v.as_str());
    let active_id = legacy_active
        .filter(|id| profiles_out.iter().any(|p| p.id == *id))
        .map(|s| s.to_string())
        .unwrap_or_else(|| profiles_out[0].id.clone());

    for p in &profiles_out {
        profiles::insert_profile(conn, p)?;
    }
    profiles::set_active_profile_id(conn, &active_id)?;
    meta::set_meta(conn, "schema_version", "1")?;

    // Migrate history and referenced backups (oldest first so rowid order matches recency).
    let hist_file = paths.data_dir.join("history.json");
    if hist_file.exists() {
        let hinfo = read_text_file(&hist_file);
        if let Some(arr) = hinfo.data.as_ref().and_then(|v| v.as_array()) {
            let mut imported_backups: std::collections::HashSet<String> = std::collections::HashSet::new();
            for entry in arr.iter().rev() {
                if !entry.is_object() {
                    continue;
                }
                let bid = entry.get("backupId").and_then(|v| v.as_str()).unwrap_or("");
                let at = entry.get("at").and_then(|v| v.as_str()).unwrap_or("");
                if !bid.is_empty() && imported_backups.insert(bid.to_string()) {
                    import_backup_if_present(conn, paths, bid, at);
                }
                let _ = history::push_history(conn, entry);
            }
        }
    }
    Ok(true)
}

#[allow(dead_code)]
fn _keep_path_import(_p: &Path) {}
