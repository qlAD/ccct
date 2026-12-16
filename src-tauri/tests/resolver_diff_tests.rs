use ccct_lib::diff::{diff_objects, line_diff};
use ccct_lib::resolver::{resolve_effective, EffectiveEntry, InputLayer};
use serde_json::{json, Value};

fn layer(id: &str, settings: Value) -> InputLayer {
    InputLayer::new(id, id, None, settings)
}

fn entry<'a>(entries: &'a [EffectiveEntry], path: &str) -> Option<&'a EffectiveEntry> {
    entries.iter().find(|e| e.path == path)
}

fn at<'a>(v: &'a Value, path: &str) -> Option<&'a Value> {
    let mut cur = v;
    for part in path.split('.') {
        cur = cur.get(part)?;
    }
    Some(cur)
}

#[test]
fn scalar_precedence_and_unset_keys() {
    let res = resolve_effective(&[
        layer("user", json!({"model": "user-model", "cleanupPeriodDays": 30, "language": "chinese"})),
        layer("project", json!({"model": "project-model"})),
        layer("local", Value::Null),
    ]);
    assert_eq!(res.tree["model"], "project-model");
    assert_eq!(res.tree["cleanupPeriodDays"], 30);
    assert_eq!(res.tree["language"], "chinese");
    assert_eq!(entry(&res.entries, "model").unwrap().source, "project");
    assert_eq!(entry(&res.entries, "cleanupPeriodDays").unwrap().source, "user");
}

#[test]
fn objects_deep_merge_and_arrays_union_higher_first() {
    let res = resolve_effective(&[
        layer("user", json!({"permissions": {"allow": ["Bash(ls)", "Read(./README.md)"], "defaultMode": "plan"}, "env": {"A": "1", "B": "user"}})),
        layer("project", json!({"permissions": {"allow": ["Bash(npm *)", "Bash(ls)"], "deny": ["Read(./.env)"]}, "env": {"B": "project", "C": "3"}})),
    ]);
    assert_eq!(res.tree["permissions"]["allow"], json!(["Bash(npm *)", "Bash(ls)", "Read(./README.md)"]));
    assert_eq!(res.tree["permissions"]["deny"], json!(["Read(./.env)"]));
    assert_eq!(res.tree["permissions"]["defaultMode"], "plan");
    assert_eq!(res.tree["env"], json!({"A": "1", "B": "project", "C": "3"}));
    let allow = entry(&res.entries, "permissions.allow").unwrap();
    assert!(allow.merged);
    let srcs: Vec<&str> = allow.sources.iter().map(|s| s.id.as_str()).collect();
    assert_eq!(srcs, vec!["project", "user"]);
    assert_eq!(entry(&res.entries, "permissions.defaultMode").unwrap().source, "user");
    assert_eq!(entry(&res.entries, "env.B").unwrap().source, "project");
}

#[test]
fn fallback_model_and_model_picker_replace_semantics() {
    let res = resolve_effective(&[
        layer("user", json!({"fallbackModel": ["user-a"], "modelPicker": {"options": ["user"]}})),
        layer("project", json!({"fallbackModel": ["proj-a", "proj-b"], "modelPicker": {"options": ["proj"]}})),
    ]);
    assert_eq!(res.tree["fallbackModel"], json!(["proj-a", "proj-b"]));
    assert!(!entry(&res.entries, "fallbackModel").unwrap().merged);
    assert_eq!(res.tree["modelPicker"], json!({"options": ["user"]}));
    assert_eq!(entry(&res.entries, "modelPicker").unwrap().source, "user");

    let project_only = resolve_effective(&[layer("project", json!({"modelPicker": {"options": ["proj"]}}))]);
    assert!(project_only.tree.get("modelPicker").is_none());
    assert!(entry(&project_only.entries, "modelPicker").is_none());
}

#[test]
fn available_models_merge_except_managed() {
    let normal = resolve_effective(&[
        layer("user", json!({"availableModels": ["sonnet", "haiku"]})),
        layer("project", json!({"availableModels": ["haiku", "opus"]})),
    ]);
    assert_eq!(normal.tree["availableModels"], json!(["haiku", "opus", "sonnet"]));
    let managed = resolve_effective(&[
        layer("user", json!({"availableModels": ["sonnet"]})),
        layer("project", json!({"availableModels": ["opus"]})),
        layer("managed", json!({"availableModels": ["haiku"]})),
    ]);
    assert_eq!(managed.tree["availableModels"], json!(["haiku"]));
    assert_eq!(entry(&managed.entries, "availableModels").unwrap().source, "managed");
}

#[test]
fn strict_security_keys_honor_restrictive_lower_values() {
    let res = resolve_effective(&[
        layer("user", json!({"disableRemoteControl": true, "permissions": {"blockReadsOutsideWorkingDirectories": true}})),
        layer("project", json!({"enableArtifact": false})),
        layer("managed", json!({"disableRemoteControl": false, "enableArtifact": true, "permissions": {"blockReadsOutsideWorkingDirectories": false, "denyInsteadOfPrompting": false}})),
    ]);
    assert_eq!(res.tree["disableRemoteControl"], true);
    let e = entry(&res.entries, "disableRemoteControl").unwrap();
    assert_eq!(e.source, "user");
    assert_eq!(e.rule.as_deref(), Some("strict"));
    assert_eq!(res.tree["enableArtifact"], false);
    assert_eq!(res.tree["permissions"]["blockReadsOutsideWorkingDirectories"], true);
    assert_eq!(res.tree["permissions"]["denyInsteadOfPrompting"], false);

    let user_deny = resolve_effective(&[
        layer("user", json!({"permissions": {"denyInsteadOfPrompting": true}})),
        layer("managed", json!({"permissions": {"denyInsteadOfPrompting": false}})),
    ]);
    assert_eq!(user_deny.tree["permissions"]["denyInsteadOfPrompting"], true);
    let project_deny = resolve_effective(&[
        layer("project", json!({"permissions": {"denyInsteadOfPrompting": true}})),
        layer("user", json!({"permissions": {"denyInsteadOfPrompting": false}})),
    ]);
    assert_eq!(project_deny.tree["permissions"]["denyInsteadOfPrompting"], false);
}

#[test]
fn special_ladders_remote_control_inbound_and_max_effort() {
    let rc = resolve_effective(&[
        layer("project", json!({"remoteControlAtStartup": false})),
        layer("managed", json!({"remoteControlAtStartup": true})),
    ]);
    assert_eq!(rc.tree["remoteControlAtStartup"], false);
    assert_eq!(entry(&rc.entries, "remoteControlAtStartup").unwrap().source, "project");

    let rc2 = resolve_effective(&[
        layer("project", json!({"remoteControlAtStartup": true})),
        layer("managed", json!({"remoteControlAtStartup": false})),
    ]);
    assert_eq!(rc2.tree["remoteControlAtStartup"], false);

    let c1 = resolve_effective(&[layer("project", json!({"crossSessionInbound": "hold"})), layer("managed", json!({"crossSessionInbound": "accept"}))]);
    assert_eq!(c1.tree["crossSessionInbound"], "hold");
    let c2 = resolve_effective(&[layer("local", json!({"crossSessionInbound": "accept"})), layer("managed", json!({"crossSessionInbound": "hold"}))]);
    assert_eq!(c2.tree["crossSessionInbound"], "hold");
    let c3 = resolve_effective(&[
        layer("project", json!({"crossSessionInbound": "refuse"})),
        layer("user", json!({"crossSessionInbound": "hold"})),
        layer("managed", json!({"crossSessionInbound": "accept"})),
    ]);
    assert_eq!(c3.tree["crossSessionInbound"], "refuse");

    let cap = resolve_effective(&[layer("user", json!({"maxEffortLevel": "low"})), layer("managed", json!({"maxEffortLevel": "high"}))]);
    assert_eq!(cap.tree["maxEffortLevel"], "low");
    let cap2 = resolve_effective(&[layer("user", json!({"maxEffortLevel": "xhigh"})), layer("project", json!({"maxEffortLevel": "medium"}))]);
    assert_eq!(cap2.tree["maxEffortLevel"], "medium");
}

#[test]
fn plan_and_sync_settings_ignore_shared_project_strictness() {
    let res = resolve_effective(&[
        layer("project", json!({"useAutoModeDuringPlan": false, "syncClaudeAiSkills": false, "syncClaudeAiPlugins": false})),
        layer("managed", json!({"useAutoModeDuringPlan": true, "syncClaudeAiSkills": true, "syncClaudeAiPlugins": true})),
    ]);
    assert_eq!(res.tree["useAutoModeDuringPlan"], true);
    assert_eq!(res.tree["syncClaudeAiSkills"], true);
    assert_eq!(res.tree["syncClaudeAiPlugins"], true);
    let local = resolve_effective(&[
        layer("local", json!({"useAutoModeDuringPlan": false, "syncClaudeAiSkills": false})),
        layer("managed", json!({"useAutoModeDuringPlan": true, "syncClaudeAiSkills": true})),
    ]);
    assert_eq!(local.tree["useAutoModeDuringPlan"], false);
    assert_eq!(local.tree["syncClaudeAiSkills"], false);
}

#[test]
fn auto_mode_classify_all_shell_strict_true_only_from_user_or_managed() {
    let proj = resolve_effective(&[
        layer("project", json!({"autoMode": {"classifyAllShell": true}})),
        layer("user", json!({"autoMode": {"classifyAllShell": false}})),
    ]);
    assert_eq!(at(&proj.tree, "autoMode.classifyAllShell"), Some(&json!(false)));
    let user = resolve_effective(&[
        layer("user", json!({"autoMode": {"classifyAllShell": true}})),
        layer("managed", json!({"autoMode": {"classifyAllShell": false}})),
    ]);
    assert_eq!(at(&user.tree, "autoMode.classifyAllShell"), Some(&json!(true)));
}

#[test]
fn empty_input_and_leaf_entries() {
    let res = resolve_effective(&[]);
    assert_eq!(res.tree, json!({}));
    assert!(res.entries.is_empty());
    let single = resolve_effective(&[layer("user", json!({"model": "sonnet", "permissions": {"allow": ["Bash"]}}))]);
    let mut paths: Vec<String> = single.entries.iter().map(|e| e.path.clone()).collect();
    paths.sort();
    assert_eq!(paths, vec!["model".to_string(), "permissions.allow".to_string()]);
}

#[test]
fn diff_objects_reports_added_removed_changed() {
    let a = json!({"model": "sonnet", "permissions": {"allow": ["Bash"], "deny": ["Read(./.env)"]}, "old": 1});
    let b = json!({"model": "opus", "permissions": {"allow": ["Bash", "Edit"], "ask": ["Bash(rm *)"]}, "fresh": {"x": 1}});
    let changes = diff_objects(&a, &b);
    let find = |p: &str| changes.iter().find(|c| c["path"] == p).unwrap();
    assert_eq!(find("model")["type"], "changed");
    assert_eq!(find("model")["before"], "sonnet");
    assert_eq!(find("model")["after"], "opus");
    assert_eq!(find("permissions.allow")["type"], "changed");
    assert_eq!(find("permissions.deny")["type"], "removed");
    assert_eq!(find("permissions.ask")["type"], "added");
    assert_eq!(find("old")["type"], "removed");
    assert_eq!(find("fresh")["type"], "added");
    assert!(diff_objects(&a, &a).is_empty());
}

#[test]
fn line_diff_produces_hunks_additions_and_deletions() {
    let before = ["{", "  \"a\": 1,", "  \"b\": 2,", "  \"c\": 3,", "  \"d\": 4,", "  \"e\": 5,", "  \"f\": 6,", "  \"g\": 7,", "}"].join("\n");
    let after = ["{", "  \"a\": 1,", "  \"b\": 22,", "  \"c\": 3,", "  \"d\": 4,", "  \"e\": 5,", "  \"f\": 6,", "  \"g\": 7,", "  \"h\": 8,", "}"].join("\n");
    let diff = line_diff(Some(&before), Some(&after), 1);
    assert_eq!(diff["additions"], 2);
    assert_eq!(diff["deletions"], 1);
    assert!(diff["hunks"].as_u64().unwrap() >= 2);
    let lines = diff["lines"].as_array().unwrap();
    let del = lines.iter().find(|l| l["type"] == "del").unwrap();
    let add = lines.iter().find(|l| l["type"] == "add").unwrap();
    assert_eq!(del["text"], "  \"b\": 2,");
    assert!(add["text"].as_str().unwrap().contains("22"));
    assert!(lines.iter().any(|l| l["type"] == "hunk"));

    let from_empty = line_diff(Some(""), Some("{\n}\n"), 3);
    assert_eq!(from_empty["additions"], 2);
    assert_eq!(from_empty["deletions"], 0);
    let to_empty = line_diff(Some("a\n"), Some(""), 3);
    assert_eq!(to_empty["deletions"], 1);
    assert_eq!(to_empty["additions"], 0);
    let same = line_diff(Some("same\n"), Some("same\n"), 3);
    assert!(same["lines"].as_array().unwrap().iter().all(|l| l["type"] == "context"));
}
