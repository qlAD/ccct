use crate::error::AppResult;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

pub fn push_history(conn: &Connection, entry: &Value) -> AppResult<()> {
    let id = entry.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let created_at = entry
        .get("at")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(crate::fsutil::now_iso);
    let backup_id = entry.get("backupId").and_then(|v| v.as_str()).map(|s| s.to_string());
    let data = serde_json::to_string(entry).unwrap_or_else(|_| "{}".into());
    conn.execute(
        "INSERT OR REPLACE INTO history(id, created_at, backup_id, data_json) VALUES(?1, ?2, ?3, ?4)",
        params![id, created_at, backup_id, data],
    )?;
    // Keep at most 200 history rows (newest by rowid).
    conn.execute(
        "DELETE FROM history WHERE rowid NOT IN (SELECT rowid FROM history ORDER BY rowid DESC LIMIT 200)",
        [],
    )?;
    Ok(())
}

pub fn list_history(conn: &Connection, limit: Option<usize>) -> AppResult<Vec<Value>> {
    let mut out = Vec::new();
    let sql = match limit {
        Some(_) => "SELECT data_json FROM history ORDER BY rowid DESC LIMIT ?1",
        None => "SELECT data_json FROM history ORDER BY rowid DESC",
    };
    let mut stmt = conn.prepare(sql)?;
    let map_row = |row: &rusqlite::Row<'_>| row.get::<_, String>(0);
    let rows: Vec<String> = match limit {
        Some(lim) => stmt.query_map(params![lim as i64], map_row)?.collect::<Result<Vec<_>, _>>()?,
        None => stmt.query_map([], map_row)?.collect::<Result<Vec<_>, _>>()?,
    };
    for s in rows {
        if let Ok(v) = serde_json::from_str::<Value>(&s) {
            out.push(v);
        }
    }
    Ok(out)
}

pub fn find_history(conn: &Connection, id: &str) -> AppResult<Option<Value>> {
    let raw: Option<String> = conn
        .query_row("SELECT data_json FROM history WHERE id = ?1", params![id], |row| row.get(0))
        .optional()?;
    Ok(raw.and_then(|s| serde_json::from_str::<Value>(&s).ok()))
}
