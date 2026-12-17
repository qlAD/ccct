use ccct_lib::catalog::Catalog;
use ccct_lib::database;
use ccct_lib::extensions;
use ccct_lib::error::ApiError;
use ccct_lib::fsutil::{compact_json, hash_hex};
use ccct_lib::locations::{target_id, Locations};
use ccct_lib::state::{AppState, BaseOptions};
use ccct_lib::store::Store;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use tempfile::TempDir;
use uuid::Uuid;

struct Env {
    _dir: TempDir,
    root: PathBuf,
    home: PathBuf,
    project: PathBuf,
    loc: Locations,
    conn: Connection,
    catalog: Catalog,
}

impl Env {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        let home = root.join("home");
        let project = root.join("demo");
        fs::create_dir_all(&home).unwrap();
        fs::create_dir_all(&project).unwrap();
        let catalog = Catalog::load();
        let loc = Locations::new(&project, Some(&home));
        let conn = database::open(&loc.private_dir).unwrap();
        Store::new(&conn, &loc, &catalog).initialize().unwrap();
        Self {
            _dir: dir,
            root,
            home,
            project,
            loc,
            conn,
            catalog,
        }
    }
    fn store(&self) -> Store<'_> {
        Store::new(&self.conn, &self.loc, &self.catalog)
    }
    fn state(&self) -> Value {
        serde_json::to_value(self.store().state().unwrap()).unwrap()
    }
    fn apply(&self, scope: &str, value: Value) -> Result<Value, ApiError> {
        let st = self.state();
        self.apply_with(&st, scope, value)
    }
    fn apply_with(&self, st: &Value, scope: &str, value: Value) -> Result<Value, ApiError> {
        let rev = rev_of(st, scope);
        self.store().apply(scope, &rev, &value).map(|r| serde_json::to_value(r).unwrap())
    }
    fn restore_with(&self, st: &Value, record: &Value) -> Result<Value, ApiError> {
        let scope = record["scope"].as_str().unwrap();
        let id = record["id"].as_str().unwrap();
        let rev = rev_of(st, scope);
        self.store().restore(scope, &rev, id).map(|r| serde_json::to_value(r).unwrap())
    }
    fn state_for(&self, project: &Path) -> Value {
        let loc = Locations::new(project, Some(&self.home));
        let conn = database::open(&loc.private_dir).unwrap();
        let store = Store::new(&conn, &loc, &self.catalog);
        serde_json::to_value(store.state().unwrap()).unwrap()
    }
}

fn rev_of(st: &Value, scope: &str) -> String {
    st["scopes"][scope]["revision"].as_str().unwrap().to_string()
}

fn err_status(r: Result<Value, ApiError>) -> u16 {
    match r {
        Ok(v) => panic!("expected error, got {v}"),
        Err(e) => e.status,
    }
}

fn read_json(path: &Path) -> Value {
    serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn isolated_startup_reads_no_actual_state_and_lists_all_scopes() {
    let env = Env::new();
    let st = env.state();
    let scopes = st["scopes"].as_object().unwrap();
    assert_eq!(scopes.len(), 15);
    for (_, data) in scopes {
        assert!(data["path"].as_str().unwrap().starts_with(env.root.to_str().unwrap()));
        assert_eq!(data["exists"], false);
        assert!(!data["revision"].as_str().unwrap().is_empty());
    }
    assert_eq!(scopes["managed"]["readonly"], true);
    assert_eq!(scopes["managedMcp"]["readonly"], true);
    assert_eq!(scopes["managedMd"]["readonly"], true);
    assert_eq!(scopes["keybindings"]["value"], json!({"bindings": []}));
    assert_eq!(scopes["mcp"]["value"], json!({"mcpServers": {}}));
    for key in ["userMd", "projectMd", "dotMd", "localMd", "managedMd"] {
        assert_eq!(scopes[key]["value"], json!({"content": ""}));
    }
    assert_eq!(st["profiles"], json!([]));
    assert_eq!(st["backups"], json!([]));
    assert!(fs::read_dir(&env.project).unwrap().next().is_none());
    let names: Vec<String> = fs::read_dir(&env.home)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
        .collect();
    assert_eq!(names, vec![".ccct".to_string()]);
}

#[test]
fn validation_scope_and_profile_api_errors() {
    let env = Env::new();
    let st = env.state();
    assert_eq!(err_status(env.store().apply("constructor", "x", &json!({})).map(|r| serde_json::to_value(r).unwrap())), 400);
    assert_eq!(err_status(env.store().apply("../test", "x", &json!({})).map(|r| serde_json::to_value(r).unwrap())), 400);
    assert_eq!(err_status(env.apply("user", json!({"__proto__": {"model": 1}}))), 400);
    assert_eq!(err_status(env.store().delete_profile("../outside").map(|r| serde_json::to_value(r).unwrap())), 400);
    let _ = st;
}

#[test]
fn profiles_support_save_copy_rename_delete_and_persistence() {
    let env = Env::new();
    let base = json!({"scope": "user", "value": {"model": "opus"}, "name": " 编程 "});
    let saved = env.store().save_profile(None, "user", &json!(" 编程 "), &json!({"model": "opus"})).unwrap();
    let saved = serde_json::to_value(saved).unwrap();
    let p = saved["profiles"][0].clone();
    assert_eq!(p["name"], "编程");
    assert_eq!(err_status(env.store().save_profile(None, "user", &json!(" 编程 "), &json!({"model": "opus"})).map(|r| serde_json::to_value(r).unwrap())), 409);
    let copy = env.store().save_profile(None, "user", &json!("编程副本"), &json!({"model": "opus"})).unwrap();
    assert_eq!(copy.profiles.len(), 2);
    let id = p["id"].as_str().unwrap().to_string();
    let updated = env.store().save_profile(Some(id.clone()), "user", &json!("新名字"), &json!({"language": "Chinese"})).unwrap();
    let updated = serde_json::to_value(updated).unwrap();
    assert_eq!(updated["profiles"].as_array().unwrap().iter().find(|x| x["id"] == id).unwrap()["name"], "新名字");

    // Reopen the SQLite store to simulate an app restart.
    let loc = Locations::new(&env.project, Some(&env.home));
    let conn2 = database::open(&loc.private_dir).unwrap();
    let store2 = Store::new(&conn2, &loc, &env.catalog);
    let persisted = serde_json::to_value(store2.state().unwrap()).unwrap();
    assert_eq!(persisted["profiles"], updated["profiles"]);
    let after_delete = store2.delete_profile(&id).unwrap();
    assert_eq!(after_delete.profiles.len(), 1);
    assert_eq!(err_status(store2.save_profile(Some(id.clone()), "user", &json!("x"), &json!({})).map(|r| serde_json::to_value(r).unwrap())), 404);
    assert_eq!(err_status(store2.save_profile(None, "user", &json!(""), &json!({})).map(|r| serde_json::to_value(r).unwrap())), 400);
    let _ = base;
    assert_eq!(fs::read_dir(&env.project).unwrap().count(), 0);
}

#[test]
fn atomic_apply_validates_stale_writes_and_restores_absence_and_exact_bytes() {
    let env = Env::new();
    let initial = env.state();
    let file = PathBuf::from(initial["scopes"]["project"]["path"].as_str().unwrap());
    let bad = env.apply_with(&initial, "project", json!({"model": 4})).unwrap_err();
    assert_eq!(bad.status, 422);
    let issues = bad.issues.unwrap();
    assert!(issues.iter().any(|i| i.path == "model" && i.level == "error"));
    assert!(!file.exists());

    let value = json!({"model": "opus", "futureSetting": true});
    let st = env.apply_with(&initial, "project", value.clone()).unwrap();
    assert_eq!(read_json(&file), value);
    assert_eq!(st["backups"].as_array().unwrap().len(), 1);
    assert_eq!(st["backups"][0]["existed"], false);
    assert_eq!(err_status(env.apply_with(&initial, "project", json!({"model": "sonnet"}))), 409);

    let first_backup = st["backups"][0].clone();
    let restored_absent = env.restore_with(&st, &first_backup).unwrap();
    assert!(!file.exists());
    let existed_backup = restored_absent["backups"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["existed"] == true)
        .unwrap()
        .clone();
    let restored = env.restore_with(&restored_absent, &existed_backup).unwrap();
    assert_eq!(read_json(&file), value);

    // BOM + CRLF must be restored byte-for-byte.
    let before = "\u{feff}{ \"model\": \"sonnet\" }\r\n";
    fs::write(&file, before).unwrap();
    assert_eq!(err_status(env.apply_with(&restored, "project", json!({"model": "haiku"}))), 409);
    let refreshed = env.state();
    let st = env.apply_with(&refreshed, "project", json!({"model": "haiku"})).unwrap();
    let record = st["backups"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| !refreshed["backups"].as_array().unwrap().iter().any(|x| x["id"] == b["id"]))
        .unwrap()
        .clone();
    let after = env.restore_with(&st, &record).unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(), before);
    let names: Vec<String> = fs::read_dir(file.parent().unwrap())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
        .collect();
    assert_eq!(names, vec!["settings.json".to_string()]);
    let _ = after;
}

#[test]
fn damaged_json_is_repairable_and_private_global_data_never_leaks() {
    let env = Env::new();
    let st = env.state();
    let user_file = PathBuf::from(st["scopes"]["user"]["path"].as_str().unwrap());
    fs::create_dir_all(user_file.parent().unwrap()).unwrap();
    fs::write(&user_file, "{\"model\":}").unwrap();
    let global_file = PathBuf::from(st["scopes"]["global"]["path"].as_str().unwrap());
    let broken_global = "{\"privateToken\": \"sensitiveValue\",}";
    fs::write(&global_file, broken_global).unwrap();
    let st = env.state();
    assert!(st["scopes"]["user"]["error"].as_str().is_some());
    assert_eq!(st["scopes"]["user"]["raw"], "{\"model\":}");
    assert_eq!(st["scopes"]["global"]["readonly"], true);
    assert!(st["scopes"]["global"].get("raw").is_none());
    assert!(!serde_json::to_string(&st).unwrap().contains("sensitiveValue"));
    let fixed = env.apply("user", json!({"model": "sonnet"})).unwrap();
    assert!(fixed["scopes"]["user"].get("error").is_none());
    let err = env.apply("global", json!({"copyOnSelect": true})).unwrap_err();
    assert_eq!(err.status, 400);
    assert!(!serde_json::to_string(&err).unwrap().contains("sensitiveValue"));
    assert_eq!(fs::read_to_string(&global_file).unwrap(), broken_global);
}

#[test]
fn global_json_views_preserve_unrelated_data_and_privacy_on_restore() {
    let env = Env::new();
    let file = env.home.join(".claude.json");
    let project = env.project.to_string_lossy().to_string();
    let data = json!({
        "accountName": "privateValue",
        "authToken": "privateSecret",
        "projects": {
            project.clone(): {"hasTrustDialogAccepted": false, "lastCost": 0.015},
            "mystery": {"otherToken": "privateOther"}
        },
        "copyOnSelect": true
    });
    fs::write(&file, serde_json::to_string_pretty(&data).unwrap()).unwrap();
    let st = env.state();
    let st_text = serde_json::to_string(&st).unwrap();
    for secret in ["privateValue", "privateSecret", "privateOther", "hasTrustDialogAccepted"] {
        assert!(!st_text.contains(secret), "leaked {secret}");
    }
    assert_eq!(st["scopes"]["global"]["value"], json!({"copyOnSelect": true}));
    assert_eq!(err_status(env.apply_with(&st, "global", json!({"projects": {}}))), 400);
    assert_eq!(err_status(env.apply_with(&st, "userMcp", json!({"mcpServers": {}, "projects": {}}))), 400);
    let global = env.apply_with(&st, "global", json!({"copyOnSelect": false})).unwrap();
    let user_mcp = json!({"mcpServers": {"one": {"command": "node", "args": ["sample.js"]}}});
    let local_mcp = json!({"mcpServers": {"two": {"type": "http", "url": "https://example.org/mcp"}}});
    assert_eq!(err_status(env.apply_with(&st, "userMcp", user_mcp.clone())), 409);
    let user = env.apply_with(&global, "userMcp", user_mcp.clone()).unwrap();
    let local = env.apply_with(&user, "localMcp", local_mcp.clone()).unwrap();
    assert_eq!(local["scopes"]["localMcp"]["value"], local_mcp);
    assert_eq!(local["scopes"]["userMcp"]["value"], user_mcp);

    // Restore the backup created before the global preference change.
    let global_backup = global["backups"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["scope"] == "global")
        .unwrap()
        .clone();
    let restored = env.restore_with(&local, &global_backup).unwrap();
    let expected = json!({
        "accountName": "privateValue",
        "authToken": "privateSecret",
        "projects": {
            project.clone(): {"hasTrustDialogAccepted": false, "lastCost": 0.015, "mcpServers": local_mcp["mcpServers"]},
            "mystery": {"otherToken": "privateOther"}
        },
        "copyOnSelect": true,
        "mcpServers": user_mcp["mcpServers"]
    });
    assert_eq!(read_json(&file), expected);

    let undo_local = restored["backups"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["scope"] == "localMcp")
        .unwrap()
        .clone();
    let undone = env.restore_with(&restored, &undo_local).unwrap();
    let undo_user = undone["backups"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["scope"] == "userMcp")
        .unwrap()
        .clone();
    env.restore_with(&undone, &undo_user).unwrap();
    assert_eq!(read_json(&file), data);

    // No backup snapshots stored private fields.
    let mut stmt = env.conn.prepare("SELECT snapshot_json FROM backups").unwrap();
    let snaps: Vec<String> = stmt.query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
    for s in snaps {
        for secret in ["privateValue", "privateSecret", "privateOther", "hasTrustDialogAccepted"] {
            assert!(!s.contains(secret), "backup leaked {secret}");
        }
    }
}

#[test]
fn partial_global_updates_keep_numeric_literals_losslessly() {
    let env = Env::new();
    let file = env.home.join(".claude.json");
    fs::write(&file, "{\"accountId\":12345678901234567890, \"lastCost\":0.12345678901234567890123}").unwrap();
    let st = env.state();
    env.apply_with(&st, "global", json!({"copyOnSelect": false})).unwrap();
    let text = fs::read_to_string(&file).unwrap();
    assert!(text.contains("\"accountId\": 12345678901234567890"), "{text}");
    assert!(text.contains("\"lastCost\": 0.12345678901234567890123"), "{text}");
}

#[test]
fn managed_fragments_merge_in_order_and_remain_read_only() {
    let env = Env::new();
    let dir = env.home.join("ClaudeCode");
    let drops = dir.join("managed-settings.d");
    fs::create_dir_all(&drops).unwrap();
    fs::write(
        dir.join("managed-settings.json"),
        serde_json::to_string(&json!({"model": "sonnet", "permissions": {"deny": ["Read"], "ask": ["Edit"]}})).unwrap(),
    )
    .unwrap();
    fs::write(
        drops.join("20.json"),
        serde_json::to_string(&json!({"model": "haiku", "permissions": {"deny": ["Read", "Bash"]}, "fallbackModel": ["haiku"]})).unwrap(),
    )
    .unwrap();
    fs::write(drops.join("10.json"), serde_json::to_string(&json!({"model": "opus", "fallbackModel": ["opus"]})).unwrap()).unwrap();
    fs::write(drops.join(".hidden.json"), "{\"ignored\":true}").unwrap();
    let st = env.state();
    assert_eq!(
        st["scopes"]["managed"]["value"],
        json!({"model": "haiku", "permissions": {"deny": ["Read", "Bash"], "ask": ["Edit"]}, "fallbackModel": ["haiku"]})
    );
    assert_eq!(err_status(env.apply_with(&st, "managed", json!({}))), 403);
    assert_eq!(err_status(env.restore_with(&st, &json!({"scope": "managed", "id": "00000000-0000-4000-8000-000000000000"}))), 403);
}

#[test]
fn managed_mcp_and_instructions_are_independent_read_only_sources() {
    let env = Env::new();
    let dir = env.home.join("ClaudeCode");
    fs::create_dir_all(&dir).unwrap();
    let mcp_file = dir.join("managed-mcp.json");
    let deployed = json!({"mcpServers": {"policy": {"command": "node", "args": ["managed.js"]}}});
    fs::write(&mcp_file, serde_json::to_string(&deployed).unwrap()).unwrap();
    let md_file = dir.join("CLAUDE.md");
    fs::write(&md_file, "# 企业规范\n").unwrap();
    let st = env.state();
    assert_eq!(st["scopes"]["managed"]["value"], json!({}));
    assert_eq!(st["scopes"]["managedMcp"]["value"], deployed);
    assert_eq!(st["scopes"]["managedMcp"]["readonly"], true);
    assert_eq!(st["scopes"]["managedMd"]["value"], json!({"content": "# 企业规范\n"}));
    assert_eq!(st["scopes"]["mcp"]["value"], json!({"mcpServers": {}}));

    let value = json!({"content": "可保存的草稿\n@../elsewhere"});
    let edited = env.store().save_profile(None, "managedMd", &json!("规范草稿"), &value).unwrap();
    let edited = serde_json::to_value(edited).unwrap();
    let local = env.store().save_profile(None, "localMd", &json!("规范草稿2"), &value).unwrap();
    assert_eq!(local.profiles.len(), edited["profiles"].as_array().unwrap().len() + 1);
    assert_eq!(err_status(env.apply_with(&st, "managedMcp", json!({"mcpServers": {}}))), 403);
    assert_eq!(err_status(env.apply_with(&st, "managedMd", value.clone())), 403);
    assert_eq!(err_status(env.restore_with(&st, &json!({"scope": "managedMcp", "id": "00000000-0000-4000-8000-000000000000"}))), 403);
    assert_eq!(read_json(&mcp_file), deployed);
    assert_eq!(fs::read_to_string(&md_file).unwrap(), "# 企业规范\n");
    assert!(!env.project.join("CLAUDE.local.md").exists());
}

#[test]
fn backup_checksum_tampering_is_rejected_without_changing_disk() {
    let env = Env::new();
    let st = env.apply("local", json!({"model": "sonnet"})).unwrap();
    let backup_id = st["backups"][0]["id"].as_str().unwrap().to_string();
    let file = PathBuf::from(st["scopes"]["local"]["path"].as_str().unwrap());
    env.conn
        .execute("UPDATE backups SET snapshot_json = ?1 WHERE id = ?2", rusqlite::params!["{}", backup_id])
        .unwrap();
    assert_eq!(err_status(env.restore_with(&st, &st["backups"][0])), 400);
    assert_eq!(read_json(&file), json!({"model": "sonnet"}));
}

#[test]
fn project_backups_cannot_restore_another_project_or_leak_across_local_mcp() {
    let env = Env::new();
    let st = env.apply("local", json!({"model": "opus"})).unwrap();
    let st = env.apply_with(&st, "localMcp", json!({"mcpServers": {"one": {"command": "node"}}})).unwrap();
    let other_project = env.root.join("other");
    fs::create_dir_all(&other_project).unwrap();
    let other = env.state_for(&other_project);
    assert_eq!(other["backups"], json!([]));
    assert_eq!(other["scopes"]["localMcp"]["value"], json!({"mcpServers": {}}));
    assert_eq!(st["backups"].as_array().unwrap().len(), 2);
    let other_loc = Locations::new(&other_project, Some(&env.home));
    let other_conn = database::open(&other_loc.private_dir).unwrap();
    let other_store = Store::new(&other_conn, &other_loc, &env.catalog);
    for item in st["backups"].as_array().unwrap() {
        let scope = item["scope"].as_str().unwrap();
        let id = item["id"].as_str().unwrap();
        let rev = rev_of(&other, scope);
        assert_eq!(other_store.restore(scope, &rev, id).unwrap_err().status, 404);
    }
}

#[cfg(unix)]
#[test]
fn linked_project_settings_directory_is_never_followed() {
    use std::os::unix::fs::symlink;
    let env = Env::new();
    let outside = env.root.join("outside");
    fs::create_dir_all(&outside).unwrap();
    let st = env.state();
    symlink(&outside, env.project.join(".claude")).unwrap();
    let after = env.state();
    assert_eq!(after["scopes"]["project"]["readonly"], true);
    assert_eq!(err_status(env.apply_with(&st, "project", json!({"model": "opus"}))), 403);
    assert_eq!(env.state()["scopes"]["dotMd"]["readonly"], true);
    assert_eq!(err_status(env.apply_with(&st, "dotMd", json!({"content": "Do not follow."}))), 403);
    assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
}

#[test]
fn markdown_files_preserve_raw_text_and_restore_exactly() {
    let env = Env::new();
    fs::write(env.project.join("other.md"), "outside-secret").unwrap();
    let paths = [
        ("userMd", env.home.join(".claude/CLAUDE.md")),
        ("projectMd", env.project.join("CLAUDE.md")),
        ("dotMd", env.project.join(".claude/CLAUDE.md")),
        ("localMd", env.project.join("CLAUDE.local.md")),
    ];
    let mut st = env.state();
    for (scope, file) in &paths {
        assert_eq!(st["scopes"][scope]["path"], file.to_string_lossy().as_ref());
        let content = format!("\u{feff}# 代码规范 🎉\r\n\r\n@other.md\r\n{scope}");
        st = env.apply_with(&st, scope, json!({"content": content})).unwrap();
        assert_eq!(fs::read_to_string(file).unwrap(), content);
        assert_eq!(st["scopes"][scope]["exists"], true);
        assert_eq!(st["scopes"][scope]["value"], json!({"content": content}));
        assert!(!serde_json::to_string(&st).unwrap().contains("outside-secret"));
    }
    assert_eq!(st["backups"].as_array().unwrap().len(), 4);
    let project_backup = st["backups"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["scope"] == "projectMd")
        .unwrap()
        .clone();
    let wrong_scope = json!({"id": project_backup["id"], "scope": "dotMd"});
    assert_eq!(err_status(env.restore_with(&st, &wrong_scope)), 404);
    st = env.restore_with(&st, &project_backup).unwrap();
    assert!(!paths[1].1.exists());
    let existed = st["backups"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["scope"] == "projectMd" && b["existed"] == true)
        .unwrap()
        .clone();
    st = env.restore_with(&st, &existed).unwrap();
    let expected = format!("\u{feff}# 代码规范 🎉\r\n\r\n@other.md\r\nprojectMd");
    assert_eq!(st["scopes"]["projectMd"]["value"]["content"], expected);
    assert_eq!(fs::read_to_string(&paths[1].1).unwrap(), expected);
    fs::write(&paths[1].1, "updated outside").unwrap();
    assert_eq!(err_status(env.apply_with(&st, "projectMd", json!({"content": "stale"}))), 409);
    assert_eq!(fs::read_to_string(&paths[1].1).unwrap(), "updated outside");
    let fresh = env.state();
    let cleared = env.apply_with(&fresh, "projectMd", json!({"content": ""})).unwrap();
    assert_eq!(cleared["scopes"]["projectMd"]["exists"], true);
    assert_eq!(fs::read_to_string(&paths[1].1).unwrap(), "");
}

#[test]
fn bad_markdown_payloads_fail_without_writes_and_warnings_do_not_block() {
    let env = Env::new();
    let st = env.state();
    for value in [json!({}), json!({"content": 3}), json!({"content": "ok", "path": "arbitrary.md"}), json!({"content": "a\0b"})] {
        let err = env.apply_with(&st, "projectMd", value).unwrap_err();
        assert_eq!(err.status, 422);
        let issues = err.issues.unwrap();
        assert!(issues.iter().any(|i| i.path == "content" && i.level == "error"));
    }
    assert!(!env.project.join("CLAUDE.md").exists());
    assert_eq!(env.state()["backups"], json!([]));
    let value = json!({"content": "line\n".repeat(220)});
    let applied = env.apply_with(&st, "localMd", value).unwrap();
    assert_eq!(applied["scopes"]["localMd"]["exists"], true);
}

#[test]
fn mcp_and_keybinding_validators_gate_apply() {
    let env = Env::new();
    let st = env.state();
    assert_eq!(err_status(env.apply_with(&st, "keybindings", json!({"bindings": 4}))), 422);
    let keys = env.apply_with(&st, "keybindings", json!({"bindings": []})).unwrap();
    assert_eq!(keys["scopes"]["keybindings"]["value"], json!({"bindings": []}));
    assert_eq!(err_status(env.apply_with(&keys, "mcp", json!({"mcpServers": {"one": {"url": "https://example.org"}}}))), 422);
    let servers = json!({
        "mcpServers": {
            "local": {"command": "node", "env": {"HOME": "${HOME}"}},
            "a": {"type": "http", "url": "${URL:-https://example.org}/mcp", "oauth": {"callbackPort": 8210, "scopes": "read"}},
            "b": {"type": "streamable-http", "url": "https://example.org"},
            "c": {"type": "sse", "url": "https://example.org/sse", "timeout": 1000},
            "d": {"type": "ws", "url": "wss://example.org", "alwaysLoad": false}
        }
    });
    let applied = env.apply_with(&keys, "mcp", servers.clone()).unwrap();
    let p = PathBuf::from(applied["scopes"]["mcp"]["path"].as_str().unwrap());
    assert_eq!(read_json(&p), servers);
}

#[test]
fn target_digest_matches_node_compatibility_vectors() {
    let cases = [
        ("/tmp/root/home/.claude/settings.json", "user", "", "a3351d386878aee8bcc0624b33707941198689c53dd4ed8d051292240c1d7761"),
        ("/home/u/.claude.json", "localMcp", "/home/u/proj", "6df8bdea99b2ca26d92c8d642504642b64b8077ea23ab1f0444c2ecdd12c6ea0"),
        ("/home/u/中文/settings.json", "user", "", "6a59eb5729e954d67170a3247889772f1747dde69f463caba5e50a32a8f5f6a8"),
    ];
    for (path, scope, project, expected) in cases {
        assert_eq!(target_id(Path::new(path), scope, project), expected, "{path}");
    }
}

#[test]
fn legacy_json_profiles_and_backups_are_migrated_into_sqlite() {
    let env = Env::new();
    let private = env.home.join(".ccct");
    let pdir = private.join("profiles");
    let bdir = private.join("backups");
    fs::create_dir_all(&pdir).unwrap();
    fs::create_dir_all(&bdir).unwrap();
    let pid = Uuid::new_v4().to_string();
    let legacy_profile = json!({
        "id": pid, "name": "旧方案", "scope": "user",
        "value": {"model": "haiku"}, "updatedAt": "2026-01-02T03:04:05.000Z"
    });
    fs::write(pdir.join(format!("{pid}.json")), serde_json::to_string(&legacy_profile).unwrap()).unwrap();
    let corrupt_id = Uuid::new_v4().to_string();
    fs::write(pdir.join(format!("{corrupt_id}.json")), "{\"broken\":").unwrap();

    // Legacy backup created by the Node version for the user scope.
    let user_path = PathBuf::from(env.state()["scopes"]["user"]["path"].as_str().unwrap());
    let digest = target_id(&user_path, "user", &env.project.to_string_lossy());
    let raw_before = "{\"model\":\"opus\"}\n";
    let mut saved = serde_json::Map::new();
    saved.insert("raw".into(), Value::String(raw_before.into()));
    saved.insert("existed".into(), Value::Bool(true));
    let saved_val = Value::Object(saved);
    let checksum = hash_hex(&format!("{digest}{}", compact_json(&saved_val)));
    let mut full = saved_val.as_object().unwrap().clone();
    full.insert("checksum".into(), Value::String(checksum.clone()));
    let backup_id = Uuid::new_v4().to_string();
    let backup_name = format!("{digest}.1760000000000.1.{backup_id}.json");
    fs::write(bdir.join(&backup_name), compact_json(&Value::Object(full.clone()))).unwrap();
    // Corrupt backup with wrong checksum should be skipped.
    let mut bad_full = full.clone();
    bad_full.insert("checksum".into(), Value::String("0".repeat(64)));
    let bad_id = Uuid::new_v4().to_string();
    fs::write(
        bdir.join(format!("{digest}.1760000000001.1.{bad_id}.json")),
        compact_json(&Value::Object(bad_full)),
    )
    .unwrap();

    // Re-open a fresh connection: migrate meta isn't set yet because this Env::new already
    // initialized; wipe meta flag to simulate upgrading an old install.
    env.conn.execute("DELETE FROM meta WHERE key = 'legacy_migrated'", []).unwrap();
    env.conn.execute("DELETE FROM profiles", []).unwrap();
    env.conn.execute("DELETE FROM backups", []).unwrap();
    env.store().initialize().unwrap();

    let st = env.state();
    assert_eq!(st["profiles"].as_array().unwrap().len(), 1);
    assert_eq!(st["profiles"][0]["id"], pid);
    assert_eq!(st["profiles"][0]["name"], "旧方案");
    assert_eq!(st["warnings"].as_array().unwrap().len(), 1);
    assert!(st["warnings"][0].as_str().unwrap().contains(&corrupt_id));
    assert!(pdir.join(format!("{pid}.json")).exists());
    assert_eq!(st["backups"].as_array().unwrap().len(), 1);
    assert_eq!(st["backups"][0]["id"], backup_id);
    assert_eq!(st["backups"][0]["scope"], "user");
    assert_eq!(st["backups"][0]["existed"], true);

    // Restoring the migrated backup verifies checksum and writes exact legacy bytes.
    let applied = env.apply("user", json!({"model": "sonnet"})).unwrap();
    let legacy = applied["backups"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["id"] == backup_id)
        .unwrap()
        .clone();
    let restored = env.restore_with(&applied, &legacy).unwrap();
    assert_eq!(fs::read_to_string(&user_path).unwrap(), raw_before);
    assert_eq!(restored["scopes"]["user"]["value"], json!({"model": "opus"}));

    // Re-running initialization is idempotent.
    env.store().initialize().unwrap();
    assert_eq!(env.state()["profiles"].as_array().unwrap().len(), 1);
}

#[test]
fn app_state_persists_last_project_and_switches_projects() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let proj1 = dir.path().join("one");
    let proj2 = dir.path().join("two");
    for p in [&home, &proj1, &proj2] {
        fs::create_dir_all(p).unwrap();
    }
    let catalog = Catalog::load();
    let state = AppState::initialize(
        BaseOptions { home: Some(home.clone()) },
        Some(proj1.clone()),
        catalog,
    )
    .unwrap();
    let st = serde_json::to_value(state.with_store(|s| s.state()).unwrap()).unwrap();
    assert_eq!(st["project"], proj1.to_string_lossy().as_ref());
    let device = fs::read_to_string(home.join(".ccct/device-settings.json")).unwrap();
    assert!(device.contains("lastProject"));
    assert!(device.contains("one"));

    let switched = state.switch_project(&proj2).unwrap();
    assert_eq!(switched, proj2.to_string_lossy());
    let st2 = serde_json::to_value(state.with_store(|s| s.state()).unwrap()).unwrap();
    assert_eq!(st2["project"], proj2.to_string_lossy().as_ref());
    let device2 = fs::read_to_string(home.join(".ccct/device-settings.json")).unwrap();
    assert!(device2.contains("two"));
    let err = state.with_store(|s| s.apply("user", "bad-revision", &json!({}))).unwrap_err();
    assert_eq!(err.status, 409);
}

#[test]
fn cli_arguments_parse_flags_and_equals_forms() {
    let argv: Vec<String> = ["--home", "/tmp/h", "--project=/tmp/p", "--devtools", "--unknown-flag"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let parsed = ccct_lib::parse_cli_args(&argv).unwrap();
    assert_eq!(parsed.home, Some(PathBuf::from("/tmp/h")));
    assert_eq!(parsed.project, Some(PathBuf::from("/tmp/p")));
    assert!(parsed.devtools);
    assert!(ccct_lib::parse_cli_args(&["--home".to_string()]).is_err());
}

fn as_value<T: serde::Serialize>(value: T) -> Value {
    serde_json::to_value(value).unwrap()
}

#[test]
fn extension_files_list_read_write_conflict_backup_and_restore() {
    let env = Env::new();
    let store = env.store();
    assert!(extensions::list(&store, "user", "skills").unwrap().paths.is_empty());
    assert_eq!(err_status(extensions::read(&store, "user", "../CLAUDE.md").map(as_value)), 403);
    assert_eq!(err_status(extensions::read(&store, "project", ".claude/../x.md").map(as_value)), 403);
    assert_eq!(err_status(extensions::read(&store, "user", "CLAUDE.md").map(as_value)), 403);
    assert_eq!(err_status(extensions::write(&store, "user", "CLAUDE.md", "x", "hi").map(as_value)), 403);

    let path = "skills/summarize-changes/SKILL.md";
    let missing = extensions::read(&store, "user", path).unwrap();
    assert!(!missing.exists);
    let content = "---\ndescription: 整理改动\n---\n\n读取变更。\n";
    let st = as_value(extensions::write(&store, "user", path, &missing.revision, content).unwrap());
    let file = env.home.join(".claude/skills/summarize-changes/SKILL.md");
    assert_eq!(fs::read_to_string(&file).unwrap(), content);
    let list = extensions::list(&store, "user", "skills").unwrap();
    assert_eq!(list.paths, vec![path.to_string()]);
    let again = extensions::read(&store, "user", path).unwrap();
    assert_eq!(again.content, content);
    assert!(again.exists);
    assert_eq!(st["backups"].as_array().unwrap().len(), 1);
    assert_eq!(st["backups"][0]["scope"], "ext:user:skills");
    assert_eq!(st["backups"][0]["path"], path);
    assert_eq!(st["backups"][0]["existed"], false);
    assert_eq!(err_status(extensions::write(&store, "user", path, &missing.revision, content).map(as_value)), 409);

    let invalid = err_status(
        extensions::write(
            &store,
            "user",
            "agents/bad.md",
            &extensions::read(&store, "user", "agents/bad.md").unwrap().revision,
            "# no header",
        )
        .map(as_value),
    );
    assert_eq!(invalid, 422);
    let reserved = err_status(
        extensions::write(
            &store,
            "user",
            "skills/synced/SKILL.md",
            &extensions::read(&store, "user", "skills/synced/SKILL.md").unwrap().revision,
            content,
        )
        .map(as_value),
    );
    assert_eq!(reserved, 400);

    let update = "---\ndescription: 更新后\n---\n\n新内容。\n";
    let st = as_value(extensions::write(&store, "user", path, &again.revision, update).unwrap());
    assert_eq!(fs::read_to_string(&file).unwrap(), update);
    let previous = st["backups"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["scope"] == "ext:user:skills" && b["existed"] == true)
        .unwrap()
        .clone();
    let current = extensions::read(&store, "user", path).unwrap();
    as_value(extensions::restore(&store, "user", path, &current.revision, previous["id"].as_str().unwrap()).unwrap());
    assert_eq!(fs::read_to_string(&file).unwrap(), content);

    let absent = as_value(env.state())["backups"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["scope"] == "ext:user:skills" && b["existed"] == false)
        .unwrap()
        .clone();
    let current = extensions::read(&store, "user", path).unwrap();
    as_value(extensions::restore(&store, "user", path, &current.revision, absent["id"].as_str().unwrap()).unwrap());
    assert!(!file.exists());

    // Project fixed files and collections.
    let fixed = extensions::list(&store, "project", "projectExtra").unwrap();
    assert_eq!(fixed.paths, vec!["AGENTS.md", ".claude/AGENTS.md", ".worktreeinclude"]);
    let include = extensions::read(&store, "project", ".worktreeinclude").unwrap();
    assert!(!include.exists);
    extensions::write(&store, "project", ".worktreeinclude", &include.revision, "fixtures/local/*.json\n").unwrap();
    assert_eq!(
        fs::read_to_string(env.project.join(".worktreeinclude")).unwrap(),
        "fixtures/local/*.json\n"
    );
    assert_eq!(err_status(extensions::list(&store, "project", "themes").map(as_value)), 400);
    assert_eq!(err_status(extensions::list(&store, "user", "projectExtra").map(as_value)), 400);

    let nested = ".claude/commands/team/review.md";
    let missing = extensions::read(&store, "project", nested).unwrap();
    extensions::write(&store, "project", nested, &missing.revision, "---\ndescription: x\n---\n做审查").unwrap();
    let commands = extensions::list(&store, "project", "commands").unwrap();
    assert_eq!(commands.paths, vec![nested.to_string()]);
    let too_deep = ".claude/commands/a/b/c/d/e/f/g.md";
    assert_eq!(err_status(extensions::read(&store, "project", too_deep).map(as_value)), 403);

    // Extension backups stay scoped to their project; user backups are shared.
    let other_project = env.root.join("other-extensions");
    fs::create_dir_all(&other_project).unwrap();
    let other_loc = Locations::new(&other_project, Some(&env.home));
    let other_conn = database::open(&other_loc.private_dir).unwrap();
    let other_store = Store::new(&other_conn, &other_loc, &env.catalog);
    assert!(extensions::list(&other_store, "project", "commands").unwrap().paths.is_empty());
    let other_state = env.state_for(&other_project);
    let other_backups = other_state["backups"].as_array().unwrap();
    assert!(!other_backups.iter().any(|b| b["scope"].as_str().unwrap().starts_with("ext:project")));
    assert!(other_backups.iter().any(|b| b["scope"] == "ext:user:skills"));
}

#[cfg(unix)]
#[test]
fn extension_files_never_follow_symlinks_or_hard_links() {
    use std::os::unix::fs::symlink;
    let env = Env::new();
    let store = env.store();
    let outside = env.root.join("outside-extensions");
    fs::create_dir_all(&outside).unwrap();
    fs::create_dir_all(env.home.join(".claude")).unwrap();
    symlink(&outside, env.home.join(".claude/skills")).unwrap();
    assert_eq!(err_status(extensions::list(&store, "user", "skills").map(as_value)), 403);
    assert_eq!(
        err_status(extensions::read(&store, "user", "skills/demo/SKILL.md").map(as_value)),
        403
    );
    let revision = revisions_for_missing(&env, "user", "skills/demo/SKILL.md");
    assert_eq!(
        err_status(
            extensions::write(&store, "user", "skills/demo/SKILL.md", &revision, "---\ndescription: x\n---\n")
                .map(as_value)
        ),
        403
    );
    assert!(fs::read_dir(&outside).unwrap().next().is_none());

    fs::remove_file(env.home.join(".claude/skills")).unwrap();
    fs::create_dir_all(env.home.join(".claude/skills/demo")).unwrap();
    let outside_file = outside.join("SKILL.md");
    fs::write(&outside_file, "---\ndescription: x\n---\n").unwrap();
    fs::hard_link(&outside_file, env.home.join(".claude/skills/demo/SKILL.md")).unwrap();
    assert_eq!(
        err_status(extensions::read(&store, "user", "skills/demo/SKILL.md").map(as_value)),
        403
    );
    assert!(extensions::list(&store, "user", "skills").unwrap().paths.is_empty());
}

fn revisions_for_missing(env: &Env, base: &str, path: &str) -> String {
    let kind = extensions::classify(base, path).unwrap();
    let root = if base == "user" { &env.loc.user_dir } else { &env.loc.project };
    let full = root.join(path);
    ccct_lib::locations::revision(&full, &format!("ext:{base}:{kind}"), &env.loc.project_str(), None)
}

#[test]
fn replace_text_never_overwrites_when_creating_without_expectation() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.json");
    fs::write(&path, "{\"model\":\"sonnet\"}").unwrap();
    let err = ccct_lib::fsutil::replace_text(&path, Some("{\"model\":\"opus\"}"), None).unwrap_err();
    assert_eq!(err.status, 409);
    assert_eq!(fs::read_to_string(&path).unwrap(), "{\"model\":\"sonnet\"}");
    let fresh = dir.path().join("fresh.json");
    ccct_lib::fsutil::replace_text(&fresh, Some("{\"model\":\"haiku\"}"), None).unwrap();
    assert_eq!(fs::read_to_string(&fresh).unwrap(), "{\"model\":\"haiku\"}");
    let err = ccct_lib::fsutil::replace_text(&fresh, Some("{\"model\":\"opus\"}"), None).unwrap_err();
    assert_eq!(err.status, 409);
    assert_eq!(fs::read_to_string(&fresh).unwrap(), "{\"model\":\"haiku\"}");
    let names: Vec<String> = fs::read_dir(dir.path())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
        .collect();
    assert_eq!(names.len(), 2);
}

#[cfg(unix)]
#[test]
fn fsutil_reads_reject_links_and_invalid_text() {
    use std::os::unix::fs::symlink;
    let dir = tempfile::tempdir().unwrap();
    let outside = dir.path().join("outside.txt");
    fs::write(&outside, "outside").unwrap();
    let link = dir.path().join("link.txt");
    symlink(&outside, &link).unwrap();
    assert_eq!(ccct_lib::fsutil::read_text(&link, 1024).unwrap_err().status, 403);
    let hard = dir.path().join("hard.txt");
    fs::hard_link(&outside, &hard).unwrap();
    assert_eq!(ccct_lib::fsutil::read_text(&hard, 1024).unwrap_err().status, 403);
    let text = dir.path().join("text.txt");
    fs::write(&text, b"\xff\xfe").unwrap();
    assert_eq!(ccct_lib::fsutil::read_text(&text, 1024).unwrap_err().status, 400);
    let big = dir.path().join("big.txt");
    fs::write(&big, vec![b'a'; 2048]).unwrap();
    assert_eq!(ccct_lib::fsutil::read_text(&big, 1024).unwrap_err().status, 413);
    assert_eq!(ccct_lib::fsutil::read_text(&dir.path().join("missing.txt"), 1024).unwrap(), None);
}

#[test]
fn project_overlapping_user_directory_blocks_project_scopes() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    fs::create_dir_all(&home).unwrap();
    let catalog = Catalog::load();
    let loc = Locations::new(&home, Some(&home));
    assert!(loc.project_conflicts_with_user());
    let conn = database::open(&loc.private_dir).unwrap();
    let store = Store::new(&conn, &loc, &catalog);
    store.initialize().unwrap();
    let st = serde_json::to_value(store.state().unwrap()).unwrap();
    for scope in ["project", "local", "mcp", "localMcp", "projectMd", "dotMd", "localMd"] {
        assert_eq!(st["scopes"][scope]["readonly"], true, "{scope}");
        assert!(
            st["scopes"][scope]["error"].as_str().unwrap().contains("重合"),
            "{scope}"
        );
    }
    for scope in ["user", "global", "keybindings", "userMd"] {
        assert!(st["scopes"][scope].get("error").is_none(), "{scope}");
    }
    let rev = st["scopes"]["project"]["revision"].as_str().unwrap();
    let err = store.apply("project", rev, &json!({"model": "opus"})).unwrap_err();
    assert_eq!(err.status, 403);
    assert!(!home.join(".claude/settings.json").exists());

    let project = dir.path().join("work");
    fs::create_dir_all(&project).unwrap();
    let state = AppState::initialize(
        BaseOptions { home: Some(home.clone()) },
        Some(project.clone()),
        catalog,
    )
    .unwrap();
    let err = state.switch_project(&home).unwrap_err();
    assert_eq!(err.status, 400);
    assert!(err.message.contains("独立项目目录"));
    assert_eq!(state.switch_project(&project).unwrap(), project.to_string_lossy());
}

#[test]
fn state_exposes_detected_config_environment() {
    let env = Env::new();
    let st = env.state();
    let e = &st["environment"];
    assert_eq!(e["configSource"], "home");
    assert_eq!(
        e["configDir"]["path"].as_str().unwrap(),
        env.home.join(".claude").to_str().unwrap()
    );
    assert_eq!(e["configDir"]["exists"], false);
    assert_eq!(e["project"]["path"].as_str().unwrap(), env.project.to_str().unwrap());
    assert_eq!(e["project"]["exists"], true);
    assert_eq!(e["projectConflict"], false);
    assert_eq!(
        e["policyDir"]["path"].as_str().unwrap(),
        env.home.join("ClaudeCode").to_str().unwrap()
    );
    assert_eq!(
        e["dataDir"]["path"].as_str().unwrap(),
        env.home.join(".ccct").to_str().unwrap()
    );
    assert_eq!(e["dataDir"]["exists"], true);
    fs::create_dir_all(env.home.join(".claude")).unwrap();
    assert_eq!(env.state()["environment"]["configDir"]["exists"], true);
    let conflicting = env.state_for(&env.home);
    assert_eq!(conflicting["environment"]["projectConflict"], true);
}
