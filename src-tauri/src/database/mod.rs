use crate::error::{AppError, AppResult};
use rusqlite::Connection;
use std::fs;
use std::path::Path;

pub mod dao;
pub mod legacy;
pub mod schema;

pub fn open(db_path: &Path) -> AppResult<Connection> {
    if let Some(parent) = db_path.parent() {
        fs::create_dir_all(parent).map_err(|e| AppError::new(500, "DATABASE_ERROR", format!("无法创建数据目录：{e}")))?;
    }
    let conn = Connection::open(db_path)
        .map_err(|e| AppError::new(500, "DATABASE_ERROR", format!("无法打开数据库 {db_path:?}：{e}")))?;
    conn.pragma_update(None, "journal_mode", "WAL").ok();
    conn.pragma_update(None, "synchronous", "NORMAL").ok();
    schema::migrate(&conn)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(db_path, fs::Permissions::from_mode(0o600));
    }
    Ok(conn)
}
