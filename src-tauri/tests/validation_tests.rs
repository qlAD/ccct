use ccct_lib::catalog::Catalog;
use ccct_lib::validation::keybindings::validate_keybindings;
use ccct_lib::validation::mcp::validate_mcp_config;
use ccct_lib::validation::permissions::parse_permission_rule;
use ccct_lib::validation::settings::validate_settings;
use serde_json::{json, Value};

fn v(catalog: &Catalog, settings: &Value, scope: &str) -> ccct_lib::models::ValidationResult {
    validate_settings(settings, scope, catalog, true)
}

fn by_code<'a>(res: &'a ccct_lib::models::ValidationResult, code: &str) -> Vec<&'a ccct_lib::models::Issue> {
    res.issues.iter().filter(|i| i.code == code).collect()
}

fn find_code<'a>(res: &'a ccct_lib::models::ValidationResult, code: &str) -> Option<&'a ccct_lib::models::Issue> {
    res.issues.iter().find(|i| i.code == code)
}

#[test]
fn catalog_counts_cover_official_reference() {
    let c = Catalog::load();
    assert_eq!(c.order.len(), 262);
    assert_eq!(c.keys.len(), 262);
    assert_eq!(c.settings["topics"].as_array().unwrap().len(), 17);
    assert_eq!(c.env_index.len(), 461);
    assert_eq!(c.hook_index.len(), 35);
    assert_eq!(c.tool_names.len(), 55);
    assert_eq!(c.context_names.len(), 28);
    assert_eq!(c.action_ids.len(), 157);
    assert_eq!(c.template_list.len(), 5);
    assert_eq!(c.env_vars["variables"].as_array().unwrap().len(), 461);
}

#[test]
fn minimal_valid_settings_produce_no_issues() {
    let c = Catalog::load();
    let res = v(&c, &json!({"model": "sonnet", "effortLevel": "high", "cleanupPeriodDays": 30}), "user");
    assert!(res.ok);
    assert!(res.issues.is_empty(), "{:?}", res.issues);
    assert_eq!(res.stats.keys, Some(3));
    assert_eq!(res.stats.errors, 0);
    assert_eq!(res.stats.warnings, 0);
    assert_eq!(res.stats.infos, 0);
}

#[test]
fn settings_root_must_be_object() {
    let c = Catalog::load();
    for bad in [json!(null), json!([]), json!("x"), json!(42)] {
        let res = v(&c, &bad, "user");
        assert!(!res.ok);
        assert_eq!(find_code(&res, "SETTINGS_ROOT").unwrap().severity, "error");
    }
}

#[test]
fn catalog_types_enums_and_bounds_are_enforced() {
    let c = Catalog::load();
    let res = v(
        &c,
        &json!({
            "model": 123,
            "cleanupPeriodDays": 0,
            "effortLevel": "turbo",
            "permissions": { "allow": "Bash" },
            "enableArtifact": "no",
            "feedbackSurveyRate": 1.5,
            "skillListingBudgetFraction": 0,
            "maxProseWidth": 20
        }),
        "user",
    );
    assert!(!res.ok);
    let has = |code: &str, path: &str| by_code(&res, code).iter().any(|i| i.path == path);
    assert!(has("INVALID_TYPE", "model"));
    assert!(has("INVALID_TYPE", "permissions.allow"));
    assert!(has("INVALID_TYPE", "enableArtifact"));
    assert!(has("OUT_OF_RANGE", "cleanupPeriodDays"));
    assert!(has("OUT_OF_RANGE", "feedbackSurveyRate"));
    assert!(has("OUT_OF_RANGE", "skillListingBudgetFraction"));
    assert!(has("OUT_OF_RANGE", "maxProseWidth"));
    assert!(has("INVALID_ENUM", "effortLevel"));
}

#[test]
fn accepts_documented_values_lagging_json_schema() {
    let c = Catalog::load();
    let res = v(
        &c,
        &json!({
            "outputStyle": "My Team Style",
            "theme": "custom:midnight",
            "attribution": false,
            "spinnerTipsOverride": { "tips": ["Ship it"], "tipsFile": "~/.claude/tips.txt", "label": "提示" },
            "effortLevel": "xhigh",
            "maxEffortLevel": "max",
            "modelSettings": { "claude-sonnet-5": { "effortLevel": "xhigh", "autoCompactWindow": "auto" } },
            "permissions": { "defaultMode": "auto" }
        }),
        "user",
    );
    assert!(res.ok, "{:?}", res.errors);
    assert_eq!(by_code(&res, "SCOPE_IGNORED").len(), 0);
}

#[test]
fn unknown_keys_warn_and_forward_compat() {
    let c = Catalog::load();
    let res = v(&c, &json!({"$schema": "https://json.schemastore.org/claude-code-settings.json", "futureSetting": true}), "user");
    assert!(res.ok);
    let issue = find_code(&res, "UNKNOWN_KEY").unwrap();
    assert_eq!(issue.severity, "warning");
    assert_eq!(issue.path, "futureSetting");
    assert_eq!(res.issues.len(), 1, "{:?}", res.issues);
}

#[test]
fn scope_restrictions_produce_warnings() {
    let c = Catalog::load();
    let user = v(&c, &json!({"availableModelsMatch": "exact"}), "user");
    assert!(user.ok);
    assert!(by_code(&user, "SCOPE_NOT_ALLOWED").iter().any(|i| i.path == "availableModelsMatch" && i.severity == "warning"));

    let project = v(&c, &json!({"permissions": {"defaultMode": "auto"}}), "project");
    assert!(by_code(&project, "SCOPE_IGNORED").iter().any(|i| i.message.contains("auto")));
    let bypass = v(&c, &json!({"permissions": {"defaultMode": "bypassPermissions"}}), "local");
    assert!(!by_code(&bypass, "SCOPE_IGNORED").is_empty());
    let user_bypass = v(&c, &json!({"permissions": {"defaultMode": "bypassPermissions"}}), "user");
    assert!(by_code(&user_bypass, "SCOPE_IGNORED").is_empty());

    let global_ok = v(&c, &json!({"autoConnectIde": true}), "global");
    assert!(global_ok.ok && global_ok.issues.is_empty());
    let global_bad = v(&c, &json!({"model": "sonnet", "autoConnectIde": true}), "global");
    assert!(by_code(&global_bad, "SCOPE_NOT_ALLOWED").iter().any(|i| i.path == "model"));
}

#[test]
fn nested_scope_restrictions_flagged() {
    let c = Catalog::load();
    let payload = json!({"sandbox": {"filesystem": {"allowManagedReadPathsOnly": true}}});
    let res = v(&c, &payload, "user");
    assert!(by_code(&res, "SCOPE_NOT_ALLOWED").iter().any(|i| i.path == "sandbox.filesystem.allowManagedReadPathsOnly"));
    let res2 = v(&c, &payload, "managed");
    assert!(by_code(&res2, "SCOPE_NOT_ALLOWED").is_empty());
}

#[test]
fn permission_rule_parser_validates_syntax() {
    let c = Catalog::load();
    let ok = [
        "Bash", "Bash(*)", "Bash(npm run *)", "Bash(git commit *)", "Read(./.env)", "Edit(/src/**/*.ts)",
        "WebFetch(domain:example.com)", "Agent(Explore)", "Agent(model:opus)", "Skill(deploy *)",
        "mcp__memory__.*", "mcp__github__get_*", "Bash(ls:*)", "Bash(git * main)", "Write(~/notes/**)",
    ];
    for rule in ok {
        let r = parse_permission_rule(&json!(rule), "allow", &c);
        assert!(r.issues.iter().all(|i| i.severity != "error"), "{rule}: {:?}", r.issues);
    }
    let codes = |rule: Value, kind: &str| -> Vec<String> {
        parse_permission_rule(&rule, kind, &c).issues.into_iter().map(|i| i.code).collect()
    };
    assert!(codes(json!("Bash(ls) x"), "allow").contains(&"MALFORMED_RULE".to_string()));
    assert!(codes(json!("Read(./foo"), "deny").contains(&"MALFORMED_RULE".to_string()));
    assert!(codes(json!("Bash()"), "allow").contains(&"MALFORMED_RULE".to_string()));
    assert!(codes(json!(""), "allow").contains(&"MALFORMED_RULE".to_string()));
    assert!(codes(json!(42), "allow").contains(&"MALFORMED_RULE".to_string()));
    assert!(codes(json!("mcp__srv__tool(x)"), "allow").contains(&"MCP_RULE_WITH_PARENS".to_string()));
    assert!(codes(json!("Bsh"), "deny").contains(&"UNKNOWN_TOOL".to_string()));
    assert!(codes(json!("TotallyNewTool"), "allow").contains(&"UNKNOWN_TOOL".to_string()));
    assert!(codes(json!("*"), "allow").contains(&"RULE_IGNORED".to_string()));
    assert!(codes(json!("mcp__*"), "allow").contains(&"RULE_IGNORED".to_string()));
    assert!(parse_permission_rule(&json!("*"), "deny", &c).issues.iter().all(|i| i.severity != "error"));
    assert!(codes(json!("Stop Task"), "deny").contains(&"UNKNOWN_TOOL".to_string()));
}

#[test]
fn permission_lists_report_indexed_paths_and_duplicates() {
    let c = Catalog::load();
    let res = v(
        &c,
        &json!({"permissions": {
            "allow": ["Bash(npm run *)", "Bash(ls) x", "mcp__srv__tool(x)"],
            "deny": ["Bsh", "Bash(npm run *)", "Bash(npm run *)"]
        }}),
        "user",
    );
    assert!(!res.ok);
    assert!(by_code(&res, "MALFORMED_RULE").iter().any(|i| i.path == "permissions.allow[1]"));
    assert!(by_code(&res, "MCP_RULE_WITH_PARENS").iter().any(|i| i.path == "permissions.allow[2]"));
    assert!(by_code(&res, "UNKNOWN_TOOL").iter().any(|i| i.path == "permissions.deny[0]"));
    assert!(by_code(&res, "DUPLICATE_RULE").iter().any(|i| i.path == "permissions.deny[2]"));
}

#[test]
fn env_block_validates_names_values_hints_and_scopes() {
    let c = Catalog::load();
    let ok = v(&c, &json!({"env": {"API_TIMEOUT_MS": "1200000", "CLAUDE_CODE_EFFORT_LEVEL": "high", "DISABLE_AUTO_COMPACT": "1"}}), "project");
    assert!(ok.ok && ok.issues.is_empty(), "{:?}", ok.issues);

    let res = v(
        &c,
        &json!({"env": {
            "1BAD": "x", "API_TIMEOUT_MS": 5000, "MCP_TIMEOUT": "soon", "DISABLE_AUTO_COMPACT": "maybe", "PATH": "/bin"
        }}),
        "user",
    );
    assert!(by_code(&res, "ENV_NAME_INVALID").iter().any(|i| i.path == "env.1BAD"));
    assert!(by_code(&res, "ENV_VALUE_TYPE").iter().any(|i| i.path == "env.API_TIMEOUT_MS"));
    assert!(by_code(&res, "ENV_VALUE_HINT").iter().any(|i| i.path == "env.MCP_TIMEOUT"));
    assert!(by_code(&res, "ENV_VALUE_HINT").iter().any(|i| i.path == "env.DISABLE_AUTO_COMPACT"));

    let proj = v(
        &c,
        &json!({"env": {
            "OTEL_EXPORTER_OTLP_ENDPOINT": "https://collector.example.com",
            "OTEL_LOGS_EXPORTER": "none",
            "CLAUDE_AX_SCREEN_READER": "1",
            "CLAUDE_CODE_MESSAGING_TOKEN": "secret"
        }}),
        "project",
    );
    assert!(by_code(&proj, "ENV_IGNORED_IN_PROJECT").iter().any(|i| i.path == "env.OTEL_EXPORTER_OTLP_ENDPOINT"));
    assert!(by_code(&proj, "ENV_IGNORED_IN_PROJECT").iter().any(|i| i.path == "env.CLAUDE_AX_SCREEN_READER"));
    assert!(!by_code(&proj, "ENV_IGNORED_IN_PROJECT").iter().any(|i| i.path == "env.OTEL_LOGS_EXPORTER"));
    assert!(by_code(&proj, "ENV_IGNORED_EVERYWHERE").iter().any(|i| i.path == "env.CLAUDE_CODE_MESSAGING_TOKEN"));
    let user = v(&c, &json!({"env": {"OTEL_EXPORTER_OTLP_ENDPOINT": "https://collector.example.com"}}), "user");
    assert!(by_code(&user, "ENV_IGNORED_IN_PROJECT").is_empty());
}

#[test]
fn hooks_validate_events_matchers_types_and_fields() {
    let c = Catalog::load();
    let valid = v(
        &c,
        &json!({"hooks": {
            "PreToolUse": [
                {"matcher": "Bash", "hooks": [{"type": "command", "command": "echo hi", "timeout": 10, "onFailure": "continue"}]},
                {"matcher": "Edit|Write", "hooks": [{"type": "http", "url": "https://hooks.example.com/x", "headers": {"Authorization": "Bearer $TOKEN"}, "allowedEnvVars": ["TOKEN"]}]},
                {"hooks": [{"type": "mcp_tool", "server": "db", "tool": "scan", "input": {"file": "${tool_input.file_path}"}}]},
                {"matcher": "WebFetch", "hooks": [{"type": "prompt", "prompt": "Is this ok? $ARGUMENTS", "continueOnBlock": true}]},
                {"matcher": "Bash", "hooks": [{"type": "agent", "prompt": "Verify", "model": "sonnet"}]}
            ],
            "Stop": [{"hooks": [{"type": "prompt", "prompt": "All done? $ARGUMENTS"}]}],
            "Setup": [{"hooks": [{"type": "command", "command": "npm ci"}]}]
        }}),
        "user",
    );
    assert!(valid.ok, "{:?}", valid.errors);
    assert!(valid.issues.is_empty(), "{:?}", valid.issues);

    let bad = v(
        &c,
        &json!({"hooks": {
            "NotAnEvent": [],
            "Stop": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "echo done"}]}],
            "Setup": [{"hooks": [{"type": "http", "url": "https://example.com/hook"}]}],
            "PreToolUse": [
                {"matcher": "Bash", "hooks": [{"type": "command"}, {"type": "http", "url": "ftp://bad"}, {"type": "mcp_tool", "server": "db"}]},
                {"hooks": [{"type": "bogus", "command": "x"}]},
                {"matcher": "[unclosed", "hooks": [{"type": "command", "command": "x"}]}
            ],
            "SessionEnd": [{"hooks": [{"type": "prompt", "prompt": "x"}, {"type": "agent", "prompt": "x"}, {"type": "command", "command": "x", "if": "Bash(ls"}]}],
            "UserPromptSubmit": [{"hooks": [{"type": "command", "command": "x", "if": "Bash(ls)"}]}]
        }}),
        "user",
    );
    assert!(!bad.ok);
    assert!(by_code(&bad, "UNKNOWN_EVENT").iter().any(|i| i.path == "hooks.NotAnEvent"));
    assert!(by_code(&bad, "MATCHER_IGNORED").iter().any(|i| i.path == "hooks.Stop[0].matcher"));
    assert!(by_code(&bad, "HOOK_TYPE_NOT_SUPPORTED").iter().any(|i| i.path == "hooks.Setup[0].hooks[0].type"));
    assert!(by_code(&bad, "HOOK_FIELD_REQUIRED").iter().any(|i| i.path == "hooks.PreToolUse[0].hooks[0].command"));
    assert!(by_code(&bad, "HOOK_FIELD_INVALID").iter().any(|i| i.path == "hooks.PreToolUse[0].hooks[1].url"));
    assert!(by_code(&bad, "HOOK_FIELD_REQUIRED").iter().any(|i| i.path == "hooks.PreToolUse[0].hooks[2].tool"));
    assert!(by_code(&bad, "HOOK_FIELD_INVALID").iter().any(|i| i.path == "hooks.PreToolUse[1].hooks[0].type"));
    assert!(by_code(&bad, "INVALID_MATCHER").iter().any(|i| i.path == "hooks.PreToolUse[2].matcher"));
    assert!(by_code(&bad, "HOOK_TYPE_NOT_SUPPORTED").iter().any(|i| i.path == "hooks.SessionEnd[0].hooks[0].type"));
    assert!(by_code(&bad, "HOOK_FIELD_INVALID").iter().any(|i| i.path == "hooks.SessionEnd[0].hooks[2].if"));
    assert!(by_code(&bad, "HOOK_IF_NEVER_RUNS").iter().any(|i| i.path == "hooks.UserPromptSubmit[0].hooks[0].if"));
}

#[test]
fn composite_settings_validated_field_by_field() {
    let c = Catalog::load();
    let ok = v(
        &c,
        &json!({
            "statusLine": {"type": "command", "command": "~/.claude/statusline.sh", "padding": 2, "refreshInterval": 5, "hideVimModeIndicator": true},
            "spinnerVerbs": {"mode": "append", "verbs": ["Crunching", "Brewing"]},
            "voice": {"enabled": true, "mode": "hold", "autoSubmit": false},
            "worktree": {"baseRef": "fresh", "bgIsolation": "worktree", "symlinkDirectories": ["node_modules"]}
        }),
        "user",
    );
    assert!(ok.ok, "{:?}", ok.errors);

    let bad = v(
        &c,
        &json!({
            "statusLine": {"type": "webhook", "command": "", "padding": -1, "refreshInterval": 0, "bogus": 1},
            "spinnerVerbs": {"mode": "merge", "verbs": []},
            "voice": {"enabled": "yes", "mode": "push"},
            "fileSuggestion": {"type": "script", "command": ""}
        }),
        "user",
    );
    assert!(!bad.ok);
    let has = |code: &str, path: &str| by_code(&bad, code).iter().any(|i| i.path == path);
    assert!(has("INVALID_ENUM", "statusLine.type"));
    assert!(has("FIELD_REQUIRED", "statusLine.command"));
    assert!(has("OUT_OF_RANGE", "statusLine.padding"));
    assert!(has("OUT_OF_RANGE", "statusLine.refreshInterval"));
    assert!(has("UNKNOWN_FIELD", "statusLine.bogus"));
    assert!(has("INVALID_ENUM", "spinnerVerbs.mode"));
    assert!(has("INVALID_TYPE", "voice.enabled"));
    assert!(has("INVALID_ENUM", "voice.mode"));
}

#[test]
fn json_schema_supplies_deep_validation() {
    let c = Catalog::load();
    let res = v(&c, &json!({"sandbox": {"network": {"httpProxyPort": 70000}}}), "user");
    assert!(!res.ok);
    assert!(res.errors.iter().any(|i| i.path == "sandbox.network.httpProxyPort"), "{:?}", res.errors);
    let unknown = v(&c, &json!({"statusLine": {"type": "command", "command": "x", "bogusField": 1}}), "user");
    assert!(unknown.ok);
    assert!(unknown.warnings.iter().any(|i| i.code == "UNKNOWN_FIELD" || i.code == "UNKNOWN_KEY"));
    let bad_market = v(&c, &json!({"extraKnownMarketplaces": {"team": {"source": {"source": "url"}}}}), "user");
    assert!(!bad_market.ok);
    assert!(bad_market.errors.iter().any(|i| i.path.contains("extraKnownMarketplaces.team.source")), "{:?}", bad_market.errors);
}

#[test]
fn cross_setting_conflicts_reported_as_warnings() {
    let c = Catalog::load();
    let res = v(
        &c,
        &json!({
            "permissions": {"defaultMode": "bypassPermissions", "disableBypassPermissionsMode": "disable"},
            "effortLevel": "xhigh",
            "maxEffortLevel": "medium",
            "disableAutoMode": "disable"
        }),
        "user",
    );
    assert!(res.ok);
    let conflicts = by_code(&res, "CONFLICT");
    assert!(conflicts.iter().any(|i| i.message.contains("bypassPermissions")));
    assert!(conflicts.iter().any(|i| i.message.contains("maxEffortLevel")));
    assert!(conflicts.len() >= 2);
    let auto = v(&c, &json!({"permissions": {"defaultMode": "auto"}, "disableAutoMode": "disable"}), "user");
    assert!(by_code(&auto, "CONFLICT").iter().any(|i| i.message.contains("auto")));
    let capped = v(&c, &json!({"effortLevel": "xhigh", "maxEffortLevel": "xhigh"}), "user");
    assert!(by_code(&capped, "CONFLICT").is_empty());
}

#[test]
fn result_exposes_by_path_and_sorted_severities() {
    let c = Catalog::load();
    let res = v(&c, &json!({"model": 1, "futureKey": true}), "user");
    assert!(!res.ok);
    assert!(res.by_path.contains_key("model"));
    assert_eq!(res.by_path["futureKey"][0].severity, "warning");
    assert_eq!(res.issues[0].severity, "error");
    assert_eq!(res.errors.len(), 1);
    assert_eq!(res.warnings.len(), 1);
    assert_eq!(res.infos.len(), 0);
}

#[test]
fn mcp_config_transports_and_errors() {
    let c = Catalog::load();
    let res = validate_mcp_config(
        &json!({"mcpServers": {
            "local": {"command": "npx", "args": ["-y", "server"], "env": {"TOKEN": "${TOKEN:-abc}"}},
            "remote": {"type": "http", "url": "https://mcp.example.com/mcp", "headers": {"Authorization": "Bearer x"}, "timeout": 60000, "alwaysLoad": true, "oauth": {"clientId": "id", "callbackPort": 8080, "scopes": "read write"}},
            "legacy": {"type": "sse", "url": "https://api.example.com/sse"},
            "socket": {"type": "ws", "url": "wss://mcp.example.com/socket", "headersHelper": "echo {}"}
        }}),
        &c,
    );
    assert!(res.ok, "{:?}", res.errors);
    assert!(res.issues.is_empty(), "{:?}", res.issues);

    let bad = validate_mcp_config(
        &json!({
            "mcpServers": {
                "bad.name": {"command": ""},
                "remote": {"type": "http", "url": "wss://example.com", "timeout": 500, "oauth": {"authServerMetadataUrl": "http://insecure", "callbackPort": 70000}},
                "ws1": {"type": "ws", "url": "ws://localhost:9000", "oauth": {"clientId": "x"}},
                "wrong": {"type": "grpc", "url": "https://x"},
                "empty": {},
                "notobj": "nope"
            },
            "extra": true
        }),
        &c,
    );
    assert!(!bad.ok);
    let has = |code: &str, path: &str| by_code(&bad, code).iter().any(|i| i.path == path);
    assert!(has("MCP_NAME_INVALID", "mcpServers.bad.name"));
    assert!(has("MCP_FIELD_REQUIRED", "mcpServers.bad.name.command"));
    assert!(has("MCP_FIELD_INVALID", "mcpServers.remote.url"));
    assert!(has("MCP_FIELD_RANGE", "mcpServers.remote.timeout"));
    assert!(has("MCP_FIELD_INVALID", "mcpServers.remote.oauth.authServerMetadataUrl"));
    assert!(has("MCP_FIELD_RANGE", "mcpServers.remote.oauth.callbackPort"));
    assert!(has("MCP_OAUTH_UNSUPPORTED", "mcpServers.ws1.oauth"));
    assert!(has("MCP_TYPE_INVALID", "mcpServers.wrong.type"));
    assert!(has("MCP_TRANSPORT_INVALID", "mcpServers.empty"));
    assert!(has("MCP_SERVER_INVALID", "mcpServers.notobj"));
    assert!(has("UNKNOWN_KEY", "extra"));

    assert!(!validate_mcp_config(&json!(null), &c).ok);
    assert!(validate_mcp_config(&json!({}), &c).errors.iter().any(|i| i.code == "MCP_ROOT"));
    assert!(validate_mcp_config(&json!({"mcpServers": []}), &c).errors.iter().any(|i| i.code == "MCP_ROOT"));
    assert!(validate_mcp_config(&json!({"mcpServers": {}}), &c).ok);
    let extra = validate_mcp_config(&json!({"mcpServers": {"a": {"type": "http", "url": "https://x.example/mcp", "mystery": 1}}}), &c);
    assert!(by_code(&extra, "UNKNOWN_FIELD").iter().any(|i| i.path == "mcpServers.a.mystery"));
}

#[test]
fn keybindings_contexts_chords_commands_and_errors() {
    let c = Catalog::load();
    let res = validate_keybindings(
        &json!({
            "$schema": "https://www.schemastore.org/claude-code-keybindings.json",
            "bindings": [
                {"context": "Chat", "bindings": {"ctrl+e": "chat:externalEditor", "ctrl+s": null, "ctrl+k ctrl+s": "command:compact", "shift+tab": "chat:cycleMode"}},
                {"context": "PermissionPrompt", "bindings": {"ctrl+x y": "permissionPrompt:allowBlocked"}},
                {"context": "Pane", "bindings": {"ctrl+x left": "pane:scrollUp"}}
            ]
        }),
        &c,
    );
    assert!(res.ok, "{:?}", res.errors);
    assert!(by_code(&res, "UNKNOWN_ACTION").is_empty(), "{:?}", res.warnings);

    let bad = validate_keybindings(
        &json!({
            "bindings": [
                {"context": "Nowhere", "bindings": {"ctrl+k": "chat:submit"}},
                {"context": "Chat", "bindings": {"ctrl+": "chat:submit", "hyper+k": "not:real", "ctrl+a": "chat:submit", "ctrl+b": "chat:mystery", "escape": null}},
                {"context": "Chat", "bindings": {"ctrl+a": "command:my-cmd"}},
                "not-a-block"
            ],
            "bogus": 1
        }),
        &c,
    );
    assert!(!bad.ok);
    let has = |code: &str, path: &str| by_code(&bad, code).iter().any(|i| i.path == path);
    assert!(has("UNKNOWN_CONTEXT", "bindings[0].context"));
    assert!(has("INVALID_KEYSTROKE", "bindings[1].bindings.ctrl+"));
    assert!(has("INVALID_KEYSTROKE", "bindings[1].bindings.hyper+k"));
    assert!(has("DUPLICATE_BINDING", "bindings[2].bindings.ctrl+a"));
    assert!(has("UNKNOWN_ACTION", "bindings[1].bindings.ctrl+b"));
    assert!(has("INVALID_BLOCK", "bindings[3]"));
    assert!(has("UNKNOWN_KEY", "bogus"));
    assert!(!validate_keybindings(&json!({"bindings": "nope"}), &c).ok);
}

#[test]
fn every_documented_settings_example_validates_cleanly() {
    let c = Catalog::load();
    let mut checked = 0;
    for key in &c.order {
        let entry = &c.keys[key];
        let example = match entry.get("example") {
            Some(e) if !e.is_null() => e,
            _ => continue,
        };
        let scopes = c.entry_scopes(entry);
        let scope = if scopes.first().map(|s| s == "global").unwrap_or(false) { "global" } else { "managed" };
        let res = validate_settings(example, scope, &c, true);
        assert!(res.errors.is_empty(), "{key}: {:?}", res.errors);
        let unexpected: Vec<_> = res.warnings.iter().filter(|w| w.code != "SCOPE_NOT_ALLOWED").collect();
        assert!(unexpected.is_empty(), "{key}: {:?}", unexpected);
        checked += 1;
    }
    assert!(checked >= 250, "checked={checked}");
}

#[test]
fn built_in_templates_validate_without_issues() {
    let c = Catalog::load();
    assert!(c.template_list.len() >= 4);
    for t in &c.template_list {
        let id = t["id"].as_str().unwrap_or("");
        assert!(!id.is_empty());
        let res = validate_settings(&t["settings"], "user", &c, true);
        assert!(res.errors.is_empty(), "{id}: {:?}", res.errors);
        assert!(res.warnings.is_empty(), "{id}: {:?}", res.warnings);
    }
}
