use crate::error::AppResult;
use chrono::{DateTime, Duration, Local, NaiveDate};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const MAX_LINE_BYTES: usize = 8 * 1024 * 1024;
const MAX_DEPTH: usize = 6;
const PREFIX_BYTES: usize = 4096;
const HEATMAP_DAYS: i64 = 371;
const SESSION_LIMIT: i64 = 100;

const DEDUP_CTE: &str = "WITH ranked AS (
    SELECT event_key, ts_ms, day, model, project, session_id,
           input_tokens, output_tokens, cache_creation_tokens, cache_read_tokens,
           (input_tokens + output_tokens + cache_creation_tokens + cache_read_tokens) AS total_tokens,
           ROW_NUMBER() OVER (
               PARTITION BY event_key
               ORDER BY (input_tokens + output_tokens + cache_creation_tokens + cache_read_tokens) DESC,
                        file_path ASC
           ) AS rn
    FROM usage_events
), events AS (SELECT * FROM ranked WHERE rn = 1) ";

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageSummary {
    pub requests: i64,
    pub sessions: i64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_creation_tokens: i64,
    pub cache_read_tokens: i64,
    pub total_tokens: i64,
    pub cache_hit_rate: Option<f64>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DailyUsage {
    pub date: String,
    pub requests: i64,
    pub sessions: i64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_creation_tokens: i64,
    pub cache_read_tokens: i64,
    pub total_tokens: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageBreakdown {
    pub name: String,
    pub requests: i64,
    pub sessions: i64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_creation_tokens: i64,
    pub cache_read_tokens: i64,
    pub total_tokens: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionUsage {
    pub session_id: String,
    pub project: String,
    pub first_at: i64,
    pub last_at: i64,
    pub requests: i64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_creation_tokens: i64,
    pub cache_read_tokens: i64,
    pub total_tokens: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageRange {
    pub days: Option<u32>,
    pub start: String,
    pub end: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HeatmapUsage {
    pub start: String,
    pub end: String,
    pub days: Vec<DailyUsage>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageStats {
    pub range: UsageRange,
    pub summary: UsageSummary,
    pub daily: Vec<DailyUsage>,
    pub heatmap: HeatmapUsage,
    pub models: Vec<UsageBreakdown>,
    pub projects: Vec<UsageBreakdown>,
    pub sessions: Vec<SessionUsage>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone)]
struct FileRow {
    size: i64,
    mtime_ms: i64,
    offset: i64,
    prefix_hash: String,
}

#[derive(Deserialize)]
struct RawLine {
    #[serde(rename = "type")]
    kind: Option<String>,
    timestamp: Option<String>,
    #[serde(rename = "sessionId")]
    session_id: Option<String>,
    #[serde(rename = "session_id")]
    session_id_alt: Option<String>,
    cwd: Option<String>,
    #[serde(rename = "requestId")]
    request_id: Option<String>,
    uuid: Option<String>,
    message: Option<RawMessage>,
}

#[derive(Deserialize)]
struct RawMessage {
    id: Option<String>,
    model: Option<String>,
    usage: Option<RawUsage>,
}

#[derive(Deserialize)]
struct RawUsage {
    input_tokens: Option<i64>,
    output_tokens: Option<i64>,
    cache_creation_input_tokens: Option<i64>,
    cache_read_input_tokens: Option<i64>,
}

#[derive(Debug, Clone)]
struct ParsedEvent {
    event_key: String,
    ts_ms: i64,
    day: String,
    model: String,
    project: String,
    session_id: String,
    input_tokens: i64,
    output_tokens: i64,
    cache_creation_tokens: i64,
    cache_read_tokens: i64,
}

enum Mode {
    Full,
    Append(i64),
}

fn non_empty(value: Option<String>) -> Option<String> {
    value.filter(|s| !s.is_empty())
}

fn parse_line(text: &str, default_project: &str, default_session: &str) -> Option<ParsedEvent> {
    let raw: RawLine = serde_json::from_str(text).ok()?;
    if raw.kind.as_deref() != Some("assistant") {
        return None;
    }
    let message = raw.message?;
    let usage = message.usage?;
    let timestamp = raw.timestamp?;
    let parsed = DateTime::parse_from_rfc3339(&timestamp).ok()?;
    let ts_ms = parsed.timestamp_millis();
    let day = parsed.with_timezone(&Local).format("%Y-%m-%d").to_string();
    let event_key = non_empty(message.id)
        .or_else(|| non_empty(raw.request_id))
        .or_else(|| non_empty(raw.uuid))?;
    let model = non_empty(message.model).unwrap_or_else(|| "unknown".to_string());
    let project = non_empty(raw.cwd).unwrap_or_else(|| default_project.to_string());
    let session_id = non_empty(raw.session_id)
        .or_else(|| non_empty(raw.session_id_alt))
        .unwrap_or_else(|| default_session.to_string());
    let tokens = |value: Option<i64>| value.unwrap_or(0).max(0);
    Some(ParsedEvent {
        event_key,
        ts_ms,
        day,
        model,
        project,
        session_id,
        input_tokens: tokens(usage.input_tokens),
        output_tokens: tokens(usage.output_tokens),
        cache_creation_tokens: tokens(usage.cache_creation_input_tokens),
        cache_read_tokens: tokens(usage.cache_read_input_tokens),
    })
}

fn prefix_hash(path: &Path) -> std::io::Result<String> {
    let mut file = File::open(path)?;
    let mut buf = vec![0u8; PREFIX_BYTES];
    let mut total = 0;
    while total < buf.len() {
        let n = file.read(&mut buf[total..])?;
        if n == 0 {
            break;
        }
        total += n;
    }
    let mut hasher = Sha256::new();
    hasher.update(&buf[..total]);
    Ok(format!("{:x}", hasher.finalize()))
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>, failed: &mut usize) {
    if depth > MAX_DEPTH {
        return;
    }
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => {
            *failed += 1;
            return;
        }
    };
    for entry in entries {
        let Ok(entry) = entry else {
            *failed += 1;
            continue;
        };
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            *failed += 1;
            continue;
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            walk(&path, depth + 1, out, failed);
        } else if meta.is_file() && path.extension().and_then(|e| e.to_str()) == Some("jsonl") {
            out.push(path);
        }
    }
}

fn discover_files(root: &Path, failed: &mut usize) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let Ok(meta) = fs::symlink_metadata(root) else {
        return out;
    };
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return out;
    }
    walk(root, 0, &mut out, failed);
    out.sort();
    out
}

fn path_defaults(path: &Path, projects_root: &Path) -> (String, String) {
    let project = path
        .strip_prefix(projects_root)
        .ok()
        .and_then(|rel| rel.components().next())
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".to_string());
    let session = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".to_string());
    (project, session)
}

enum LineOutcome {
    Complete(Vec<u8>),
    Oversized,
    Partial,
    Eof,
}

/// Read one newline-terminated line without ever buffering more than `max` bytes.
/// A line longer than `max` is drained and reported as `Oversized`; bytes at EOF
/// without a trailing newline are reported as `Partial` so callers do not count them.
fn read_bounded_line<R: BufRead>(reader: &mut R, max: usize) -> std::io::Result<(LineOutcome, usize)> {
    let mut line = Vec::new();
    let mut consumed = 0usize;
    let mut oversized = false;
    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            if consumed == 0 {
                return Ok((LineOutcome::Eof, 0));
            }
            return Ok((LineOutcome::Partial, consumed));
        }
        if let Some(pos) = available.iter().position(|&b| b == b'\n') {
            let take = pos + 1;
            consumed += take;
            if !oversized {
                if line.len() + take > max {
                    oversized = true;
                    line.clear();
                } else {
                    line.extend_from_slice(&available[..pos]);
                }
            }
            reader.consume(take);
            if oversized {
                return Ok((LineOutcome::Oversized, consumed));
            }
            return Ok((LineOutcome::Complete(line), consumed));
        }
        let take = available.len();
        consumed += take;
        if !oversized {
            if line.len() + take > max {
                oversized = true;
                line.clear();
            } else {
                line.extend_from_slice(available);
            }
        }
        reader.consume(take);
    }
}

fn parse_file(path: &Path, start_offset: i64, default_project: &str, default_session: &str) -> std::io::Result<(Vec<ParsedEvent>, i64)> {
    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(start_offset as u64))?;
    let mut reader = BufReader::new(file);
    let mut consumed = start_offset;
    let mut events = Vec::new();
    loop {
        let (outcome, n) = read_bounded_line(&mut reader, MAX_LINE_BYTES)?;
        match outcome {
            LineOutcome::Eof | LineOutcome::Partial => break,
            LineOutcome::Oversized => {
                consumed += n as i64;
            }
            LineOutcome::Complete(mut bytes) => {
                consumed += n as i64;
                if bytes.last() == Some(&b'\r') {
                    bytes.pop();
                }
                let Ok(text) = std::str::from_utf8(&bytes) else {
                    continue;
                };
                if let Some(event) = parse_line(text, default_project, default_session) {
                    events.push(event);
                }
            }
        }
    }
    Ok((events, consumed))
}

fn load_file_rows(conn: &Connection) -> AppResult<HashMap<String, FileRow>> {
    let mut stmt = conn.prepare("SELECT path, size, mtime_ms, offset, prefix_hash FROM usage_files")?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            FileRow {
                size: row.get(1)?,
                mtime_ms: row.get(2)?,
                offset: row.get(3)?,
                prefix_hash: row.get(4)?,
            },
        ))
    })?;
    let mut map = HashMap::new();
    for row in rows {
        let (path, info) = row?;
        map.insert(path, info);
    }
    Ok(map)
}

fn write_events(conn: &Connection, file_path: &str, events: &[ParsedEvent]) -> AppResult<()> {
    let mut stmt = conn.prepare(
        "INSERT INTO usage_events(
            file_path, event_key, ts_ms, day, model, project, session_id,
            input_tokens, output_tokens, cache_creation_tokens, cache_read_tokens
         ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
         ON CONFLICT(file_path, event_key) DO UPDATE SET
            ts_ms = excluded.ts_ms,
            day = excluded.day,
            model = excluded.model,
            project = excluded.project,
            session_id = excluded.session_id,
            input_tokens = excluded.input_tokens,
            output_tokens = excluded.output_tokens,
            cache_creation_tokens = excluded.cache_creation_tokens,
            cache_read_tokens = excluded.cache_read_tokens
         WHERE (excluded.input_tokens + excluded.output_tokens + excluded.cache_creation_tokens + excluded.cache_read_tokens)
            >= (usage_events.input_tokens + usage_events.output_tokens + usage_events.cache_creation_tokens + usage_events.cache_read_tokens)",
    )?;
    for event in events {
        stmt.execute(params![
            file_path,
            event.event_key,
            event.ts_ms,
            event.day,
            event.model,
            event.project,
            event.session_id,
            event.input_tokens,
            event.output_tokens,
            event.cache_creation_tokens,
            event.cache_read_tokens
        ])?;
    }
    Ok(())
}

fn save_file_row(
    conn: &Connection,
    path: &str,
    size: i64,
    mtime_ms: i64,
    offset: i64,
    prefix: &str,
    default_project: &str,
    default_session: &str,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO usage_files(path, size, mtime_ms, offset, prefix_hash, default_project, default_session)
         VALUES(?1,?2,?3,?4,?5,?6,?7)
         ON CONFLICT(path) DO UPDATE SET
            size = excluded.size, mtime_ms = excluded.mtime_ms, offset = excluded.offset,
            prefix_hash = excluded.prefix_hash, default_project = excluded.default_project,
            default_session = excluded.default_session",
        params![path, size, mtime_ms, offset, prefix, default_project, default_session],
    )?;
    Ok(())
}

pub fn refresh_cache(conn: &Connection, claude_dir: &Path) -> Vec<String> {
    let projects_root = claude_dir.join("projects");
    let mut failed = 0usize;
    let candidates = discover_files(&projects_root, &mut failed);
    let old = match load_file_rows(conn) {
        Ok(rows) => rows,
        Err(err) => {
            return vec![format!("无法读取用量缓存：{}", err.message)];
        }
    };
    let mut valid: HashSet<String> = HashSet::new();

    for path in candidates {
        let path_str = path.to_string_lossy().to_string();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if !meta.is_file() || meta.file_type().is_symlink() {
            continue;
        }
        let size = meta.len() as i64;
        let mtime_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let prefix = match prefix_hash(&path) {
            Ok(hash) => hash,
            Err(_) => {
                failed += 1;
                continue;
            }
        };
        let old_row = old.get(&path_str);
        if let Some(row) = old_row {
            if size == row.size
                && mtime_ms == row.mtime_ms
                && row.offset == row.size
                && prefix == row.prefix_hash
            {
                valid.insert(path_str);
                continue;
            }
        }
        let (default_project, default_session) = path_defaults(&path, &projects_root);
        let mode = match old_row {
            None => Mode::Full,
            Some(row) => {
                if size < row.size || prefix != row.prefix_hash {
                    Mode::Full
                } else if size == row.size && mtime_ms == row.mtime_ms && row.offset < row.size {
                    Mode::Append(row.offset)
                } else if size > row.size {
                    Mode::Append(row.offset)
                } else {
                    Mode::Full
                }
            }
        };
        let start_offset = match &mode {
            Mode::Full => 0,
            Mode::Append(offset) => *offset,
        };
        let (events, consumed) = match parse_file(&path, start_offset, &default_project, &default_session) {
            Ok(result) => result,
            Err(_) => {
                failed += 1;
                continue;
            }
        };
        let stored_size = size.max(consumed);
        let tx = match conn.unchecked_transaction() {
            Ok(tx) => tx,
            Err(err) => {
                return vec![format!("无法写入用量缓存：{err}")];
            }
        };
        let write_result = (|| -> AppResult<()> {
            if matches!(mode, Mode::Full) {
                tx.execute("DELETE FROM usage_events WHERE file_path = ?1", params![path_str])?;
            }
            write_events(&tx, &path_str, &events)?;
            save_file_row(&tx, &path_str, stored_size, mtime_ms, consumed, &prefix, &default_project, &default_session)?;
            Ok(())
        })();
        if let Err(err) = write_result {
            return vec![format!("无法写入用量缓存：{err}")];
        }
        if tx.commit().is_err() {
            return vec!["无法写入用量缓存：提交失败。".to_string()];
        }
        valid.insert(path_str);
    }

    let stale: Vec<String> = old.keys().filter(|k| !valid.contains(*k)).cloned().collect();
    if !stale.is_empty() {
        let tx = match conn.unchecked_transaction() {
            Ok(tx) => tx,
            Err(err) => return vec![format!("无法写入用量缓存：{err}")],
        };
        for stale_path in &stale {
            let _ = tx.execute("DELETE FROM usage_events WHERE file_path = ?1", params![stale_path]);
            let _ = tx.execute("DELETE FROM usage_files WHERE path = ?1", params![stale_path]);
        }
        if tx.commit().is_err() {
            return vec!["无法写入用量缓存：提交失败。".to_string()];
        }
    }

    let mut warnings = Vec::new();
    if failed > 0 {
        warnings.push(format!("有 {failed} 个会话记录文件无法读取，已跳过。"));
    }
    warnings
}

fn date_str(date: NaiveDate) -> String {
    date.format("%Y-%m-%d").to_string()
}

fn daily_series(conn: &Connection, start: NaiveDate, end: NaiveDate) -> AppResult<Vec<DailyUsage>> {
    let start_s = date_str(start);
    let end_s = date_str(end);
    let sql = format!(
        "{DEDUP_CTE}SELECT day, COUNT(*), COUNT(DISTINCT session_id),
            COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0),
            COALESCE(SUM(cache_creation_tokens), 0), COALESCE(SUM(cache_read_tokens), 0),
            COALESCE(SUM(total_tokens), 0)
         FROM events WHERE day >= ?1 AND day <= ?2 GROUP BY day"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![start_s, end_s], |row| {
        Ok(DailyUsage {
            date: row.get(0)?,
            requests: row.get(1)?,
            sessions: row.get(2)?,
            input_tokens: row.get(3)?,
            output_tokens: row.get(4)?,
            cache_creation_tokens: row.get(5)?,
            cache_read_tokens: row.get(6)?,
            total_tokens: row.get(7)?,
        })
    })?;
    let mut by_day = HashMap::new();
    for row in rows {
        let item = row?;
        by_day.insert(item.date.clone(), item);
    }
    let mut out = Vec::new();
    let mut current = start;
    loop {
        let key = date_str(current);
        out.push(by_day.remove(&key).unwrap_or_else(|| DailyUsage {
            date: key,
            requests: 0,
            sessions: 0,
            input_tokens: 0,
            output_tokens: 0,
            cache_creation_tokens: 0,
            cache_read_tokens: 0,
            total_tokens: 0,
        }));
        if current >= end {
            break;
        }
        match current.succ_opt() {
            Some(next) => current = next,
            None => break,
        }
    }
    Ok(out)
}

fn breakdowns(conn: &Connection, start_s: &str, end_s: &str, column: &str) -> AppResult<Vec<UsageBreakdown>> {
    let sql = format!(
        "{DEDUP_CTE}SELECT {column}, COUNT(*), COUNT(DISTINCT session_id),
            COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0),
            COALESCE(SUM(cache_creation_tokens), 0), COALESCE(SUM(cache_read_tokens), 0),
            COALESCE(SUM(total_tokens), 0) AS total
         FROM events WHERE day >= ?1 AND day <= ?2
         GROUP BY {column} ORDER BY total DESC, {column} ASC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![start_s, end_s], |row| {
        Ok(UsageBreakdown {
            name: row.get(0)?,
            requests: row.get(1)?,
            sessions: row.get(2)?,
            input_tokens: row.get(3)?,
            output_tokens: row.get(4)?,
            cache_creation_tokens: row.get(5)?,
            cache_read_tokens: row.get(6)?,
            total_tokens: row.get(7)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

fn recent_sessions(conn: &Connection, start_s: &str, end_s: &str) -> AppResult<Vec<SessionUsage>> {
    let sql = format!(
        "{DEDUP_CTE}SELECT session_id, MAX(project), MIN(ts_ms), MAX(ts_ms), COUNT(*),
            COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0),
            COALESCE(SUM(cache_creation_tokens), 0), COALESCE(SUM(cache_read_tokens), 0),
            COALESCE(SUM(total_tokens), 0)
         FROM events WHERE day >= ?1 AND day <= ?2
         GROUP BY session_id ORDER BY MAX(ts_ms) DESC, session_id ASC LIMIT ?3"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![start_s, end_s, SESSION_LIMIT], |row| {
        Ok(SessionUsage {
            session_id: row.get(0)?,
            project: row.get(1)?,
            first_at: row.get(2)?,
            last_at: row.get(3)?,
            requests: row.get(4)?,
            input_tokens: row.get(5)?,
            output_tokens: row.get(6)?,
            cache_creation_tokens: row.get(7)?,
            cache_read_tokens: row.get(8)?,
            total_tokens: row.get(9)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn load_stats(conn: &Connection, claude_dir: &Path, days: Option<u32>) -> AppResult<UsageStats> {
    let warnings = refresh_cache(conn, claude_dir);
    let today = Local::now().date_naive();
    let end_s = date_str(today);
    let normalized = days.filter(|d| *d > 0);
    let start_date = match normalized {
        Some(n) => today - Duration::days(n as i64 - 1),
        None => {
            let sql = format!("{DEDUP_CTE}SELECT MIN(day) FROM events WHERE day <= ?1");
            let min_day: Option<String> = conn.query_row(&sql, params![end_s], |row| row.get(0))?;
            min_day
                .and_then(|s| NaiveDate::parse_from_str(&s, "%Y-%m-%d").ok())
                .filter(|d| *d <= today)
                .unwrap_or(today)
        }
    };
    let start_s = date_str(start_date);

    let summary_sql = format!(
        "{DEDUP_CTE}SELECT COUNT(*), COUNT(DISTINCT session_id),
            COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0),
            COALESCE(SUM(cache_creation_tokens), 0), COALESCE(SUM(cache_read_tokens), 0),
            COALESCE(SUM(total_tokens), 0),
            COALESCE(SUM(cache_read_tokens), 0),
            COALESCE(SUM(input_tokens + cache_creation_tokens + cache_read_tokens), 0)
         FROM events WHERE day >= ?1 AND day <= ?2"
    );
    let (
        requests,
        sessions,
        input_tokens,
        output_tokens,
        cache_creation_tokens,
        cache_read_tokens,
        total_tokens,
        cache_read_for_rate,
        cache_denominator,
    ): (i64, i64, i64, i64, i64, i64, i64, i64, i64) = conn.query_row(
        &summary_sql,
        params![start_s, end_s],
        |row| {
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
        },
    )?;
    let summary = UsageSummary {
        requests,
        sessions,
        input_tokens,
        output_tokens,
        cache_creation_tokens,
        cache_read_tokens,
        total_tokens,
        cache_hit_rate: if cache_denominator > 0 {
            Some(cache_read_for_rate as f64 / cache_denominator as f64)
        } else {
            None
        },
    };
    let daily = daily_series(conn, start_date, today)?;
    let heat_start = today - Duration::days(HEATMAP_DAYS - 1);
    let heat_days = daily_series(conn, heat_start, today)?;
    let models = breakdowns(conn, &start_s, &end_s, "model")?;
    let projects = breakdowns(conn, &start_s, &end_s, "project")?;
    let sessions_list = recent_sessions(conn, &start_s, &end_s)?;
    Ok(UsageStats {
        range: UsageRange {
            days: normalized,
            start: start_s,
            end: end_s,
        },
        summary,
        daily,
        heatmap: HeatmapUsage {
            start: date_str(heat_start),
            end: date_str(today),
            days: heat_days,
        },
        models,
        projects,
        sessions: sessions_list,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufReader, Cursor};

    #[test]
    fn bounded_line_reader_skips_oversized_lines_and_keeps_stream_aligned() {
        let data = format!("{}\nok\n", "a".repeat(64));
        let mut reader = BufReader::new(Cursor::new(data.into_bytes()));
        let (line, consumed) = read_bounded_line(&mut reader, 16).unwrap();
        assert!(matches!(line, LineOutcome::Oversized));
        assert_eq!(consumed, 65);
        let (line, consumed) = read_bounded_line(&mut reader, 16).unwrap();
        match line {
            LineOutcome::Complete(bytes) => assert_eq!(bytes, b"ok"),
            _ => panic!("expected complete line"),
        }
        assert_eq!(consumed, 3);
        let (line, consumed) = read_bounded_line(&mut reader, 16).unwrap();
        assert!(matches!(line, LineOutcome::Eof));
        assert_eq!(consumed, 0);
    }

    #[test]
    fn bounded_line_reader_reports_partial_tail_without_complete_line() {
        let mut reader = BufReader::new(Cursor::new(b"abc".to_vec()));
        let (line, consumed) = read_bounded_line(&mut reader, 16).unwrap();
        assert!(matches!(line, LineOutcome::Partial));
        assert_eq!(consumed, 3);
        let mut reader = BufReader::new(Cursor::new(Vec::<u8>::new()));
        let (line, consumed) = read_bounded_line(&mut reader, 16).unwrap();
        assert!(matches!(line, LineOutcome::Eof));
        assert_eq!(consumed, 0);
    }

    #[test]
    fn bounded_line_reader_handles_crlf_and_exact_limit() {
        let mut reader = BufReader::new(Cursor::new(b"abcd\r\n".to_vec()));
        let (line, consumed) = read_bounded_line(&mut reader, 6).unwrap();
        match line {
            LineOutcome::Complete(bytes) => assert_eq!(bytes, b"abcd\r"),
            _ => panic!("expected complete line"),
        }
        assert_eq!(consumed, 6);
        let mut reader = BufReader::new(Cursor::new(b"abcde\n".to_vec()));
        let (line, _) = read_bounded_line(&mut reader, 5).unwrap();
        assert!(matches!(line, LineOutcome::Oversized));
    }
}
