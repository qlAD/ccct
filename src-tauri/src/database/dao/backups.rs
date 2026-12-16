use crate::error::{AppError, AppResult};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

pub fn insert_backup(conn: &Connection, id: &str, created_at: &str, files: &Value) -> AppResult<()> {
    let files_json = serde_json::to_string(files).unwrap_or_else(|_| "[]".into());
    conn.execute(
        "INSERT OR REPLACE INTO backups(id, created_at, files_json) VALUES(?1, ?2, ?3)",
        params![id, created_at, files_json],
    )?;
    Ok(())
}

pub fn get_backup(conn: &Connection, id: &str) -> AppResult<Option<Value>> {
    let raw: Option<(String, String)> = conn
        .query_row(
            "SELECT created_at, files_json FROM backups WHERE id = ?1",
            params![id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    match raw {
        None => Ok(None),
        Some((created_at, files_json)) => {
            let files: Value = serde_json::from_str(&files_json)
                .map_err(|_| AppError::new(500, "BACKUP_CORRUPT", format!("备份 {id} 的元数据损坏。")))?;
            if !files.is_array() {
                return Err(AppError::new(500, "BACKUP_CORRUPT", format!("备份 {id} 的元数据损坏。")));
            }
            Ok(Some(serde_json::json!({
                "id": id,
                "createdAt": created_at,
                "files": files,
            })))
        }
    }
}
