mod common;

use ccct_lib::models::{CreateProfileInput, Profile, UpdateProfileInput};
use ccct_lib::services::transfer_service::{
    detect_import, export_bundle, export_from_workspace, export_profile, import_into_workspace, merge_keybindings,
    merge_settings, serialize_export,
};
use ccct_lib::services::{profile_service, workspace};
use common::{read_json, Ctx};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;

fn mk_profile(name: &str, description: &str, tags: &[&str], settings: Value) -> Profile {
    Profile {
        id: "p_test".into(),
        name: name.into(),
        description: description.into(),
        tags: tags.iter().map(|s| s.to_string()).collect(),
        settings,
        created_at: "2026-01-01T00:00:00.000Z".into(),
        updated_at: "2026-01-01T00:00:00.000Z".into(),
        applied: BTreeMap::new(),
        template_id: None,
        dirty: true,
    }
}

fn create(ctx: &Ctx, name: &str, settings: Value) -> Profile {
    profile_service::create_profile(
        &ctx.conn,
        &ctx.catalog,
        CreateProfileInput { name: Some(json!(name)), description: None, tags: None, settings: Some(settings), template_id: None },
    )
    .unwrap()
}

#[test]
fn detect_import_recognizes_all_shapes() {
    let c = &Ctx::new().catalog;
    let bundle = export_bundle(&[mk_profile("A", "", &[], json!({"model": "sonnet"}))]);
    assert_eq!(detect_import(&serialize_export(&bundle), c, None).unwrap().kind, "bundle");
    let single = export_profile(&mk_profile("A", "d", &["t"], json!({"model": "sonnet"})));
    let det_profile = detect_import(&serialize_export(&single), c, None).unwrap();
    assert_eq!(det_profile.kind, "profile");
    assert_eq!(det_profile.data["profile"]["name"], "A");
    assert_eq!(detect_import(r#"{"mcpServers":{"a":{"command":"npx"}}}"#, c, None).unwrap().kind, "mcp");
    assert_eq!(detect_import(r#"{"$schema":"x","bindings":[{"context":"Chat","bindings":{}}]}"#, c, None).unwrap().kind, "keybindings");
    assert_eq!(detect_import(r#"{"model":"opus","permissions":{"allow":["Bash"]}}"#, c, None).unwrap().kind, "settings");
    assert_eq!(detect_import(r#"{"autoConnectIde":true,"copyOnSelect":false}"#, c, None).unwrap().kind, "global");
    assert_eq!(detect_import(r#"{"autoConnectIde":true}"#, c, Some("settings")).unwrap().kind, "settings");
}

#[test]
fn detect_import_rejects_invalid_inputs() {
    let c = &Ctx::new().catalog;
    let code = |text: &str| {
        let e = detect_import(text, c, None).unwrap_err();
        (e.code, e.status)
    };
    assert_eq!(code(""), ("EMPTY_IMPORT".into(), 400));
    assert_eq!(code("{bad"), ("INVALID_JSON".into(), 400));
    assert_eq!(code("[1,2,3]"), ("UNSUPPORTED_IMPORT".into(), 400));
    assert_eq!(code("\"hello\""), ("UNSUPPORTED_IMPORT".into(), 400));
    assert_eq!(code(r#"{"kind":"ccct-bundle","profiles":"no"}"#), ("INVALID_IMPORT".into(), 400));
    assert_eq!(code(r#"{"kind":"ccct-profile","profile":null}"#), ("INVALID_IMPORT".into(), 400));
    let e = detect_import(r#"{"model":"sonnet"}"#, c, Some("bogus")).unwrap_err();
    assert_eq!((e.code.as_str(), e.status), ("INVALID_KIND", 400));
}

#[test]
fn merge_settings_deep_merges_and_unions_arrays() {
    let base = json!({
        "model": "haiku",
        "permissions": {"allow": ["Bash(ls)"], "defaultMode": "plan"},
        "env": {"A": "1", "B": "user"},
        "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "echo 1"}]}]}
    });
    let incoming = json!({
        "model": "sonnet",
        "permissions": {"allow": ["Bash(ls)", "Bash(npm *)"], "deny": ["Read(./.env)"]},
        "env": {"B": "incoming", "C": "3"},
        "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "echo 1"}]}, {"hooks": [{"type": "command", "command": "echo 2"}]}]},
        "newKey": true
    });
    let merged = merge_settings(&base, &incoming);
    assert_eq!(merged["model"], "sonnet");
    assert_eq!(merged["permissions"]["allow"], json!(["Bash(ls)", "Bash(npm *)"]));
    assert_eq!(merged["permissions"]["deny"], json!(["Read(./.env)"]));
    assert_eq!(merged["permissions"]["defaultMode"], "plan");
    assert_eq!(merged["env"], json!({"A": "1", "B": "incoming", "C": "3"}));
    assert_eq!(merged["hooks"]["Stop"].as_array().unwrap().len(), 2);
    assert_eq!(merged["newKey"], true);
    assert_eq!(base["permissions"]["allow"], json!(["Bash(ls)"]));
    assert_eq!(base["env"]["B"], "user");
}

#[test]
fn merge_keybindings_merges_blocks_per_context() {
    let base = json!({"bindings": [
        {"context": "Chat", "bindings": {"ctrl+e": "chat:externalEditor", "ctrl+s": null}},
        {"context": "Global", "bindings": {"ctrl+t": "app:toggleTodos"}}
    ]});
    let incoming = json!({"bindings": [
        {"context": "Chat", "bindings": {"ctrl+s": "chat:stash", "ctrl+k": "chat:clearInput"}},
        {"context": "Task", "bindings": {"ctrl+b": "task:background"}}
    ]});
    let merged = merge_keybindings(&base, &incoming);
    let blocks = merged["bindings"].as_array().unwrap();
    let chat = blocks.iter().find(|b| b["context"] == "Chat").unwrap();
    assert_eq!(chat["bindings"], json!({"ctrl+e": "chat:externalEditor", "ctrl+s": "chat:stash", "ctrl+k": "chat:clearInput"}));
    assert!(blocks.iter().any(|b| b["context"] == "Global"));
    assert!(blocks.iter().any(|b| b["context"] == "Task"));
    assert!(base["bindings"][0]["bindings"]["ctrl+s"].is_null());
}

#[test]
fn export_and_bundle_round_trip() {
    let ctx = Ctx::new();
    let a = create(&ctx, "方案 A", json!({"model": "sonnet", "permissions": {"allow": ["Bash(ls)"]}}));
    let updated = profile_service::update_profile(
        &ctx.conn,
        &a.id,
        UpdateProfileInput { description: Some(json!("desc")), tags: Some(json!(["x"])), ..Default::default() },
    )
    .unwrap();
    let b = create(&ctx, "方案 B", json!({"model": "opus"}));
    let single = export_profile(&updated);
    assert_eq!(single["kind"], "ccct-profile");
    assert_eq!(single["version"], 1);
    assert_eq!(single["profile"]["name"], "方案 A");
    assert_eq!(single["profile"]["settings"], updated.settings);
    assert!(single["profile"].get("id").is_none());

    let profiles = profile_service::list_profiles(&ctx.conn).unwrap();
    let bundle = export_bundle(&profiles);
    assert_eq!(bundle["kind"], "ccct-bundle");
    assert_eq!(bundle["profiles"].as_array().unwrap().len(), profiles.len());
    assert!(bundle["profiles"].as_array().unwrap().iter().any(|p| p["name"] == "方案 B"));
    let _ = b;

    let ctx2 = Ctx::new();
    let before = profile_service::list_profiles(&ctx2.conn).unwrap().len();
    let res = import_into_workspace(
        &ctx2.conn,
        &ctx2.paths,
        &ctx2.catalog,
        &serialize_export(&bundle),
        None,
        Some("new"),
        None,
        None,
        None,
    )
    .unwrap();
    assert_eq!(res["kind"], "bundle");
    assert_eq!(res["profiles"].as_array().unwrap().len(), bundle["profiles"].as_array().unwrap().len());
    let after = profile_service::list_profiles(&ctx2.conn).unwrap();
    assert_eq!(after.len(), before + bundle["profiles"].as_array().unwrap().len());
    let imported_a = after.iter().find(|p| p.name == "方案 A" && p.description == "desc").expect("imported A");
    assert_eq!(imported_a.settings, updated.settings);
    assert_eq!(imported_a.tags, vec!["x"]);
}

#[test]
fn import_settings_new_merge_replace_and_profile_metadata() {
    let ctx = Ctx::new();
    let active = workspace::bootstrap(&ctx.conn, &ctx.paths, &ctx.catalog).unwrap().active_profile_id.unwrap();
    profile_service::update_profile(
        &ctx.conn,
        &active,
        UpdateProfileInput {
            name: Some(json!("当前方案")),
            settings: Some(json!({"model": "haiku", "permissions": {"allow": ["Bash(ls)"]}, "env": {"A": "1"}})),
            ..Default::default()
        },
    )
    .unwrap();

    let run = |text: &str, mode: Option<&str>, profile_id: Option<&str>, name: Option<&str>| {
        import_into_workspace(&ctx.conn, &ctx.paths, &ctx.catalog, text, None, mode, profile_id, name, None)
    };
    let created = run(r#"{"model":"opus","permissions":{"allow":["Bash(npm *)"]}}"#, Some("new"), None, Some("导入方案")).unwrap();
    assert_eq!(created["kind"], "settings");
    assert_eq!(created["profile"]["name"], "导入方案");
    assert_eq!(created["profile"]["settings"]["model"], "opus");

    let merged = run(r#"{"permissions":{"allow":["Bash(npm *)","Bash(ls)"]},"env":{"B":"2"}}"#, Some("merge"), Some(&active), None).unwrap();
    assert_eq!(merged["profile"]["id"], active.as_str());
    assert_eq!(merged["profile"]["settings"]["permissions"]["allow"], json!(["Bash(ls)", "Bash(npm *)"]));
    assert_eq!(merged["profile"]["settings"]["env"], json!({"A": "1", "B": "2"}));
    assert_eq!(merged["profile"]["settings"]["model"], "haiku");

    let replaced = run(r#"{"model":"sonnet"}"#, Some("replace"), Some(&active), None).unwrap();
    assert_eq!(replaced["profile"]["settings"], json!({"model": "sonnet"}));
    assert_eq!(replaced["profile"]["name"], "当前方案");

    let single_text = serialize_export(&export_profile(&mk_profile("外部方案", "from file", &["imp"], json!({"model": "fable"}))));
    let from_profile = run(&single_text, Some("new"), None, None).unwrap();
    assert_eq!(from_profile["kind"], "profile");
    assert_eq!(from_profile["profile"]["name"], "外部方案");
    assert_eq!(from_profile["profile"]["description"], "from file");
    assert_eq!(from_profile["profile"]["settings"]["model"], "fable");
    let renamed = run(&single_text, Some("new"), None, Some("改名")).unwrap();
    assert_eq!(renamed["profile"]["name"], "改名");

    let missing = run(r#"{"model":"x"}"#, Some("merge"), Some("missing"), None).unwrap_err();
    assert_eq!(missing.status, 404);
    let bogus = run(r#"{"model":"x"}"#, Some("bogus"), None, None).unwrap_err();
    assert_eq!((bogus.code.as_str(), bogus.status), ("INVALID_MODE", 400));
}

#[test]
fn invalid_settings_can_be_imported_and_validation_reported() {
    let ctx = Ctx::new();
    let res = import_into_workspace(&ctx.conn, &ctx.paths, &ctx.catalog, r#"{"effortLevel":"turbo"}"#, None, Some("new"), None, Some("待修复"), None).unwrap();
    assert_eq!(res["profile"]["settings"]["effortLevel"], "turbo");
    assert_eq!(res["validation"]["ok"], false);
    assert!(res["validation"]["errors"].as_array().unwrap().iter().any(|e| e["code"] == "INVALID_ENUM"));
}

#[test]
fn importing_mcp_supports_merge_replace_and_backups() {
    let ctx = Ctx::new();
    let mcp_text = r#"{"mcpServers":{"local":{"command":"npx","args":["-y","srv"]}}}"#;
    let res = import_into_workspace(&ctx.conn, &ctx.paths, &ctx.catalog, mcp_text, None, Some("replace"), None, None, Some("project")).unwrap();
    assert_eq!(res["kind"], "mcp");
    assert_eq!(res["result"]["ok"], true);
    let file = ctx.project.join(".mcp.json");
    assert_eq!(read_json(&file)["mcpServers"]["local"]["command"], "npx");
    assert_eq!(workspace::history_list(&ctx.conn).unwrap()[0]["action"], "mcp");

    let before_len = workspace::history_list(&ctx.conn).unwrap().len();
    import_into_workspace(
        &ctx.conn,
        &ctx.paths,
        &ctx.catalog,
        r#"{"mcpServers":{"remote":{"type":"http","url":"https://mcp.example.com/mcp"}}}"#,
        None,
        Some("merge"),
        None,
        None,
        Some("project"),
    )
    .unwrap();
    let on_disk = read_json(&file);
    let mut keys: Vec<String> = on_disk["mcpServers"].as_object().unwrap().keys().cloned().collect();
    keys.sort();
    assert_eq!(keys, vec!["local", "remote"]);
    assert_eq!(workspace::history_list(&ctx.conn).unwrap().len(), before_len + 1);

    let err = import_into_workspace(
        &ctx.conn,
        &ctx.paths,
        &ctx.catalog,
        r#"{"mcpServers":{"bad":{"type":"http"}}}"#,
        None,
        None,
        None,
        None,
        Some("project"),
    )
    .unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("VALIDATION_FAILED", 422));
    let on_disk = read_json(&file);
    let mut keys: Vec<String> = on_disk["mcpServers"].as_object().unwrap().keys().cloned().collect();
    keys.sort();
    assert_eq!(keys, vec!["local", "remote"]);
}

#[test]
fn importing_keybindings_supports_merge_replace_and_rollback() {
    let ctx = Ctx::new();
    let kb_file = ctx.home.join(".claude/keybindings.json");
    let r1 = import_into_workspace(
        &ctx.conn,
        &ctx.paths,
        &ctx.catalog,
        r#"{"bindings":[{"context":"Chat","bindings":{"ctrl+e":"chat:externalEditor"}}]}"#,
        None,
        Some("replace"),
        None,
        None,
        None,
    )
    .unwrap();
    assert_eq!(r1["kind"], "keybindings");
    let r2 = import_into_workspace(
        &ctx.conn,
        &ctx.paths,
        &ctx.catalog,
        r#"{"bindings":[{"context":"Chat","bindings":{"ctrl+k":"chat:clearInput"}}]}"#,
        None,
        Some("merge"),
        None,
        None,
        None,
    )
    .unwrap();
    assert_eq!(r2["kind"], "keybindings");
    let disk = read_json(&kb_file);
    let chat = disk["bindings"].as_array().unwrap().iter().find(|b| b["context"] == "Chat").unwrap();
    assert_eq!(chat["bindings"], json!({"ctrl+e": "chat:externalEditor", "ctrl+k": "chat:clearInput"}));

    let err = import_into_workspace(
        &ctx.conn,
        &ctx.paths,
        &ctx.catalog,
        r#"{"bindings":[{"context":"Nope","bindings":{}}]}"#,
        None,
        Some("replace"),
        None,
        None,
        None,
    )
    .unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("VALIDATION_FAILED", 422));
    workspace::rollback(&ctx.conn, r2["result"]["historyId"].as_str()).unwrap();
    let reverted = read_json(&kb_file);
    let chat = reverted["bindings"].as_array().unwrap().iter().find(|b| b["context"] == "Chat").unwrap();
    assert_eq!(chat["bindings"], json!({"ctrl+e": "chat:externalEditor"}));
}

#[test]
fn export_from_workspace_produces_all_export_kinds() {
    let ctx = Ctx::new();
    let p = create(&ctx, "Export Me", json!({"model": "sonnet"}));
    workspace::apply_profile(&ctx.conn, &ctx.paths, &ctx.catalog, Some(&p.id), None, "user", None).unwrap();
    let single = export_from_workspace(&ctx.conn, &ctx.paths, &ctx.catalog, "profile", Some(&p.id), None).unwrap();
    assert!(single.filename.ends_with(".json"));
    assert_eq!(single.data["kind"], "ccct-profile");
    assert_eq!(single.data["profile"]["name"], "Export Me");
    let bundle = export_from_workspace(&ctx.conn, &ctx.paths, &ctx.catalog, "bundle", None, None).unwrap();
    assert_eq!(bundle.data["kind"], "ccct-bundle");
    let eff = export_from_workspace(&ctx.conn, &ctx.paths, &ctx.catalog, "effective", None, None).unwrap();
    assert_eq!(eff.data["kind"], "ccct-effective");
    assert_eq!(eff.data["settings"]["model"], "sonnet");
    let scope = export_from_workspace(&ctx.conn, &ctx.paths, &ctx.catalog, "scope", None, Some("user")).unwrap();
    assert_eq!(scope.data["model"], "sonnet");
    assert_eq!(scope.filename, "settings-user.json");
    let err = export_from_workspace(&ctx.conn, &ctx.paths, &ctx.catalog, "nope", None, None).unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("INVALID_EXPORT", 400));
    let _ = fs::metadata(ctx.home.join(".claude/ccct/ccct.db")).unwrap();
}
