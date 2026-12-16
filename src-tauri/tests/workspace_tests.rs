mod common;

use base64::Engine as _;
use ccct_lib::database::dao::backups as backup_dao;
use ccct_lib::models::{CreateProfileInput, Profile, UpdateProfileInput};
use ccct_lib::services::{profile_service, workspace};
use common::{read_json, write_json, Ctx};
use serde_json::{json, Value};
use std::fs;

fn create(ctx: &Ctx, name: &str, settings: Value) -> Profile {
    profile_service::create_profile(
        &ctx.conn,
        &ctx.catalog,
        CreateProfileInput {
            name: Some(json!(name)),
            description: None,
            tags: None,
            settings: Some(settings),
            template_id: None,
        },
    )
    .unwrap()
}

fn do_preview(ctx: &Ctx, profile_id: &str, scope: &str) -> Value {
    workspace::preview_apply(&ctx.conn, &ctx.paths, &ctx.catalog, Some(profile_id), None, scope).unwrap()
}

fn do_apply(ctx: &Ctx, profile_id: &str, scope: &str) -> Value {
    workspace::apply_profile(&ctx.conn, &ctx.paths, &ctx.catalog, Some(profile_id), None, scope, None).unwrap()
}

#[test]
fn fresh_workspace_seeds_templates_in_sqlite() {
    let ctx = Ctx::new();
    let boot = workspace::bootstrap(&ctx.conn, &ctx.paths, &ctx.catalog).unwrap();
    assert_eq!(boot.profiles.len(), ctx.catalog.template_list.len());
    assert_eq!(boot.active_profile_id, Some(boot.profiles[0].id.clone()));
    assert!(boot.profiles.iter().all(|p| p.dirty));
    assert_eq!(boot.workspace.paths["user"], json!(ctx.home.join(".claude/settings.json").to_string_lossy()));
    assert_eq!(boot.workspace.paths["project"], json!(ctx.project.join(".claude/settings.json").to_string_lossy()));
    assert_eq!(boot.workspace.paths["local"], json!(ctx.project.join(".claude/settings.local.json").to_string_lossy()));
    assert_eq!(boot.workspace.paths["globalConfig"], json!(ctx.home.join(".claude.json").to_string_lossy()));
    assert!(ctx.paths.db_file().exists());
    assert!(!ctx.home.join(".claude/ccct/profiles.json").exists());
    assert!(!boot.scopes["user"].exists);

    let created = create(&ctx, "我的方案", json!({"model": "opus"}));
    let conn2 = ctx.reopen();
    let again = workspace::bootstrap(&conn2, &ctx.paths, &ctx.catalog).unwrap();
    assert_eq!(again.profiles.len(), ctx.catalog.template_list.len() + 1);
    assert!(again.profiles.iter().any(|p| p.id == created.id && p.settings["model"] == "opus"));
}

#[test]
fn seeding_captures_existing_user_settings_as_active_profile() {
    let ctx = Ctx::new_with(|paths| {
        write_json(&paths.files.user, &json!({"model": "opus", "cleanupPeriodDays": 12}));
    });
    let boot = workspace::bootstrap(&ctx.conn, &ctx.paths, &ctx.catalog).unwrap();
    let seeded = boot.profiles.iter().find(|p| p.name.contains("当前")).expect("seeded live profile");
    assert_eq!(seeded.settings["model"], "opus");
    assert_eq!(boot.active_profile_id, Some(seeded.id.clone()));
    let conn2 = ctx.reopen();
    let reopened = workspace::bootstrap(&conn2, &ctx.paths, &ctx.catalog).unwrap();
    assert_eq!(reopened.active_profile_id, Some(seeded.id.clone()));
    assert_eq!(reopened.profiles.len(), ctx.catalog.template_list.len() + 1);
}

#[test]
fn profile_crud_activation_duplication_and_delete_guards() {
    let ctx = Ctx::new();
    let p = profile_service::create_profile(
        &ctx.conn,
        &ctx.catalog,
        CreateProfileInput {
            name: Some(json!("  API 开发 ")),
            description: Some(json!("d")),
            tags: Some(json!(["api", "work"])),
            settings: Some(json!({"model": "sonnet"})),
            template_id: None,
        },
    )
    .unwrap();
    assert_eq!(p.name, "API 开发");
    assert_eq!(p.tags, vec!["api", "work"]);
    assert!(p.dirty);
    let err = profile_service::create_profile(
        &ctx.conn,
        &ctx.catalog,
        CreateProfileInput { name: Some(json!("   ")), description: None, tags: None, settings: None, template_id: None },
    )
    .unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("NAME_REQUIRED", 400));

    let updated = profile_service::update_profile(
        &ctx.conn,
        &p.id,
        UpdateProfileInput {
            description: Some(json!("new")),
            tags: Some(json!(["x"])),
            settings: Some(json!({"model": "haiku"})),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(updated.description, "new");
    assert_eq!(updated.tags, vec!["x"]);
    assert_eq!(updated.settings["model"], "haiku");
    let conn2 = ctx.reopen();
    assert_eq!(profile_service::get_profile(&conn2, &p.id).unwrap().settings["model"], "haiku");

    let dup = profile_service::duplicate_profile(&ctx.conn, &p.id, Some("副本 A".into())).unwrap();
    assert_ne!(dup.id, p.id);
    assert_eq!(dup.name, "副本 A");
    assert_eq!(dup.settings, updated.settings);
    assert_eq!(profile_service::get_profile(&ctx.conn, &p.id).unwrap().settings["model"], "haiku");
    assert!(profile_service::duplicate_profile(&ctx.conn, &p.id, None).unwrap().name.contains("副本"));

    let tpl_profile = profile_service::create_profile(
        &ctx.conn,
        &ctx.catalog,
        CreateProfileInput {
            name: Some(json!("安全模板")),
            description: None,
            tags: None,
            settings: None,
            template_id: Some("security".into()),
        },
    )
    .unwrap();
    let tpl = ctx.catalog.template("security").unwrap();
    assert_eq!(tpl_profile.settings, tpl["settings"]);

    profile_service::activate_profile(&ctx.conn, &p.id).unwrap();
    assert_eq!(profile_service::get_profile(&conn2, &p.id).unwrap().id, p.id);
    assert_eq!(workspace::bootstrap(&ctx.conn, &ctx.paths, &ctx.catalog).unwrap().active_profile_id, Some(p.id.clone()));

    profile_service::delete_profile(&ctx.conn, &p.id).unwrap();
    let err = profile_service::get_profile(&ctx.conn, &p.id).unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("PROFILE_NOT_FOUND", 404));
    assert_ne!(workspace::bootstrap(&ctx.conn, &ctx.paths, &ctx.catalog).unwrap().active_profile_id, Some(p.id.clone()));

    let mut profiles = profile_service::list_profiles(&ctx.conn).unwrap();
    while profiles.len() > 1 {
        let last = profiles.last().unwrap().id.clone();
        profile_service::delete_profile(&ctx.conn, &last).unwrap();
        profiles = profile_service::list_profiles(&ctx.conn).unwrap();
    }
    let err = profile_service::delete_profile(&ctx.conn, &profiles[0].id).unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("LAST_PROFILE", 400));
}

#[test]
fn preview_shows_target_diff_and_validation_without_touching_disk() {
    let ctx = Ctx::new();
    let target = ctx.home.join(".claude/settings.json");
    write_json(&target, &json!({"model": "haiku", "removedKey": true}));
    let p = create(&ctx, "P", json!({"model": "sonnet", "permissions": {"allow": ["Bash(git status)"]}}));
    let preview = do_preview(&ctx, &p.id, "user");
    assert_eq!(preview["target"], ctx.home.join(".claude/settings.json").to_string_lossy().as_ref());
    assert_eq!(preview["exists"], true);
    assert_eq!(preview["scope"], "user");
    assert_eq!(preview["validation"]["ok"], true);
    assert_eq!(preview["canApply"], true);
    assert_eq!(preview["nextData"], p.settings);
    assert_eq!(preview["ignoredKeys"], json!([]));
    let changes = preview["diff"]["changes"].as_array().unwrap();
    let ctype = |path: &str| changes.iter().find(|c| c["path"] == path).unwrap()["type"].clone();
    assert_eq!(ctype("model"), "changed");
    assert_eq!(ctype("removedKey"), "removed");
    assert_eq!(ctype("permissions"), "added");
    let lines = preview["diff"]["lines"].as_array().unwrap();
    assert!(lines.iter().any(|l| l["type"] == "del" && l["text"].as_str().unwrap().contains("haiku")));
    assert!(lines.iter().any(|l| l["type"] == "add" && l["text"].as_str().unwrap().contains("sonnet")));
    assert!(preview["nextRaw"].as_str().unwrap().ends_with('\n'));
    assert_eq!(read_json(&target)["model"], "haiku");
    assert!(workspace::history_list(&ctx.conn).unwrap().is_empty());
    let backup_count: i64 = ctx.conn.query_row("SELECT COUNT(*) FROM backups", [], |r| r.get(0)).unwrap();
    assert_eq!(backup_count, 0);
}

#[test]
fn apply_writes_atomically_with_backup_history_and_rollback() {
    let ctx = Ctx::new();
    let target = ctx.home.join(".claude/settings.json");
    write_json(&target, &json!({"model": "haiku", "keptBefore": 1}));
    let original_raw = fs::read_to_string(&target).unwrap();
    let p = create(&ctx, "P", json!({"model": "sonnet"}));
    let preview = do_preview(&ctx, &p.id, "user");
    let result = do_apply(&ctx, &p.id, "user");
    assert_eq!(result["ok"], true);
    assert_eq!(result["target"], target.to_string_lossy().as_ref());
    let backup_id = result["backupId"].as_str().unwrap();
    let history_id = result["historyId"].as_str().unwrap();
    assert!(backup_id.starts_with("b_"));
    assert!(history_id.starts_with("h_"));
    assert_eq!(fs::read_to_string(&target).unwrap(), "{\n  \"model\": \"sonnet\"\n}\n");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(&target).unwrap().permissions().mode() & 0o777, 0o600);
    }
    assert_eq!(preview["diff"]["additions"], result["diff"]["additions"]);

    let meta = backup_dao::get_backup(&ctx.conn, backup_id).unwrap().expect("backup stored");
    let files = meta["files"].as_array().unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0]["existed"], true);
    let decoded = base64::engine::general_purpose::STANDARD.decode(files[0]["contentBase64"].as_str().unwrap()).unwrap();
    assert_eq!(String::from_utf8(decoded).unwrap(), original_raw);

    let history = workspace::history_list(&ctx.conn).unwrap();
    assert_eq!(history[0]["id"], history_id);
    assert_eq!(history[0]["action"], "apply");
    assert_eq!(history[0]["scope"], "user");
    assert_eq!(history[0]["backupId"], backup_id);

    let after_apply = profile_service::get_profile(&ctx.conn, &p.id).unwrap();
    assert!(!after_apply.dirty);
    assert_eq!(after_apply.applied["user"].backup_id, backup_id);
    profile_service::update_profile(
        &ctx.conn,
        &p.id,
        UpdateProfileInput { settings: Some(json!({"model": "opus"})), ..Default::default() },
    )
    .unwrap();
    assert!(profile_service::get_profile(&ctx.conn, &p.id).unwrap().dirty);

    let rolled = workspace::rollback(&ctx.conn, Some(history_id)).unwrap();
    assert_eq!(rolled["ok"], true);
    assert_eq!(fs::read_to_string(&target).unwrap(), original_raw);
    let history_after = workspace::history_list(&ctx.conn).unwrap();
    assert_eq!(history_after[0]["action"], "rollback");
    assert_eq!(history_after[0]["rollbackOf"], history_id);
    assert!(backup_dao::get_backup(&ctx.conn, rolled["backupId"].as_str().unwrap()).unwrap().is_some());
    assert!(profile_service::get_profile(&ctx.conn, &p.id).unwrap().dirty);
    let err = workspace::rollback(&ctx.conn, Some("h_missing")).unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("HISTORY_NOT_FOUND", 404));
}

#[test]
fn project_and_local_scopes_rollback_removes_new_files() {
    let ctx = Ctx::new();
    let p = create(&ctx, "P", json!({"model": "sonnet"}));
    let rp = do_apply(&ctx, &p.id, "project");
    assert_eq!(rp["target"], ctx.project.join(".claude/settings.json").to_string_lossy().as_ref());
    assert!(ctx.paths.files.project.exists());
    let rl = do_apply(&ctx, &p.id, "local");
    assert_eq!(rl["target"], ctx.project.join(".claude/settings.local.json").to_string_lossy().as_ref());
    assert!(ctx.paths.files.local.exists());
    let meta = backup_dao::get_backup(&ctx.conn, rp["backupId"].as_str().unwrap()).unwrap().unwrap();
    assert_eq!(meta["files"][0]["existed"], false);
    workspace::rollback(&ctx.conn, rp["historyId"].as_str()).unwrap();
    assert!(!ctx.paths.files.project.exists());
    assert!(ctx.paths.files.local.exists());
    let err = workspace::preview_apply(&ctx.conn, &ctx.paths, &ctx.catalog, Some(&p.id), None, "managed").unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("SCOPE_NOT_WRITABLE", 400));
}

#[test]
fn validation_errors_block_apply_warnings_do_not() {
    let ctx = Ctx::new();
    let bad = create(&ctx, "Bad", json!({"effortLevel": "turbo"}));
    let preview = do_preview(&ctx, &bad.id, "user");
    assert_eq!(preview["validation"]["ok"], false);
    assert_eq!(preview["canApply"], false);
    assert!(preview["validation"]["errors"].as_array().unwrap().iter().any(|e| e["code"] == "INVALID_ENUM" && e["path"] == "effortLevel"));
    let err = workspace::apply_profile(&ctx.conn, &ctx.paths, &ctx.catalog, Some(&bad.id), None, "user", None).unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("VALIDATION_FAILED", 422));
    assert!(err.details.as_ref().unwrap()["issues"].as_array().unwrap().len() > 0);
    assert!(!ctx.paths.files.user.exists());
    assert!(workspace::history_list(&ctx.conn).unwrap().is_empty());

    let warn = create(&ctx, "Warn", json!({"availableModelsMatch": "exact"}));
    let wp = do_preview(&ctx, &warn.id, "user");
    assert_eq!(wp["validation"]["ok"], true);
    assert_eq!(wp["validation"]["warnings"].as_array().unwrap().len(), 1);
    assert_eq!(wp["canApply"], true);
    assert_eq!(do_apply(&ctx, &warn.id, "user")["ok"], true);
}

#[test]
fn global_scope_merges_only_global_keys_and_rejects_corruption() {
    let ctx = Ctx::new();
    let global_file = ctx.paths.files.global_config.clone();
    write_json(
        &global_file,
        &json!({
            "numStartups": 5,
            "projects": { "/x": { "hasTrustDialogAccepted": true } },
            "autoConnectIde": false,
            "mcpServers": { "keep": { "type": "http", "url": "https://x.example/mcp" } }
        }),
    );
    let p = create(&ctx, "Global", json!({"autoConnectIde": true, "copyOnSelect": true, "model": "sonnet"}));
    let preview = do_preview(&ctx, &p.id, "global");
    assert_eq!(preview["target"], global_file.to_string_lossy().as_ref());
    assert_eq!(preview["canApply"], true);
    assert_eq!(preview["nextData"]["autoConnectIde"], true);
    assert_eq!(preview["nextData"]["copyOnSelect"], true);
    assert!(preview["nextData"].get("model").is_none());
    assert_eq!(preview["nextData"]["numStartups"], 5);
    assert_eq!(preview["nextData"]["projects"], json!({ "/x": { "hasTrustDialogAccepted": true } }));
    assert_eq!(preview["ignoredKeys"], json!(["model"]));
    assert!(preview["validation"]["warnings"].as_array().unwrap().iter().any(|i| i["code"] == "SCOPE_NOT_ALLOWED" && i["path"] == "model"));

    let res = do_apply(&ctx, &p.id, "global");
    assert_eq!(res["ok"], true);
    let on_disk = read_json(&global_file);
    assert_eq!(on_disk["autoConnectIde"], true);
    assert_eq!(on_disk["copyOnSelect"], true);
    assert_eq!(on_disk["numStartups"], 5);
    assert!(on_disk.get("model").is_none());
    assert_eq!(on_disk["mcpServers"]["keep"]["url"], "https://x.example/mcp");
    assert!(!profile_service::get_profile(&ctx.conn, &p.id).unwrap().dirty);

    let no_global = create(&ctx, "NoGlobal", json!({"model": "opus"}));
    let np = do_preview(&ctx, &no_global.id, "global");
    assert_eq!(np["canApply"], false);
    assert!(np["validation"]["errors"].as_array().unwrap().iter().any(|i| i["code"] == "NO_APPLICABLE_KEYS"));
    let err = workspace::apply_profile(&ctx.conn, &ctx.paths, &ctx.catalog, Some(&no_global.id), None, "global", None).unwrap_err();
    assert_eq!(err.status, 422);

    fs::write(&global_file, "{bad json").unwrap();
    let corrupt = do_preview(&ctx, &p.id, "global");
    assert_eq!(corrupt["canApply"], false);
    assert!(corrupt["validation"]["errors"].as_array().unwrap().iter().any(|i| i["code"] == "TARGET_CORRUPT"));
    let err = workspace::apply_profile(&ctx.conn, &ctx.paths, &ctx.catalog, Some(&p.id), None, "global", None).unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("TARGET_CORRUPT", 409));
    assert_eq!(fs::read_to_string(&global_file).unwrap(), "{bad json");
}

#[test]
fn corrupt_target_settings_can_be_replaced_and_backed_up() {
    let ctx = Ctx::new();
    let target = ctx.home.join(".claude/settings.json");
    fs::create_dir_all(target.parent().unwrap()).unwrap();
    let broken = "{ \"model\": \"haiku\", broken";
    fs::write(&target, broken).unwrap();
    let p = create(&ctx, "Fix", json!({"model": "sonnet"}));
    let preview = do_preview(&ctx, &p.id, "user");
    assert!(preview["parseError"].as_str().map(|s| !s.is_empty()).unwrap_or(false));
    assert_eq!(preview["canApply"], true);
    assert!(preview["diff"]["lines"].as_array().unwrap().iter().any(|l| l["type"] == "del"));
    let res = do_apply(&ctx, &p.id, "user");
    assert_eq!(res["ok"], true);
    assert_eq!(read_json(&target)["model"], "sonnet");
    let meta = backup_dao::get_backup(&ctx.conn, res["backupId"].as_str().unwrap()).unwrap().unwrap();
    let decoded = base64::engine::general_purpose::STANDARD.decode(meta["files"][0]["contentBase64"].as_str().unwrap()).unwrap();
    assert_eq!(String::from_utf8(decoded).unwrap(), broken);
}

#[cfg(unix)]
#[test]
fn applying_through_symlink_updates_real_file_and_keeps_link() {
    use std::os::unix::fs::symlink;
    let ctx = Ctx::new();
    let real_dir = ctx.tmp.path().join("dotfiles");
    fs::create_dir_all(&real_dir).unwrap();
    let real = real_dir.join("claude-settings.json");
    fs::write(&real, "{\n  \"model\": \"haiku\"\n}\n").unwrap();
    fs::create_dir_all(ctx.home.join(".claude")).unwrap();
    let link = ctx.home.join(".claude/settings.json");
    symlink(&real, &link).unwrap();
    let p = create(&ctx, "Sym", json!({"model": "sonnet"}));
    do_apply(&ctx, &p.id, "user");
    assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
    assert_eq!(read_json(&real)["model"], "sonnet");
    assert_eq!(fs::read_to_string(&link).unwrap(), fs::read_to_string(&real).unwrap());
}

#[test]
fn read_scopes_reports_errors_validation_and_managed_layers() {
    let ctx = Ctx::new();
    write_json(&ctx.home.join(".claude/settings.json"), &json!({"effortLevel": "turbo"}));
    let project_file = ctx.project.join(".claude/settings.json");
    fs::create_dir_all(project_file.parent().unwrap()).unwrap();
    fs::write(&project_file, "{ broken").unwrap();
    write_json(
        &ctx.managed.join("managed-settings.json"),
        &json!({"permissions": {"deny": ["Read(./.env)"], "disableBypassPermissionsMode": "disable"}, "allowManagedPermissionRulesOnly": true}),
    );
    fs::create_dir_all(ctx.managed.join("managed-settings.d")).unwrap();
    write_json(&ctx.managed.join("managed-settings.d/10-extra.json"), &json!({"permissions": {"deny": ["Read(./secrets/**)"]}}));
    fs::write(ctx.managed.join("managed-settings.d/readme.txt"), "ignored").unwrap();
    write_json(&ctx.managed.join("managed-settings.d/20-model.json"), &json!({"model": "opus"}));

    let scopes = workspace::read_scopes(&ctx.paths, &ctx.catalog);
    let user = &scopes["user"];
    assert!(user.exists);
    assert_eq!(user.validation.as_ref().unwrap().ok, false);
    assert!(user.validation.as_ref().unwrap().errors.iter().any(|e| e.path == "effortLevel"));
    let project = &scopes["project"];
    assert!(project.parse_error.is_some());
    assert!(project.validation.is_none());
    assert!(!scopes["local"].exists);
    let managed = &scopes["managed"];
    assert!(managed.exists);
    assert_eq!(managed.files.as_ref().unwrap().len(), 3);
    let ms = managed.settings.as_ref().unwrap();
    assert_eq!(ms["model"], "opus");
    assert_eq!(ms["permissions"]["deny"], json!(["Read(./.env)", "Read(./secrets/**)"]));
    assert_eq!(ms["permissions"]["disableBypassPermissionsMode"], "disable");
    assert_eq!(ms["allowManagedPermissionRulesOnly"], true);
    assert!(managed.validation.as_ref().unwrap().ok);
    assert!(!managed.writable);
    assert!(!scopes["global"].exists);
}

#[test]
fn profile_from_scope_imports_live_files_and_reports_errors() {
    let ctx = Ctx::new();
    let local = ctx.paths.files.local.clone();
    write_json(&local, &json!({"model": "haiku", "permissions": {"allow": ["Bash(ls)"]}}));
    let p = profile_service::profile_from_scope(&ctx.conn, &ctx.catalog, &ctx.paths, "local", Some("来自本地".into())).unwrap();
    assert_eq!(p.name, "来自本地");
    assert_eq!(p.settings["model"], "haiku");
    let err = profile_service::profile_from_scope(&ctx.conn, &ctx.catalog, &ctx.paths, "user", None).unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("NO_SOURCE_FILE", 422));

    fs::create_dir_all(ctx.paths.files.project.parent().unwrap()).unwrap();
    fs::write(&ctx.paths.files.project, "{nope").unwrap();
    let err = profile_service::profile_from_scope(&ctx.conn, &ctx.catalog, &ctx.paths, "project", None).unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("INVALID_JSON", 422));

    write_json(&ctx.paths.files.global_config, &json!({"autoConnectIde": true, "numStartups": 9, "projects": {}}));
    let g = profile_service::profile_from_scope(&ctx.conn, &ctx.catalog, &ctx.paths, "global", Some("全局".into())).unwrap();
    assert_eq!(g.settings, json!({"autoConnectIde": true}));
    let err = profile_service::profile_from_scope(&ctx.conn, &ctx.catalog, &ctx.paths, "managed", None).unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("INVALID_SCOPE", 400));
}

#[test]
fn effective_config_resolves_live_layers_and_simulates_draft() {
    let ctx = Ctx::new();
    write_json(&ctx.home.join(".claude/settings.json"), &json!({"model": "haiku", "permissions": {"allow": ["Bash(ls)"]}, "disableRemoteControl": false}));
    write_json(&ctx.project.join(".claude/settings.json"), &json!({"model": "sonnet", "permissions": {"allow": ["Bash(npm *)"]}, "disableRemoteControl": true}));
    write_json(&ctx.managed.join("managed-settings.json"), &json!({"model": "opus", "cleanupPeriodDays": 7, "disableRemoteControl": false}));
    let live = workspace::effective_config(&ctx.paths, &ctx.catalog, None, None).unwrap();
    assert_eq!(live["effective"]["tree"]["model"], "opus");
    assert_eq!(live["effective"]["tree"]["cleanupPeriodDays"], 7);
    assert_eq!(live["effective"]["tree"]["disableRemoteControl"], true);
    assert_eq!(live["effective"]["tree"]["permissions"]["allow"], json!(["Bash(npm *)", "Bash(ls)"]));
    let entries = live["effective"]["entries"].as_array().unwrap();
    let model_entry = entries.iter().find(|e| e["path"] == "model").unwrap();
    assert_eq!(model_entry["source"], "managed");
    let ids: Vec<&str> = live["layers"].as_array().unwrap().iter().map(|l| l["id"].as_str().unwrap()).collect();
    assert_eq!(ids, vec!["user", "project", "local", "managed"]);

    let sim = workspace::effective_config(&ctx.paths, &ctx.catalog, Some("local"), Some(&json!({"permissions": {"allow": ["Bash(echo *)"]}}))).unwrap();
    assert_eq!(sim["effective"]["tree"]["permissions"]["allow"], json!(["Bash(echo *)", "Bash(npm *)", "Bash(ls)"]));
    assert_eq!(sim["effective"]["entries"].as_array().unwrap().iter().find(|e| e["path"] == "permissions.allow").unwrap()["source"], "draft");
    assert_eq!(sim["effective"]["tree"]["model"], "opus");
    assert_eq!(sim["effective"]["tree"]["cleanupPeriodDays"], 7);

    let sim_project = workspace::effective_config(&ctx.paths, &ctx.catalog, Some("project"), Some(&json!({"cleanupPeriodDays": 90}))).unwrap();
    assert_eq!(sim_project["effective"]["tree"]["model"], "opus");
    assert_eq!(sim_project["effective"]["tree"]["cleanupPeriodDays"], 7);
    assert_eq!(sim_project["effective"]["tree"]["permissions"]["allow"], json!(["Bash(ls)"]));
    assert_eq!(sim_project["effective"]["entries"].as_array().unwrap().iter().find(|e| e["path"] == "permissions.allow").unwrap()["source"], "user");
    assert_eq!(sim_project["effective"]["tree"]["disableRemoteControl"], false);

    let err = workspace::effective_config(&ctx.paths, &ctx.catalog, Some("managed"), Some(&json!({}))).unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("INVALID_SCOPE", 400));
}

#[test]
fn mcp_direct_files_scopes_preservation_validation_and_rollback() {
    let ctx = Ctx::new();
    let empty = workspace::read_mcp("project", &ctx.paths, &ctx.catalog).unwrap();
    assert_eq!(empty["exists"], false);
    assert_eq!(empty["config"], json!({"mcpServers": {}}));

    let cfg = json!({"mcpServers": {"local": {"command": "npx", "args": ["-y", "server"], "env": {"TOKEN": "${TOKEN}"}}}});
    let saved = workspace::save_mcp(&ctx.conn, &ctx.paths, &ctx.catalog, "project", &cfg).unwrap();
    assert_eq!(saved["ok"], true);
    assert_eq!(read_json(&ctx.project.join(".mcp.json")), cfg);
    assert_eq!(workspace::read_mcp("project", &ctx.paths, &ctx.catalog).unwrap()["config"]["mcpServers"]["local"]["command"], "npx");
    assert_eq!(workspace::history_list(&ctx.conn).unwrap()[0]["action"], "mcp");

    let err = workspace::save_mcp(&ctx.conn, &ctx.paths, &ctx.catalog, "project", &json!({"mcpServers": {"bad": {"type": "http", "url": "ftp://x"}}})).unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("VALIDATION_FAILED", 422));
    assert!(err.details.as_ref().unwrap()["validation"]["errors"].as_array().unwrap().len() > 0);
    assert_eq!(read_json(&ctx.project.join(".mcp.json")), cfg);

    let global_file = ctx.paths.files.global_config.clone();
    let mut projects = serde_json::Map::new();
    projects.insert(ctx.project.to_string_lossy().to_string(), json!({"hasTrustDialogAccepted": true}));
    write_json(&global_file, &json!({"numStartups": 2, "projects": projects, "other": {"a": 1}}));
    workspace::save_mcp(&ctx.conn, &ctx.paths, &ctx.catalog, "user", &json!({"mcpServers": {"remote": {"type": "http", "url": "https://mcp.example.com/mcp"}}})).unwrap();
    let mut g = read_json(&global_file);
    assert_eq!(g["numStartups"], 2);
    assert_eq!(g["other"]["a"], 1);
    assert_eq!(g["mcpServers"]["remote"]["url"], "https://mcp.example.com/mcp");
    assert_eq!(workspace::read_mcp("user", &ctx.paths, &ctx.catalog).unwrap()["config"]["mcpServers"]["remote"]["type"], "http");

    workspace::save_mcp(&ctx.conn, &ctx.paths, &ctx.catalog, "local", &json!({"mcpServers": {"mine": {"command": "node", "args": ["s.js"]}}})).unwrap();
    g = read_json(&global_file);
    let proj_key = ctx.project.to_string_lossy().to_string();
    assert_eq!(g["projects"][&proj_key]["mcpServers"]["mine"]["command"], "node");
    assert_eq!(g["projects"][&proj_key]["hasTrustDialogAccepted"], true);
    assert_eq!(g["mcpServers"]["remote"]["url"], "https://mcp.example.com/mcp");
    assert_eq!(g["other"]["a"], 1);
    assert_eq!(workspace::read_mcp("local", &ctx.paths, &ctx.catalog).unwrap()["config"]["mcpServers"]["mine"]["command"], "node");
    assert!(workspace::read_mcp("local", &ctx.paths, &ctx.catalog).unwrap()["config"]["mcpServers"].get("remote").is_none());

    fs::write(&global_file, "{broken").unwrap();
    let err = workspace::save_mcp(&ctx.conn, &ctx.paths, &ctx.catalog, "user", &json!({"mcpServers": {}})).unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("TARGET_CORRUPT", 409));
    assert_eq!(fs::read_to_string(&global_file).unwrap(), "{broken");

    let first_history = workspace::history_list(&ctx.conn).unwrap().into_iter().find(|h| h["action"] == "mcp" && h["backupId"] == saved["backupId"]).unwrap();
    let hist_id = first_history["id"].as_str().unwrap().to_string();
    workspace::rollback(&ctx.conn, Some(&hist_id)).unwrap();
    assert!(!ctx.project.join(".mcp.json").exists());
}

#[test]
fn keybindings_file_read_validate_save_backup_rollback() {
    let ctx = Ctx::new();
    let fresh = workspace::read_keybindings(&ctx.paths, &ctx.catalog);
    assert_eq!(fresh["exists"], false);
    assert_eq!(fresh["config"], json!({"bindings": []}));
    let good = json!({"bindings": [{"context": "Chat", "bindings": {"ctrl+e": "chat:externalEditor", "ctrl+s": null}}]});
    let res = workspace::save_keybindings(&ctx.conn, &ctx.paths, &ctx.catalog, &good).unwrap();
    assert_eq!(res["ok"], true);
    let file = ctx.paths.files.keybindings.clone();
    assert_eq!(read_json(&file), good);
    assert_eq!(workspace::read_keybindings(&ctx.paths, &ctx.catalog)["config"]["bindings"][0]["context"], "Chat");
    assert_eq!(workspace::history_list(&ctx.conn).unwrap()[0]["action"], "keybindings");

    let err = workspace::save_keybindings(&ctx.conn, &ctx.paths, &ctx.catalog, &json!({"bindings": [{"context": "Nope", "bindings": {}}]})).unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("VALIDATION_FAILED", 422));
    assert_eq!(read_json(&file), good);

    let res2 = workspace::save_keybindings(&ctx.conn, &ctx.paths, &ctx.catalog, &json!({"bindings": []})).unwrap();
    workspace::rollback(&ctx.conn, res2["historyId"].as_str()).unwrap();
    assert_eq!(read_json(&file), good);
    workspace::rollback(&ctx.conn, res["historyId"].as_str()).unwrap();
    assert!(!file.exists());
}
