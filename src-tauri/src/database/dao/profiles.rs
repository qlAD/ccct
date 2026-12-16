use crate::error::{AppError, AppResult};
use crate::models::{AppliedInfo, Profile};
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::BTreeMap;

fn row_to_profile(row: &rusqlite::Row<'_>) -> rusqlite::Result<(String, String, String, String, String, String, Option<String>, String, String)> {
    Ok((
        row.get(0)?,
        row.get(1)?,
        row.get(2)?,
        row.get(3)?,
        row.get(4)?,
        row.get(5)?,
        row.get(6)?,
        row.get(7)?,
        row.get(8)?,
    ))
}

fn parse_profile(raw: (String, String, String, String, String, String, Option<String>, String, String)) -> AppResult<Profile> {
    let (id, name, description, tags_json, settings_json, applied_json, template_id, created_at, updated_at) = raw;
    let tags: Vec<String> = serde_json::from_str(&tags_json)
        .map_err(|e| AppError::new(500, "DATABASE_CORRUPT", format!("方案 {id} 的标签数据损坏：{e}")))?;
    let settings = serde_json::from_str(&settings_json)
        .map_err(|e| AppError::new(500, "DATABASE_CORRUPT", format!("方案 {id} 的配置数据损坏：{e}")))?;
    let applied: BTreeMap<String, AppliedInfo> = serde_json::from_str(&applied_json).unwrap_or_default();
    Ok(Profile {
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

const SELECT_COLS: &str = "SELECT id, name, description, tags_json, settings_json, applied_json, template_id, created_at, updated_at FROM profiles";

pub fn list_profiles(conn: &Connection) -> AppResult<Vec<Profile>> {
    let mut stmt = conn.prepare(&format!("{SELECT_COLS} ORDER BY rowid ASC"))?;
    let rows = stmt.query_map([], row_to_profile)?;
    let mut out = Vec::new();
    for row in rows {
        out.push(parse_profile(row?)?);
    }
    Ok(out)
}

pub fn count_profiles(conn: &Connection) -> AppResult<usize> {
    let n: i64 = conn.query_row("SELECT COUNT(*) FROM profiles", [], |row| row.get(0))?;
    Ok(n as usize)
}

pub fn get_profile(conn: &Connection, id: &str) -> AppResult<Option<Profile>> {
    let raw = conn
        .query_row(&format!("{SELECT_COLS} WHERE id = ?1"), params![id], row_to_profile)
        .optional()?;
    match raw {
        Some(r) => Ok(Some(parse_profile(r)?)),
        None => Ok(None),
    }
}

pub fn insert_profile(conn: &Connection, profile: &Profile) -> AppResult<()> {
    let tags_json = serde_json::to_string(&profile.tags).unwrap_or_else(|_| "[]".into());
    let settings_json = serde_json::to_string(&profile.settings).unwrap_or_else(|_| "{}".into());
    let applied_json = serde_json::to_string(&profile.applied).unwrap_or_else(|_| "{}".into());
    conn.execute(
        "INSERT INTO profiles(id, name, description, tags_json, settings_json, applied_json, template_id, created_at, updated_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            profile.id,
            profile.name,
            profile.description,
            tags_json,
            settings_json,
            applied_json,
            profile.template_id,
            profile.created_at,
            profile.updated_at
        ],
    )?;
    Ok(())
}

pub fn update_profile(conn: &Connection, profile: &Profile) -> AppResult<()> {
    let tags_json = serde_json::to_string(&profile.tags).unwrap_or_else(|_| "[]".into());
    let settings_json = serde_json::to_string(&profile.settings).unwrap_or_else(|_| "{}".into());
    let applied_json = serde_json::to_string(&profile.applied).unwrap_or_else(|_| "{}".into());
    conn.execute(
        "UPDATE profiles SET name = ?2, description = ?3, tags_json = ?4, settings_json = ?5, applied_json = ?6,
         template_id = ?7, created_at = ?8, updated_at = ?9 WHERE id = ?1",
        params![
            profile.id,
            profile.name,
            profile.description,
            tags_json,
            settings_json,
            applied_json,
            profile.template_id,
            profile.created_at,
            profile.updated_at
        ],
    )?;
    Ok(())
}

pub fn delete_profile(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM profiles WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn get_active_profile_id(conn: &Connection) -> AppResult<Option<String>> {
    crate::database::dao::meta::get_meta(conn, "active_profile_id")
}

pub fn set_active_profile_id(conn: &Connection, id: &str) -> AppResult<()> {
    crate::database::dao::meta::set_meta(conn, "active_profile_id", id)
}
