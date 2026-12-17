use ccct_lib::catalog::Catalog;
use ccct_lib::database;
use ccct_lib::locations::Locations;
use ccct_lib::store::Store;
use ccct_lib::usage;
use chrono::{Local, TimeZone};
use rusqlite::Connection;
use std::fs;
use std::path::{Path, PathBuf};
use tempfile::TempDir;

#[test]
fn locations_expose_claude_user_dir() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let project = dir.path().join("proj");
    fs::create_dir_all(&home).unwrap();
    fs::create_dir_all(&project).unwrap();
    let loc = Locations::new(&project, Some(&home));
    assert_eq!(loc.user_dir, home.join(".claude"));
}

#[test]
fn schema_v2_migration_preserves_v1_data_and_is_idempotent() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let project = dir.path().join("proj");
    fs::create_dir_all(&home).unwrap();
    fs::create_dir_all(&project).unwrap();
    let loc = Locations::new(&project, Some(&home));
    fs::create_dir_all(&loc.private_dir).unwrap();
    let db = loc.private_dir.join("ccct.db");
    {
        let conn = Connection::open(&db).unwrap();
        conn.execute_batch(
            "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE TABLE profiles (id TEXT PRIMARY KEY, scope TEXT NOT NULL, name TEXT NOT NULL, value_json TEXT NOT NULL, updated_at TEXT NOT NULL, created_at TEXT NOT NULL);
             CREATE TABLE backups (id TEXT PRIMARY KEY, scope TEXT NOT NULL, target_digest TEXT NOT NULL, project_key TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, created_ms INTEGER NOT NULL, existed INTEGER NOT NULL, snapshot_json TEXT NOT NULL, checksum TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'native');
             INSERT INTO meta(key, value) VALUES ('schema_version','1');
             INSERT INTO profiles(id, scope, name, value_json, updated_at, created_at)
               VALUES ('p1','user','旧方案','{}','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');",
        )
        .unwrap();
        conn.pragma_update(None, "user_version", 1).unwrap();
    }
    let conn = database::open(&loc.private_dir).unwrap();
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
    assert_eq!(version, 3);
    let has_path: i64 = conn
        .query_row("SELECT COUNT(*) FROM pragma_table_info('backups') WHERE name = 'path'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(has_path, 1);
    let profiles = database::query_profiles(&conn).unwrap();
    assert_eq!(profiles.len(), 1);
    assert_eq!(profiles[0].name, "旧方案");
    let has_tables: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('usage_files','usage_events')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(has_tables, 2);
    drop(conn);
    let reopened = database::open(&loc.private_dir).unwrap();
    assert_eq!(database::query_profiles(&reopened).unwrap().len(), 1);

    let fresh_home = dir.path().join("fresh-home");
    fs::create_dir_all(&fresh_home).unwrap();
    let fres = Locations::new(&project, Some(&fresh_home));
    let fresh = database::open(&fres.private_dir).unwrap();
    let fresh_version: i64 = fresh.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
    assert_eq!(fresh_version, 3);
    let catalog = Catalog::load();
    Store::new(&fresh, &fres, &catalog).initialize().unwrap();
}

fn setup() -> (TempDir, PathBuf, PathBuf, Connection) {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let project = dir.path().join("proj");
    fs::create_dir_all(&home).unwrap();
    fs::create_dir_all(&project).unwrap();
    let loc = Locations::new(&project, Some(&home));
    let conn = database::open(&loc.private_dir).unwrap();
    (dir, home, loc.user_dir, conn)
}

fn line_model(id: &str, ts: &str, input: u64, output: u64, cc: u64, cr: u64, session: &str, cwd: &str, model: &str) -> String {
    serde_json::json!({
        "type": "assistant", "timestamp": ts, "sessionId": session, "cwd": cwd,
        "message": { "id": id, "model": model, "usage": {
            "input_tokens": input, "output_tokens": output,
            "cache_creation_input_tokens": cc, "cache_read_input_tokens": cr
        }}
    })
    .to_string()
}

fn line_full(id: &str, ts: &str, input: u64, output: u64, cc: u64, cr: u64, session: &str, cwd: &str) -> String {
    line_model(id, ts, input, output, cc, cr, session, cwd, "claude-sonnet-4")
}

fn line(id: &str, ts: &str, input: u64, output: u64, cc: u64, cr: u64) -> String {
    line_full(id, ts, input, output, cc, cr, "s1", "/work/app")
}

fn now_ts() -> String {
    Local::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn day_ms(offset_days: i64) -> String {
    let d = Local::now().date_naive() - chrono::Duration::days(offset_days);
    Local
        .from_local_datetime(&d.and_hms_opt(12, 0, 0).unwrap())
        .single()
        .unwrap()
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn append(path: &Path, text: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).unwrap();
    }
    use std::io::Write;
    let mut file = fs::OpenOptions::new().create(true).append(true).open(path).unwrap();
    file.write_all(text.as_bytes()).unwrap();
}

fn event_rows(conn: &Connection) -> Vec<(String, String, String, String, i64, i64, i64, i64)> {
    let mut st = conn
        .prepare(
            "SELECT event_key, session_id, project, model, input_tokens, output_tokens, cache_creation_tokens, cache_read_tokens FROM usage_events ORDER BY event_key, file_path",
        )
        .unwrap();
    st.query_map([], |r| {
        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?))
    })
    .unwrap()
    .flatten()
    .collect()
}

#[test]
fn scan_parses_assistant_usage_dedupes_blocks_and_ignores_noise() {
    let (_dir, _home, claude, conn) = setup();
    let file = claude.join("projects/demo/s1.jsonl");
    let ts = now_ts();
    let mut content = String::new();
    content.push_str(&serde_json::json!({
        "type": "user", "timestamp": ts, "message": { "id": "u1", "usage": { "input_tokens": 999 } }
    }).to_string());
    content.push('\n');
    content.push_str(&line("m1", &ts, 10, 5, 2, 3));
    content.push('\n');
    content.push_str(&line("m1", &ts, 10, 5, 2, 3));
    content.push('\n');
    content.push_str(&line("m1", &ts, 10, 8, 2, 3));
    content.push('\n');
    content.push_str(&line("m1", &ts, 10, 1, 2, 3));
    content.push('\n');
    content.push_str(&line_full("m2", &ts, 20, 10, 0, 100, "s2", "/work/other"));
    content.push('\n');
    content.push_str("{not json\n");
    content.push_str("{\"type\":\"assistant\",\"message\":{\"id\":\"bad\",\"usage\":{}}}\n");
    append(&file, &content);

    let warnings = usage::refresh_cache(&conn, &claude);
    assert!(warnings.is_empty());
    let rows = event_rows(&conn);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0], ("m1".into(), "s1".into(), "/work/app".into(), "claude-sonnet-4".into(), 10, 8, 2, 3));
    assert_eq!(rows[1], ("m2".into(), "s2".into(), "/work/other".into(), "claude-sonnet-4".into(), 20, 10, 0, 100));
}

#[test]
fn scan_handles_partial_tail_then_incremental_append() {
    let (_dir, _home, claude, conn) = setup();
    let file = claude.join("projects/demo/s1.jsonl");
    let ts = now_ts();
    let l1 = line("m1", &ts, 1, 1, 0, 0);
    let l2 = line("m2", &ts, 2, 2, 0, 0);
    let l3 = line("m3", &ts, 3, 3, 0, 0);
    let split = l3.len() / 2;
    append(&file, &(l1.clone() + "\n"));
    usage::refresh_cache(&conn, &claude);
    assert_eq!(event_rows(&conn).len(), 1);
    let offset = |c: &Connection| -> i64 {
        c.query_row("SELECT offset FROM usage_files WHERE path = ?1", [file.to_string_lossy().as_ref()], |r| r.get(0)).unwrap()
    };
    let size = |c: &Connection| -> i64 {
        c.query_row("SELECT size FROM usage_files WHERE path = ?1", [file.to_string_lossy().as_ref()], |r| r.get(0)).unwrap()
    };
    let consumed = (l1.len() + 1) as i64;
    assert_eq!(offset(&conn), consumed);
    assert_eq!(size(&conn), consumed);

    append(&file, &(l2.clone() + "\n" + &l3[..split]));
    usage::refresh_cache(&conn, &claude);
    assert_eq!(event_rows(&conn).len(), 2);
    let expected_consumed = consumed + (l2.len() + 1) as i64;
    assert_eq!(offset(&conn), expected_consumed);
    assert!(offset(&conn) < size(&conn));

    append(&file, &(l3[split..].to_string() + "\n"));
    usage::refresh_cache(&conn, &claude);
    assert_eq!(event_rows(&conn).len(), 3);
    assert_eq!(offset(&conn), size(&conn));
    usage::refresh_cache(&conn, &claude);
    assert_eq!(event_rows(&conn).len(), 3);
}

#[test]
fn scan_reparses_replaced_truncated_and_same_size_files() {
    let (_dir, _home, claude, conn) = setup();
    let file = claude.join("projects/demo/s1.jsonl");
    let ts = now_ts();
    append(&file, &(line("m_a", &ts, 1, 1, 0, 0) + "\n" + &line("m_b", &ts, 2, 2, 0, 0) + "\n"));
    usage::refresh_cache(&conn, &claude);
    assert_eq!(event_rows(&conn).len(), 2);

    let short = line("m_c", &ts, 3, 3, 0, 0) + "\n";
    fs::write(&file, &short).unwrap();
    usage::refresh_cache(&conn, &claude);
    let rows = event_rows(&conn);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, "m_c");

    let same_size = short.replace("m_c", "m_d");
    assert_eq!(same_size.len(), short.len());
    fs::write(&file, &same_size).unwrap();
    usage::refresh_cache(&conn, &claude);
    let rows = event_rows(&conn);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, "m_d");

    usage::refresh_cache(&conn, &claude);
    assert_eq!(event_rows(&conn).len(), 1);
}

#[test]
fn scan_reconciles_removed_files_and_config_switch() {
    let (dir, _home, claude, conn) = setup();
    let ts = now_ts();
    let file_a = claude.join("projects/demo/a.jsonl");
    let file_b = claude.join("projects/demo/b.jsonl");
    append(&file_a, &(line("dup", &ts, 1, 1, 0, 0) + "\n"));
    append(&file_b, &(line("dup", &ts, 2, 9, 0, 0) + "\n"));
    usage::refresh_cache(&conn, &claude);
    assert_eq!(event_rows(&conn).len(), 2);

    fs::remove_file(&file_a).unwrap();
    usage::refresh_cache(&conn, &claude);
    let rows = event_rows(&conn);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].5, 9);

    let other_dir = dir.path().join("other-claude");
    append(&other_dir.join("projects/demo/x.jsonl"), &(line("other", &ts, 4, 4, 0, 0) + "\n"));
    usage::refresh_cache(&conn, &other_dir);
    let rows = event_rows(&conn);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, "other");
}

#[test]
fn scan_includes_nested_subagents_and_project_fallbacks() {
    let (_dir, _home, claude, conn) = setup();
    let ts = now_ts();
    let main = claude.join("projects/-home-demo/main.jsonl");
    append(&main, &(line("n1", &ts, 1, 1, 0, 0) + "\n"));
    // rewrite line to drop sessionId/cwd for fallback assertions
    let raw: serde_json::Value = serde_json::from_str(&line("n1", &ts, 1, 1, 0, 0)).unwrap();
    let mut raw = raw;
    raw.as_object_mut().unwrap().remove("sessionId");
    raw.as_object_mut().unwrap().remove("cwd");
    fs::write(&main, raw.to_string() + "\n").unwrap();
    let sub = claude.join("projects/-home-demo/main/subagents/agent-1.jsonl");
    append(&sub, &(line_full("n2", &ts, 2, 2, 0, 0, "sub", "/work/nested") + "\n"));
    usage::refresh_cache(&conn, &claude);
    let rows = event_rows(&conn);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].1, "main");
    assert_eq!(rows[0].2, "-home-demo");
    assert_eq!(rows[1].1, "sub");
    assert_eq!(rows[1].2, "/work/nested");
}

#[test]
fn scan_skips_symlinks_and_missing_projects_dir() {
    let (dir, _home, claude, conn) = setup();
    assert!(usage::refresh_cache(&conn, &claude).is_empty());
    assert!(event_rows(&conn).is_empty());

    let ts = now_ts();
    let real = claude.join("projects/real/s.jsonl");
    append(&real, &(line("real", &ts, 1, 1, 0, 0) + "\n"));
    let outside = dir.path().join("outside");
    append(&outside.join("y.jsonl"), &(line("leak", &ts, 1, 1, 0, 0) + "\n"));
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&outside, claude.join("projects/link")).unwrap();
        std::os::unix::fs::symlink(outside.join("y.jsonl"), claude.join("projects/real/linked.jsonl")).unwrap();
    }
    #[cfg(not(unix))]
    let _ = &outside;
    usage::refresh_cache(&conn, &claude);
    let rows = event_rows(&conn);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, "real");
}

#[test]
fn scan_skips_oversized_lines() {
    let (_dir, _home, claude, conn) = setup();
    let ts = now_ts();
    let padding = "a".repeat(8 * 1024 * 1024 + 100);
    let huge = format!(
        "{{\"type\":\"assistant\",\"timestamp\":\"{ts}\",\"message\":{{\"id\":\"huge\",\"usage\":{{\"input_tokens\":5}},\"model\":\"m\",\"content\":\"{padding}\"}}}}"
    );
    let file = claude.join("projects/demo/s1.jsonl");
    append(&file, &(huge + "\n" + &line("ok", &ts, 7, 7, 0, 0) + "\n"));
    usage::refresh_cache(&conn, &claude);
    let rows = event_rows(&conn);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, "ok");
}

#[test]
fn stats_aggregates_totals_breakdowns_heatmap_and_ranges() {
    let (dir, _home, claude, conn) = setup();
    let today = Local::now().date_naive();
    let today_s = today.format("%Y-%m-%d").to_string();
    let start_s = (today - chrono::Duration::days(10)).format("%Y-%m-%d").to_string();
    let heat_start = (today - chrono::Duration::days(370)).format("%Y-%m-%d").to_string();
    let ts0 = day_ms(0);
    let ts10 = day_ms(10);
    let file_a = claude.join("projects/p/a/s1.jsonl");
    let file_b = claude.join("projects/p/b/s2.jsonl");
    let mut a = String::new();
    a.push_str(&line_model("m1", &ts0, 10, 5, 2, 3, "s1", "/work/a", "model-a"));
    a.push('\n');
    a.push_str(&line_model("m3", &ts10, 1, 1, 0, 8, "s3", "/work/a", "model-a"));
    a.push('\n');
    append(&file_a, &a);
    let mut b = String::new();
    b.push_str(&line_model("m2", &ts0, 20, 10, 0, 100, "s2", "/work/b", "model-b"));
    b.push('\n');
    b.push_str(&line_model("m1", &ts0, 10, 5, 2, 3, "s1", "/work/a", "model-a"));
    b.push('\n');
    append(&file_b, &b);

    let stats = serde_json::to_value(usage::load_stats(&conn, &claude, None).unwrap()).unwrap();
    assert_eq!(stats["range"]["days"], serde_json::Value::Null);
    assert_eq!(stats["range"]["start"], start_s);
    assert_eq!(stats["range"]["end"], today_s);
    let summary = &stats["summary"];
    assert_eq!(summary["requests"], 3);
    assert_eq!(summary["sessions"], 3);
    assert_eq!(summary["inputTokens"], 31);
    assert_eq!(summary["outputTokens"], 16);
    assert_eq!(summary["cacheCreationTokens"], 2);
    assert_eq!(summary["cacheReadTokens"], 111);
    assert_eq!(summary["totalTokens"], 160);
    let rate = summary["cacheHitRate"].as_f64().unwrap();
    assert!((rate - 111.0 / 144.0).abs() < 1e-9);

    let daily = stats["daily"].as_array().unwrap();
    assert_eq!(daily.len(), 11);
    assert_eq!(daily[0]["date"], start_s);
    assert_eq!(daily[0]["totalTokens"], 10);
    assert_eq!(daily[0]["requests"], 1);
    assert_eq!(daily[1]["totalTokens"], 0);
    assert_eq!(daily[1]["requests"], 0);
    let last = &daily[10];
    assert_eq!(last["date"], today_s);
    assert_eq!(last["totalTokens"], 150);
    assert_eq!(last["requests"], 2);
    assert_eq!(last["sessions"], 2);

    let heat = stats["heatmap"].as_array().map(|_| ()).unwrap_or(());
    let _ = heat;
    assert_eq!(stats["heatmap"]["start"], heat_start);
    assert_eq!(stats["heatmap"]["end"], today_s);
    let heat_days = stats["heatmap"]["days"].as_array().unwrap();
    assert_eq!(heat_days.len(), 371);
    assert_eq!(heat_days[0]["date"], heat_start);
    assert_eq!(heat_days[370]["date"], today_s);
    assert_eq!(heat_days[370]["totalTokens"], 150);
    assert_eq!(heat_days[0]["totalTokens"], 0);

    let models = stats["models"].as_array().unwrap();
    assert_eq!(models.len(), 2);
    assert_eq!(models[0]["name"], "model-b");
    assert_eq!(models[0]["requests"], 1);
    assert_eq!(models[0]["totalTokens"], 130);
    assert_eq!(models[1]["name"], "model-a");
    assert_eq!(models[1]["requests"], 2);
    assert_eq!(models[1]["sessions"], 2);
    assert_eq!(models[1]["totalTokens"], 30);
    assert_eq!(models[1]["cacheReadTokens"], 11);

    let projects = stats["projects"].as_array().unwrap();
    assert_eq!(projects.len(), 2);
    assert_eq!(projects[0]["name"], "/work/b");
    assert_eq!(projects[0]["totalTokens"], 130);
    assert_eq!(projects[1]["name"], "/work/a");
    assert_eq!(projects[1]["requests"], 2);
    assert_eq!(projects[1]["totalTokens"], 30);

    let sessions = stats["sessions"].as_array().unwrap();
    assert_eq!(sessions.len(), 3);
    assert_eq!(sessions[2]["sessionId"], "s3");
    assert_eq!(sessions[2]["project"], "/work/a");
    let s1 = sessions.iter().find(|s| s["sessionId"] == "s1").unwrap();
    assert_eq!(s1["project"], "/work/a");
    assert_eq!(s1["requests"], 1);
    assert_eq!(s1["totalTokens"], 20);
    assert_eq!(s1["firstAt"], s1["lastAt"]);
    assert!(sessions[0]["lastAt"].as_i64().unwrap() >= sessions[1]["lastAt"].as_i64().unwrap());
    assert!(sessions[1]["lastAt"].as_i64().unwrap() >= sessions[2]["lastAt"].as_i64().unwrap());

    let week = serde_json::to_value(usage::load_stats(&conn, &claude, Some(7)).unwrap()).unwrap();
    assert_eq!(week["range"]["days"], 7);
    assert_eq!(week["range"]["start"], (today - chrono::Duration::days(6)).format("%Y-%m-%d").to_string());
    assert_eq!(week["summary"]["requests"], 2);
    assert_eq!(week["summary"]["totalTokens"], 150);
    assert_eq!(week["daily"].as_array().unwrap().len(), 7);
    assert_eq!(week["heatmap"]["days"].as_array().unwrap().len(), 371);
    assert_eq!(week["models"].as_array().unwrap().len(), 2);
    assert_eq!(week["sessions"].as_array().unwrap().len(), 2);

    let all_zero = serde_json::to_value(usage::load_stats(&conn, &claude, Some(0)).unwrap()).unwrap();
    assert_eq!(all_zero["range"]["days"], serde_json::Value::Null);
    assert_eq!(all_zero["summary"]["requests"], 3);
    let _ = dir;
}

#[test]
fn stats_empty_state() {
    let (_dir, _home, claude, conn) = setup();
    let today = Local::now().date_naive().format("%Y-%m-%d").to_string();
    let stats = serde_json::to_value(usage::load_stats(&conn, &claude, None).unwrap()).unwrap();
    for key in [
        "requests",
        "sessions",
        "inputTokens",
        "outputTokens",
        "cacheCreationTokens",
        "cacheReadTokens",
        "totalTokens",
    ] {
        assert_eq!(stats["summary"][key], 0, "{key}");
    }
    assert_eq!(stats["summary"]["cacheHitRate"], serde_json::Value::Null);
    let daily = stats["daily"].as_array().unwrap();
    assert_eq!(daily.len(), 1);
    assert_eq!(daily[0]["date"], today);
    assert_eq!(daily[0]["totalTokens"], 0);
    let heat_days = stats["heatmap"]["days"].as_array().unwrap();
    assert_eq!(heat_days.len(), 371);
    assert!(heat_days.iter().all(|d| d["totalTokens"] == 0 && d["requests"] == 0));
    assert_eq!(stats["models"].as_array().unwrap().len(), 0);
    assert_eq!(stats["projects"].as_array().unwrap().len(), 0);
    assert_eq!(stats["sessions"].as_array().unwrap().len(), 0);
    assert_eq!(stats["warnings"].as_array().unwrap().len(), 0);
    assert_eq!(stats["range"]["start"], today);
    assert_eq!(stats["range"]["end"], today);
}

#[test]
fn stats_caps_sessions_list_at_100_but_summary_counts_all() {
    let (_dir, _home, claude, conn) = setup();
    let base = Local::now() - chrono::Duration::seconds(300);
    let file = claude.join("projects/p/s.jsonl");
    let mut text = String::new();
    for i in 0..105 {
        let ts = (base + chrono::Duration::seconds(i)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let session = format!("sess-{i:03}");
        let id = format!("ev-{i:03}");
        text.push_str(&line_model(&id, &ts, 1, 1, 0, 0, &session, "/work/cap", "m"));
        text.push('\n');
    }
    append(&file, &text);
    let stats = serde_json::to_value(usage::load_stats(&conn, &claude, None).unwrap()).unwrap();
    assert_eq!(stats["summary"]["sessions"], 105);
    assert_eq!(stats["summary"]["requests"], 105);
    let sessions = stats["sessions"].as_array().unwrap();
    assert_eq!(sessions.len(), 100);
    assert_eq!(sessions[0]["sessionId"], "sess-104");
    assert_eq!(sessions[99]["sessionId"], "sess-005");
}

#[test]
fn stats_excludes_future_dated_events() {
    let (_dir, _home, claude, conn) = setup();
    let file = claude.join("projects/p/s.jsonl");
    let mut text = String::new();
    text.push_str(&line_model("today", &day_ms(0), 1, 1, 0, 0, "s1", "/work/a", "m"));
    text.push('\n');
    text.push_str(&line_model("future", &day_ms(-3), 5, 5, 0, 0, "s2", "/work/a", "m"));
    text.push('\n');
    append(&file, &text);
    let stats = serde_json::to_value(usage::load_stats(&conn, &claude, None).unwrap()).unwrap();
    assert_eq!(stats["summary"]["requests"], 1);
    assert_eq!(stats["summary"]["totalTokens"], 2);
    assert_eq!(stats["sessions"].as_array().unwrap().len(), 1);
}
