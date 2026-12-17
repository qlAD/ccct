use crate::error::{ApiError, AppResult};
use crate::fsutil;
use crate::models::Profile;
use rusqlite::{params, Connection, OptionalExtension};
use std::fs;
use std::path::Path;

pub const SCHEMA_VERSION: i64 = 3;

#[derive(Debug, Clone)]
pub struct BackupRow {
    pub id: String,
    pub scope: String,
    pub target_digest: String,
    pub project_key: String,
    pub created_at: String,
    pub created_ms: i64,
    pub existed: bool,
    pub snapshot_json: String,
    pub checksum: String,
    pub path: String,
}

pub fn open(private_dir: &Path) -> AppResult<Connection> {
    fsutil::directory(private_dir, true)?;
    let db_path = private_dir.join("ccct.db");
    if let Ok(meta) = fs::symlink_metadata(&db_path) {
        if meta.file_type().is_symlink() || !meta.is_file() {
            return Err(ApiError::new(403, "本地数据库不是普通文件或为链接，已停止访问。"));
        }
    }
    let conn = Connection::open(&db_path).map_err(|e| ApiError::new(500, format!("无法打开本地数据库：{e}")))?;
    conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;")
        .map_err(|e| ApiError::new(500, format!("无法初始化本地数据库：{e}")))?;
    migrate(&conn)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&db_path, fs::Permissions::from_mode(0o600));
    }
    Ok(conn)
}

/// In-memory database with the current schema, used by read-only CLI commands
/// so they never create or modify the user's `ccct.db`.
pub fn open_in_memory() -> AppResult<Connection> {
    let conn = Connection::open_in_memory()?;
    conn.execute_batch("PRAGMA foreign_keys = ON;")
        .map_err(|e| ApiError::new(500, format!("无法初始化内存数据库：{e}")))?;
    migrate(&conn)?;
    Ok(conn)
}

fn migrate(conn: &Connection) -> AppResult<()> {
    let current: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if current < 1 {
        conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS profiles (
                id TEXT PRIMARY KEY,
                scope TEXT NOT NULL,
                name TEXT NOT NULL,
                value_json TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS backups (
                id TEXT PRIMARY KEY,
                scope TEXT NOT NULL,
                target_digest TEXT NOT NULL,
                project_key TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                created_ms INTEGER NOT NULL,
                existed INTEGER NOT NULL,
                snapshot_json TEXT NOT NULL,
                checksum TEXT NOT NULL,
                source TEXT NOT NULL DEFAULT 'native'
            );
            CREATE INDEX IF NOT EXISTS idx_backups_digest ON backups(target_digest, created_ms DESC);
            ",
        )?;
        conn.pragma_update(None, "user_version", 1)?;
        meta_set(conn, "schema_version", "1")?;
    }
    if current < 2 {
        conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS usage_files (
                path TEXT PRIMARY KEY,
                size INTEGER NOT NULL,
                mtime_ms INTEGER NOT NULL,
                offset INTEGER NOT NULL,
                prefix_hash TEXT NOT NULL,
                default_project TEXT NOT NULL,
                default_session TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS usage_events (
                file_path TEXT NOT NULL,
                event_key TEXT NOT NULL,
                ts_ms INTEGER NOT NULL,
                day TEXT NOT NULL,
                model TEXT NOT NULL,
                project TEXT NOT NULL,
                session_id TEXT NOT NULL,
                input_tokens INTEGER NOT NULL,
                output_tokens INTEGER NOT NULL,
                cache_creation_tokens INTEGER NOT NULL,
                cache_read_tokens INTEGER NOT NULL,
                PRIMARY KEY (file_path, event_key)
            );
            CREATE INDEX IF NOT EXISTS idx_usage_events_day ON usage_events(day);
            ",
        )?;
        conn.pragma_update(None, "user_version", 2)?;
        meta_set(conn, "schema_version", "2")?;
    }
    if current < 3 {
        conn.execute_batch("ALTER TABLE backups ADD COLUMN path TEXT NOT NULL DEFAULT '';")?;
        conn.pragma_update(None, "user_version", 3)?;
        meta_set(conn, "schema_version", "3")?;
    }
    Ok(())
}

pub fn meta_get(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM meta WHERE key = ?1", params![key], |row| row.get(0))
        .optional()?)
}

pub fn meta_set(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO meta(key, value) VALUES(?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

pub fn query_profiles(conn: &Connection) -> AppResult<Vec<Profile>> {
    let mut stmt = conn.prepare(
        "SELECT id, scope, name, value_json, updated_at, created_at FROM profiles ORDER BY updated_at DESC, rowid ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        let id: String = row.get(0)?;
        let scope: String = row.get(1)?;
        let name: String = row.get(2)?;
        let value_json: String = row.get(3)?;
        let updated_at: String = row.get(4)?;
        let created_at: String = row.get(5)?;
        Ok((id, scope, name, value_json, updated_at, created_at))
    })?;
    let mut out = Vec::new();
    for (id, scope, name, value_json, updated_at, created_at) in rows.flatten() {
        let value: serde_json::Value = serde_json::from_str(&value_json).unwrap_or(serde_json::Value::Null);
        out.push(Profile {
            id,
            scope,
            name,
            value,
            updated_at,
            created_at: Some(created_at),
        });
    }
    Ok(out)
}

pub fn get_profile(conn: &Connection, id: &str) -> AppResult<Option<Profile>> {
    let row = conn
        .query_row(
            "SELECT id, scope, name, value_json, updated_at, created_at FROM profiles WHERE id = ?1",
            params![id],
            |row| {
                let id: String = row.get(0)?;
                let scope: String = row.get(1)?;
                let name: String = row.get(2)?;
                let value_json: String = row.get(3)?;
                let updated_at: String = row.get(4)?;
                let created_at: String = row.get(5)?;
                Ok((id, scope, name, value_json, updated_at, created_at))
            },
        )
        .optional()?;
    Ok(row.map(|(id, scope, name, value_json, updated_at, created_at)| Profile {
        id,
        scope,
        name,
        value: serde_json::from_str(&value_json).unwrap_or(serde_json::Value::Null),
        updated_at,
        created_at: Some(created_at),
    }))
}

pub fn insert_profile(conn: &Connection, p: &Profile) -> AppResult<()> {
    conn.execute(
        "INSERT INTO profiles(id, scope, name, value_json, updated_at, created_at) VALUES(?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            p.id,
            p.scope,
            p.name,
            fsutil::compact_json(&p.value),
            p.updated_at,
            p.created_at.clone().unwrap_or_else(|| p.updated_at.clone())
        ],
    )?;
    Ok(())
}

pub fn update_profile(conn: &Connection, p: &Profile) -> AppResult<()> {
    conn.execute(
        "UPDATE profiles SET scope = ?2, name = ?3, value_json = ?4, updated_at = ?5, created_at = COALESCE(?6, created_at) WHERE id = ?1",
        params![
            p.id,
            p.scope,
            p.name,
            fsutil::compact_json(&p.value),
            p.updated_at,
            p.created_at
        ],
    )?;
    Ok(())
}

pub fn delete_profile(conn: &Connection, id: &str) -> AppResult<bool> {
    let n = conn.execute("DELETE FROM profiles WHERE id = ?1", params![id])?;
    Ok(n > 0)
}

pub fn insert_backup(conn: &Connection, row: &BackupRow, project_key: &str, source: &str) -> AppResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO backups(id, scope, target_digest, project_key, created_at, created_ms, existed, snapshot_json, checksum, source, path)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            row.id,
            row.scope,
            row.target_digest,
            project_key,
            row.created_at,
            row.created_ms,
            if row.existed { 1i64 } else { 0i64 },
            row.snapshot_json,
            row.checksum,
            source,
            row.path
        ],
    )?;
    Ok(())
}

pub fn list_backups(conn: &Connection) -> AppResult<Vec<BackupRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, scope, target_digest, created_at, created_ms, existed, snapshot_json, checksum, path, project_key FROM backups ORDER BY created_ms DESC, rowid DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(BackupRow {
            id: row.get(0)?,
            scope: row.get(1)?,
            target_digest: row.get(2)?,
            created_at: row.get(3)?,
            created_ms: row.get(4)?,
            existed: row.get::<_, i64>(5)? != 0,
            snapshot_json: row.get(6)?,
            checksum: row.get(7)?,
            path: row.get(8)?,
            project_key: row.get(9)?,
        })
    })?;
    Ok(rows.flatten().collect())
}

pub fn find_backup(conn: &Connection, id: &str) -> AppResult<Option<BackupRow>> {
    let row = conn
        .query_row(
            "SELECT id, scope, target_digest, created_at, created_ms, existed, snapshot_json, checksum, path, project_key FROM backups WHERE id = ?1",
            params![id],
            |row| {
                Ok(BackupRow {
                    id: row.get(0)?,
                    scope: row.get(1)?,
                    target_digest: row.get(2)?,
                    created_at: row.get(3)?,
                    created_ms: row.get(4)?,
                    existed: row.get::<_, i64>(5)? != 0,
                    snapshot_json: row.get(6)?,
                    checksum: row.get(7)?,
                    path: row.get(8)?,
                    project_key: row.get(9)?,
                })
            },
        )
        .optional()?;
    Ok(row)
}

