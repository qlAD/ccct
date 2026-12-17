use ccct_lib::catalog::Catalog;
use ccct_lib::models::Issue;
use ccct_lib::validation::{validate, validate_instructions, validate_keys, validate_mcp, validate_scope};
use serde_json::{json, Value};

fn errors(issues: &[Issue]) -> Vec<&Issue> {
    issues.iter().filter(|i| i.level == "error").collect()
}
fn paths(issues: &[Issue], level: &str) -> Vec<String> {
    let mut v: Vec<String> = issues
        .iter()
        .filter(|i| i.level == level)
        .map(|i| i.path.clone())
        .collect();
    v.sort();
    v
}
fn err_paths(v: &Value, scope: &str, c: &Catalog) -> Vec<String> {
    paths(&validate(v, scope, c), "error")
}
fn warn_paths(v: &Value, scope: &str, c: &Catalog) -> Vec<String> {
    paths(&validate(v, scope, c), "warning")
}

#[test]
fn all_top_level_examples_pass_in_their_scope() {
    let c = Catalog::load();
    let raw: Value = serde_json::from_str(include_str!("../../data/entries.json")).unwrap();
    let entries = raw.as_array().unwrap();
    let mut checked = 0;
    for e in entries {
        let key = e["key"].as_str().unwrap();
        if key.contains('.') || e.get("example").is_none() {
            continue;
        }
        let input = json!({ key: e["example"].clone() });
        let scope = e["scopes"][0].as_str().unwrap();
        let es = validate(&input, scope, &c);
        let errs = errors(&es);
        assert!(errs.is_empty(), "{key} ({scope}): {errs:?}");
        checked += 1;
    }
    assert!(checked >= 80, "checked only {checked} examples");
}

#[test]
fn starter_validates_cleanly() {
    let c = Catalog::load();
    let starter = json!({
        "model": "sonnet",
        "effortLevel": "high",
        "alwaysThinkingEnabled": true,
        "language": "chinese",
        "autoCompactEnabled": true,
        "autoMemoryEnabled": true,
        "cleanupPeriodDays": 30
    });
    assert!(validate(&starter, "user", &c).is_empty(), "{:?}", validate(&starter, "user", &c));
}

#[test]
fn invalid_primitive_forms_and_ranges_return_precise_paths() {
    let c = Catalog::load();
    assert_eq!(err_paths(&json!([]), "user", &c), vec![""]);
    let data = json!({
        "cleanupPeriodDays": 0,
        "model": true,
        "effortLevel": "impossible",
        "autoCompactWindow": 99999,
        "feedbackSurveyRate": 1.5,
        "skillListingBudgetFraction": 0,
        "maxProseWidth": 39,
        "autoMemoryDirectory": "relative",
        "sandbox": { "network": { "httpProxyPort": 65536 } },
        "modelSettings": { "claude-sonnet-5": { "effortLevel": "max" } }
    });
    let mut expected = vec![
        "cleanupPeriodDays",
        "model",
        "effortLevel",
        "autoCompactWindow",
        "feedbackSurveyRate",
        "skillListingBudgetFraction",
        "maxProseWidth",
        "autoMemoryDirectory",
        "sandbox.network.httpProxyPort",
        "modelSettings.claude-sonnet-5.effortLevel",
    ];
    expected.sort();
    assert_eq!(err_paths(&data, "user", &c), expected);

    let valid = json!({
        "autoCompactWindow": 100000,
        "modelSettings": { "opus": { "autoCompactWindow": "auto" } },
        "attribution": false,
        "allowedChannelPlugins": ["news@org"],
        "theme": "custom:local",
        "permissionHint": true
    });
    assert_eq!(errors(&validate(&valid, "user", &c)), Vec::<&Issue>::new());
}

#[test]
fn unrecognized_fields_survive_and_incompatible_scopes_are_identified() {
    let c = Catalog::load();
    let draft = json!({
        "newFeature": { "nested": true },
        "permissions": { "future": true, "defaultMode": "auto" },
        "allowedProviders": ["vertex"]
    });
    assert_eq!(
        warn_paths(&draft, "project", &c),
        vec![
            "allowedProviders".to_string(),
            "newFeature".into(),
            "permissions.defaultMode".into(),
            "permissions.future".into()
        ]
    );
    assert_eq!(err_paths(&json!({"autoConnectIde": true}), "project", &c), vec!["autoConnectIde"]);
    assert!(err_paths(&json!({"autoConnectIde": true}), "global", &c).is_empty());
    assert_eq!(err_paths(&json!({"account": "unknown"}), "global", &c), vec!["account"]);
    assert!(warn_paths(&json!({"keybindingFlavor": "readline"}), "user", &c).contains(&"keybindingFlavor".into()));
}

#[test]
fn permission_grammar_allows_literal_parentheses_and_reports_rule_conflicts() {
    let c = Catalog::load();
    assert!(err_paths(
        &json!({"permissions": {"allow": [
            "Bash(echo $(date))", "mcp__github__*", "Read(./docs/**)", "WebFetch(domain:*.example.org)"
        ]}}),
        "user",
        &c
    ).is_empty());
    let bad = json!({"permissions": {"ask": ["Bash(npm run test", "Stop Task", "Bash()", "Read(*) extra"]}});
    assert_eq!(
        err_paths(&bad, "user", &c),
        vec![
            "permissions.ask.0".to_string(),
            "permissions.ask.1".into(),
            "permissions.ask.2".into(),
            "permissions.ask.3".into()
        ]
    );
    assert!(warn_paths(
        &json!({"permissions": {"allow": ["Read(./secrets)"], "deny": ["Read(./secrets)"]}}),
        "user",
        &c
    )
    .contains(&"permissions.allow.0".into()));
}

#[test]
fn hook_rules_validate_event_group_and_handler_structures() {
    let c = Catalog::load();
    let events = c.schema["properties"]["hooks"]["properties"].as_object().unwrap();
    assert_eq!(events.len(), 35);
    for event in events.keys() {
        let v = json!({"hooks": {event: [{"hooks": [{"type": "command", "command": "echo example"}]}]}});
        assert!(errors(&validate(&v, "user", &c)).is_empty(), "{event}: {:?}", validate(&v, "user", &c));
    }
    let handler = |x: Value| json!({"hooks": {"PreToolUse": [{"hooks": [x]}]}});
    for x in [
        json!({"type": "agent", "prompt": "verify"}),
        json!({"type": "http", "url": "https://example.org"}),
        json!({"type": "prompt", "prompt": "verify"}),
        json!({"type": "mcp_tool", "server": "note", "tool": "list"}),
    ] {
        let v = handler(x);
        assert!(errors(&validate(&v, "user", &c)).is_empty(), "{:?}", validate(&v, "user", &c));
    }
    assert_eq!(err_paths(&handler(json!({"type": "command"})), "user", &c), vec!["hooks.PreToolUse.0.hooks.0.command"]);
    assert_eq!(err_paths(&handler(json!({"type": "invented"})), "user", &c), vec!["hooks.PreToolUse.0.hooks.0.type"]);
    assert!(err_paths(&handler(json!({"type": "http", "url": "localhost"})), "user", &c)
        .contains(&"hooks.PreToolUse.0.hooks.0.url".into()));
    assert_eq!(err_paths(&json!({"hooks": {"unknown": []}}), "user", &c), vec!["hooks.unknown"]);
    assert!(warn_paths(
        &json!({"hooks": {"Setup": [{"hooks": [{"type": "agent", "prompt": "test"}]}]}}),
        "user",
        &c
    )
    .contains(&"hooks.Setup.0.hooks.0.type".into()));
}

#[test]
fn env_allows_custom_strings_identifies_scope_exclusions_and_never_echoes_credentials() {
    let c = Catalog::load();
    let draft = json!({"env": {
        "CUSTOM": "yes",
        "ANTHROPIC_API_KEY": "never echo this",
        "HIDDEN": 123,
        "CLAUDE_CONFIG_DIR": "/custom",
        "1invalid": "",
        "CLAUDE_CODE_ENABLE_TELEMETRY": "TRUE"
    }});
    let issues = validate(&draft, "local", &c);
    let mut errs = paths(&issues, "error");
    errs.sort();
    let mut expected = vec!["env.HIDDEN".to_string(), "env.1invalid".to_string()];
    expected.sort();
    assert_eq!(errs, expected);
    assert!(warn_paths(&draft, "local", &c).contains(&"env.CLAUDE_CONFIG_DIR".into()));
    assert!(!serde_json::to_string(&issues).unwrap().contains("never echo this"));
    assert!(warn_paths(&json!({"env": {"OTEL_LOG_USER_PROMPTS": "0"}}), "project", &c).is_empty());
    let startup = warn_paths(
        &json!({"env": {"CLAUDE_CODE_SESSION_ID": "x", "CLAUDECODE": "1"}}),
        "user",
        &c,
    );
    assert!(startup.contains(&"env.CLAUDE_CODE_SESSION_ID".into()));
    assert!(startup.contains(&"env.CLAUDECODE".into()));
}

#[test]
fn managed_mcp_policy_helper_and_oidc_restrictions() {
    let c = Catalog::load();
    let at = |x: Value| err_paths(&json!({"managedMcpServers": {"reports": x}}), "managed", &c);
    assert!(at(json!({"type": "streamable-http", "url": "https://example.org/mcp", "oauth": {"scopes": "read"}})).is_empty());
    assert!(!at(json!({"type": "http", "url": "http://example.org/mcp"})).is_empty());
    assert!(!at(json!({"type": "sse", "url": "https://example.org/mcp", "headersHelper": "foo"})).is_empty());
    assert!(!at(json!({"type": "http", "url": "https://example.org/mcp", "headers": {"auth": "${AUTH}"}})).is_empty());
    assert!(!err_paths(&json!({"allowedMcpServers": [{"serverName": "docs", "serverCommand": ["docs"]}]}), "managed", &c).is_empty());
    assert_eq!(err_paths(&json!({"policyHelper": {"path": "/opt/policy", "timeoutMs": 10}}), "managed", &c), vec!["policyHelper.timeoutMs"]);
    assert_eq!(err_paths(&json!({"inferenceIdpOidc": {"clientId": "example"}}), "managed", &c), vec!["inferenceIdpOidc.issuer"]);
    assert_eq!(
        err_paths(&json!({"gatewayInternalNetworks": ["192.168.0.0/16", "203.0.113.0/24", "240.0.0.0/8", "240.1.0.0/16"]}), "managed", &c),
        vec!["gatewayInternalNetworks.0", "gatewayInternalNetworks.1", "gatewayInternalNetworks.3"]
    );
}

#[test]
fn keybinding_validation_matches_js_rules() {
    let c = Catalog::load();
    let keys = |v: Value| validate_keys(&v, &c);
    assert!(keys(json!({"bindings": []})).is_empty());
    let binding = |b: Value| keys(json!({"bindings": [{"context": "Chat", "bindings": b}]}));
    assert!(binding(json!({"ctrl+k ctrl+s": "chat:submit", "ctrl+s": null})).is_empty());
    assert_eq!(binding(json!({"ctrl+c": "chat:submit"}))[0].level, "error");
    assert_eq!(binding(json!({"ctrl+e": {}}))[0].level, "error");
    let dup = binding(json!({"ctrl+k": null, "control+K": "chat:submit"}));
    assert_eq!(dup[0].level, "warning");
}

#[test]
fn mcp_validator_port_matches_js_expectations() {
    assert!(!validate_mcp(&json!({"mcpServers": {"bad": {"url": "https://example.org"}}}))
        .iter()
        .all(|i| i.level != "error"));
    let servers = json!({
        "mcpServers": {
            "local": {"command": "node", "env": {"HOME": "${HOME}"}},
            "a": {"type": "http", "url": "${URL:-https://example.org}/mcp", "oauth": {"callbackPort": 8210, "scopes": "read"}},
            "b": {"type": "streamable-http", "url": "https://example.org"},
            "c": {"type": "sse", "url": "https://example.org/sse", "timeout": 1000},
            "d": {"type": "ws", "url": "wss://example.org", "alwaysLoad": false}
        }
    });
    assert!(errors(&validate_mcp(&servers)).is_empty(), "{:?}", validate_mcp(&servers));
    for bad in [
        json!({"type": "http", "url": "file:///tmp/cfg"}),
        json!({"type": "ws", "url": "https://example.org"}),
        json!({"type": "http", "url": "file:///${HOME}/cfg"}),
        json!({"type": "http", "url": "https://example.org", "oauth": {"authServerMetadataUrl": "http://example.org"}}),
        json!({"type": "foo"}),
        json!({"command": 42}),
        json!({"command": "node", "args": [1]}),
        json!({"command": "node", "timeout": 999}),
        json!({"type": "http", "url": "https://example.org", "oauth": {"callbackPort": 99999}}),
    ] {
        let v = json!({"mcpServers": {"bad": bad}});
        assert!(errors(&validate_mcp(&v)).len() > 0, "{v}");
    }
    assert!(!errors(&validate_scope(&servers, "mcp", &Catalog::load())).is_empty() == false);
}

#[test]
fn instruction_validation_has_advisory_and_hard_rules() {
    assert!(validate_instructions(&json!({"content": ""}), "projectMd").is_empty());
    assert!(validate_instructions(&json!({"content": "正常的内容 🎉"}), "dotMd").is_empty());
    assert_eq!(validate_instructions(&json!({"content": "好".repeat(700000)}), "userMd")[0].level, "error");
    let value = json!({"content": "line\n".repeat(220)});
    let issues = validate_instructions(&value, "localMd");
    assert_eq!(issues.len(), 2);
    assert!(issues.iter().all(|i| i.level == "warning"));
    for bad in [
        json!({}),
        json!({"content": 3}),
        json!({"content": "ok", "path": "arbitrary.md"}),
        json!({"content": "a\0b"}),
    ] {
        let issues = validate_scope(&bad, "projectMd", &Catalog::load());
        assert!(issues.iter().any(|i| i.level == "error" && i.path == "content"), "{bad}");
    }
}
