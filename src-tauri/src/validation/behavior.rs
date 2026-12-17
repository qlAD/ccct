use super::{
    cached_regex, get, get_str, has, js_truthy, list, list_opt, pairs, pairs_opt,
    push_error, push_warning,
};
use regex::Regex;
use crate::catalog::Catalog;
use crate::models::Issue;
use serde_json::Value;

fn js_regex(pattern: &str, text: &str) -> bool {
    cached_regex(pattern).map(|r| r.is_match(text)).unwrap_or(false)
}

fn valid_pattern(raw: &str) -> bool {
    cached_regex(raw).is_some()
}

fn permission_syntax(rule: &str) -> bool {
    // Equivalent to ^(?:[A-Za-z][\w.-]*|mcp__[\w.*-]+)(?:\((?!\s*\)$)[^\n\r]+\))?$
    let re = cached_regex(r"^(?:[A-Za-z][\w.-]*|mcp__[\w.*-]+)(?:\(([^\n\r]+)\))?$").unwrap();
    let Some(caps) = re.captures(rule) else { return false };
    if let Some(inner) = caps.get(1) {
        if inner.as_str().trim().is_empty() {
            return false;
        }
    }
    true
}

fn validate_permissions(p: &Value, project: bool, fail: &mut Vec<Issue>, warn: &mut Vec<Issue>) {
    let mut rules: Vec<(String, String)> = Vec::new();
    for kind in ["deny", "ask", "allow"] {
        for (i, rule_val) in list_opt(get(p, kind)).into_iter().enumerate() {
            let Some(rule) = rule_val.as_str() else { continue };
            if rule.is_empty() {
                continue;
            }
            let at = format!("permissions.{kind}.{i}");
            if !permission_syntax(rule) {
                push_error(fail, at, "请使用工具名或 Tool(匹配条件)，例如 Read(./src/**)");
            } else {
                let prev_kind = rules.iter().find(|(r, _)| r == rule).map(|(_, k)| k.clone());
                let broad_allow = kind == "allow"
                    && js_regex(r"^(Bash|PowerShell|Write|Edit|Read)(\(\*\))?$", rule);
                if kind == "allow"
                    && rule.starts_with("mcp__")
                    && (rule.contains('(') || rule.split("__").nth(1).unwrap_or("").contains('*'))
                {
                    push_warning(
                        warn,
                        at.clone(),
                        "MCP 允许规则不支持参数条件，通配符只能出现在工具名中",
                    );
                } else if let Some(prev) = &prev_kind {
                    if prev != kind {
                        push_warning(
                            warn,
                            at.clone(),
                            format!("同一条规则还出现在 {prev} 中，将优先使用 {prev}"),
                        );
                    } else if broad_allow {
                        push_warning(warn, at.clone(), "这条规则会自动批准整类操作，请确认访问范围");
                    }
                } else if broad_allow {
                    push_warning(warn, at.clone(), "这条规则会自动批准整类操作，请确认访问范围");
                }
            }
            if !rules.iter().any(|(r, _)| r == rule) {
                rules.push((rule.to_string(), kind.to_string()));
            }
        }
    }
    let default_mode = get_str(p, "defaultMode");
    if project && matches!(default_mode, Some("auto") | Some("bypassPermissions")) {
        push_warning(
            warn,
            "permissions.defaultMode",
            "该模式从项目或本地设置中读取时不生效",
        );
    } else if default_mode == Some("bypassPermissions") {
        push_warning(
            warn,
            "permissions.defaultMode",
            "此模式会跳过常规权限确认，请仅在隔离环境下使用",
        );
    }
    if default_mode == Some("bypassPermissions")
        && get_str(p, "disableBypassPermissionsMode") == Some("disable")
    {
        push_error(
            fail,
            "permissions.defaultMode",
            "已禁止跳过权限检查，请选择其他默认模式",
        );
    }
}

const NON_MATCHING_EVENTS: [&str; 10] = [
    "CwdChanged",
    "UserPromptSubmit",
    "PostToolBatch",
    "Stop",
    "TeammateIdle",
    "TaskCreated",
    "TaskCompleted",
    "WorktreeCreate",
    "WorktreeRemove",
    "MessageDisplay",
];
const MODEL_HOOK_EVENTS: [&str; 12] = [
    "PermissionDenied",
    "PostToolBatch",
    "PostToolUse",
    "PostToolUseFailure",
    "PreToolUse",
    "Stop",
    "SubagentStop",
    "TaskCompleted",
    "TaskCreated",
    "TeammateIdle",
    "UserPromptExpansion",
    "UserPromptSubmit",
];
const IF_EVENTS: [&str; 6] = [
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "PermissionRequest",
    "PermissionDenied",
    "PreSkillShellCommand",
];

fn validate_hooks(config: &Value, fail: &mut Vec<Issue>, warn: &mut Vec<Issue>) {
    if js_truthy(get(config, "disableAllHooks").unwrap_or(&Value::Null))
        && (has(config, "hooks")
            || has(config, "statusLine")
            || has(config, "fileSuggestion"))
    {
        push_warning(
            warn,
            "disableAllHooks",
            "此设置也会关闭钩子、自定义状态栏和文件补全命令",
        );
    }
    for (event, groups) in pairs_opt(get(config, "hooks")) {
        for (i, group) in list(groups).into_iter().enumerate() {
            let path = format!("hooks.{event}.{i}");
            let matcher = get(group, "matcher");
            if event == "FileChanged" {
                let ok = matcher
                    .and_then(|m| m.as_str())
                    .map(|m| !m.trim().is_empty())
                    .unwrap_or(false);
                if !ok {
                    push_error(
                        fail,
                        format!("{path}.matcher"),
                        "文件变更事件需要指定要监听的文件名",
                    );
                }
            } else if matcher.map(js_truthy).unwrap_or(false)
                && NON_MATCHING_EVENTS.contains(&event.as_str())
            {
                push_warning(
                    warn,
                    format!("{path}.matcher"),
                    "此事件不支持匹配条件，Claude Code 会忽略 matcher",
                );
            } else if let Some(m) = matcher.and_then(|m| m.as_str()) {
                if m != "*" && !valid_pattern(m) {
                    push_error(fail, format!("{path}.matcher"), "无效的事件匹配表达式");
                }
            }
            for (j, hook) in list_opt(get(group, "hooks")).into_iter().enumerate() {
                let at = format!("{path}.hooks.{j}");
                let ty = get_str(hook, "type");
                if (event == "Setup" && ty != Some("command"))
                    || (event == "SessionStart" && !matches!(ty, Some("command") | Some("mcp_tool")))
                    || (matches!(ty, Some("agent") | Some("prompt"))
                        && !MODEL_HOOK_EVENTS.contains(&event.as_str())
                        && !(event == "PermissionRequest" && ty == Some("prompt")))
                {
                    push_warning(
                        warn,
                        format!("{at}.type"),
                        "此事件不支持当前钩子类型，运行时将跳过",
                    );
                }
                if event == "SessionStart" && ty == Some("mcp_tool") {
                    push_warning(
                        warn,
                        format!("{at}.type"),
                        "启动时 MCP 尚未连接，只有之后重新触发的会话开始事件可用",
                    );
                }
                if let Some(cond) = get_str(hook, "if") {
                    if !permission_syntax(cond) {
                        push_error(fail, format!("{at}.if"), "钩子条件必须是一条工具权限规则");
                    }
                    if !IF_EVENTS.contains(&event.as_str()) {
                        push_warning(
                            warn,
                            format!("{at}.if"),
                            "此事件不支持 if 条件，设置后钩子不会运行",
                        );
                    }
                }
                if get(hook, "args").map(js_truthy).unwrap_or(false)
                    && get(hook, "shell").map(js_truthy).unwrap_or(false)
                {
                    push_warning(warn, format!("{at}.shell"), "指定 args 后，shell 不会生效");
                }
                if event == "Interrupt" {
                    for key in ["async", "asyncRewake"] {
                        if has(hook, key) {
                            push_warning(
                                warn,
                                format!("{at}.{key}"),
                                "Interrupt 事件不支持后台运行设置，将被忽略",
                            );
                        }
                    }
                }
            }
        }
    }
    for (i, entry) in list_opt(get(config, "footerLinksRegexes")).into_iter().enumerate() {
        if let Some(pat) = get_str(entry, "pattern") {
            if !valid_pattern(pat) {
                push_error(
                    fail,
                    format!("footerLinksRegexes.{i}.pattern"),
                    "无效的正则表达式",
                );
            }
        }
    }
}

fn validate_environment(env: &Value, project: bool, warn: &mut Vec<Issue>, catalog: &Catalog) {
    for (key, value) in pairs(env) {
        let at = format!("env.{key}");
        let Some(val) = value.as_str() else { continue };
        if catalog.is_deprecated_env(&key) {
            push_warning(warn, at.clone(), "此环境变量已弃用或移除");
        }
        if js_regex(r"^(?:CLAUDE_CODE_(?:REMOTE|ACCOUNT_UUID|MESSAGING_(?:SOCKET|TOKEN)|PROJECT_DIR_NAME|RESTRICTED|ATTRIBUTION_PROJECT|AUTO_BACKGROUND_WORKER_CHECKIN_SECONDS|BRIDGE_SESSION_ID|CHILD_SESSION|CONNECT_TIMEOUT_MS|ENABLE_AUTO_MODE|ENABLE_OPUS_4_7_FAST_MODE|MAX_SUBAGENTS_PER_SESSION|OPUS_4_6_FAST_MODE_OVERRIDE|REMOTE_SESSION_ID|SESSION_ID|DISABLE_(?:POWERSHELL_CMD_RM_DENY|DANGEROUS_RM_TIMEOUT|SUBSTITUTION_RM_PROMPT|INLINE_SHELL_RM_PROMPT|MOUNTED_DRIVE_RM_PROMPT|ULTRAREVIEW_TRUST_CHECK|UNCHECKED_ACTIONS_ERROR)|STRICT_INLINE_SHELL_RM_PROMPT|EVEN_MORE_DANGEROUSLY_SKIP_PERMISSIONS|WARN_(?:DISK|MEMORY)_FREE_GIB)|CLAUDECODE|CLAUDE_EFFORT|CLAUDE_JOB_DIR|CLAUDE_PID|CLAUDE_SUBAGENT_BG_SHELL_MAX_MS|TASK_MAX_OUTPUT_LENGTH)$", &key) {
            push_warning(warn, at.clone(), "此变量由启动环境提供，写在设置文件中会被忽略");
        } else if project
            && js_regex(
                r"^(CLAUDE_CONFIG_DIR|CLAUDE_AX_.*|HOME|TMPDIR|TMP|TEMP|XDG_.*|SYSTEMROOT|COMSPEC|PROGRAMDATA|LOCALAPPDATA|PATHEXT|PSMODULEPATH|PROGRAMFILES.*|ENABLE_BETA_TRACING_DETAILED|BETA_TRACING_ENDPOINT|ENABLE_ENHANCED_TELEMETRY_BETA|CLAUDE_CODE_(TMPDIR|ENABLE_TELEMETRY|ENHANCED_TELEMETRY_BETA|PROCESS_WRAPPER|SYNC_SKILLS|SYNC_PLUGINS|PLUGIN_CACHE_DIR|PLUGIN_SEED_DIR|OAUTH_(TOKEN|REFRESH_TOKEN|SCOPES)|USER_DIALOG_TIMEOUT_MS|DISABLE_ATTACHMENTS|DISABLE_FILE_MENTIONS|EXPERIMENTAL_CODE_MODE)|OTEL_(EXPORTER_OTLP_.*(ENDPOINT|HEADERS|PROTOCOL|CERTIFICATE|CLIENT_KEY|INSECURE)|EXPORTER_PROMETHEUS_(HOST|PORT)|LOG_(RAW_API_BODIES|USER_PROMPTS|ASSISTANT_RESPONSES|TOOL_CONTENT|TOOL_DETAILS)|(LOGS|METRICS|TRACES)_EXPORTER|RESOURCE_INCLUDE_HOST))$",
                &key.to_uppercase(),
            )
        {
            let disabled = (js_regex(r"^OTEL_(LOGS|METRICS|TRACES)_EXPORTER$", &key) && val == "none")
                || (js_regex(r"^OTEL_LOG_(USER_PROMPTS|TOOL_CONTENT|TOOL_DETAILS)$", &key)
                    && js_regex(r"(?i)^(0|off|false|no)$", val));
            if !disabled {
                push_warning(
                    warn,
                    at.clone(),
                    "项目和本地配置中不支持该值，请使用用户设置或启动环境",
                );
            }
        }
        if !val.is_empty()
            && js_regex(
                r"(?i)(?:TOKEN|PASSWORD|PASSPHRASE|SECRET|API_KEY|PRIVATE_KEY)$",
                &key,
            )
        {
            push_warning(
                warn,
                at.clone(),
                "疑似凭证会以明文保存，请勿提交到共享仓库或公开导出文件",
            );
        }
        if js_regex(
            r"^(CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC|DISABLE_TELEMETRY|DISABLE_ERROR_REPORTING|CLAUDE_CODE_TMUX_TRUECOLOR)$",
            &key,
        ) && js_regex(r"(?i)^(0|off|false|no)$", val)
        {
            push_warning(
                warn,
                at.clone(),
                "任何非空值都会启用此变量，请删除或设为空字符串来关闭",
            );
        }
    }
}

fn validate_managed_mcp(config: &Value, fail: &mut Vec<Issue>, warn: &mut Vec<Issue>) {
    for field in ["allowedMcpServers", "deniedMcpServers"] {
        for (i, entry) in list_opt(get(config, field)).into_iter().enumerate() {
            if pairs(entry).len() != 1 {
                push_error(
                    fail,
                    format!("{field}.{i}"),
                    "每条规则只能包含 serverName、serverCommand、serverUrl 中的一项",
                );
            }
        }
    }
    for (name, content) in pairs_opt(get(config, "managedMcpServers")) {
        let path = format!("managedMcpServers.{name}");
        for prop in ["args", "command", "env", "headersHelper"] {
            if has(content, prop) {
                push_error(fail, format!("{path}.{prop}"), "托管 MCP 服务不支持该字段");
            }
        }
        let bad = cached_regex(r"[\p{Cc}\p{Cf}]|\$\{[^}]*\}").unwrap();
        fn scan(v: &Value, bad: &Regex) -> bool {
            match v {
                Value::String(s) => bad.is_match(s),
                Value::Array(a) => a.iter().any(|x| scan(x, bad)),
                Value::Object(o) => o.iter().any(|(k, x)| bad.is_match(k) || scan(x, bad)),
                _ => false,
            }
        }
        if scan(content, &bad) {
            push_error(
                fail,
                path.clone(),
                "托管服务不能使用环境变量引用、控制字符或不可见格式字符",
            );
        }
    }
    let disabled: Vec<&str> = list_opt(get(config, "disabledMcpjsonServers"))
        .into_iter()
        .filter_map(|v| v.as_str())
        .collect();
    for (i, name) in list_opt(get(config, "enabledMcpjsonServers")).into_iter().enumerate() {
        if let Some(s) = name.as_str() {
            if disabled.contains(&s) {
                push_warning(
                    warn,
                    format!("enabledMcpjsonServers.{i}"),
                    "该服务也在拒绝列表中",
                );
            }
        }
    }
}

fn cidr_range(cidr: &Value, min_prefix: u8) -> Option<(u64, u64)> {
    let cidr = cidr.as_str()?;
    let re = cached_regex(r"^\d{1,3}(\.\d{1,3}){3}/\d{1,2}$").unwrap();
    if !re.is_match(cidr) {
        return None;
    }
    let (address, prefix) = cidr.split_once('/')?;
    let bytes: Vec<&str> = address.split('.').collect();
    let mut nums = Vec::new();
    for b in &bytes {
        let n: u32 = b.parse().ok()?;
        if n > 255 || n.to_string() != *b {
            return None;
        }
        nums.push(n);
    }
    let prefix_num: u32 = prefix.parse().ok()?;
    if prefix_num > 32 || prefix_num < min_prefix as u32 {
        return None;
    }
    let start = nums.iter().fold(0u64, |n, v| n * 256 + *v as u64);
    let length = 1u64 << (32 - prefix_num);
    if start % length != 0 {
        return None;
    }
    Some((start, start + length))
}

fn validate_networks(input: &Option<&Value>, fail: &mut Vec<Issue>) {
    let reserved_cidrs = [
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "127.0.0.0/8",
        "169.254.0.0/16",
        "100.64.0.0/10",
        "198.18.0.0/15",
        "192.0.0.0/24",
        "192.0.2.0/24",
        "198.51.100.0/24",
        "203.0.113.0/24",
        "0.0.0.0/8",
        "192.88.99.0/24",
        "224.0.0.0/4",
    ];
    let reserved: Vec<(u64, u64)> = reserved_cidrs
        .iter()
        .filter_map(|c| cidr_range(&Value::String(c.to_string()), 0))
        .collect();
    let mut assigned: Vec<(u64, u64)> = Vec::new();
    let mut items: Vec<&Value> = Vec::new();
    if let Some(v) = input {
        items = list(v);
    }
    for (i, cidr) in items.into_iter().enumerate() {
        let at = format!("gatewayInternalNetworks.{i}");
        let Some(range) = cidr_range(cidr, 8) else {
            push_error(fail, at, "请填写以网络起始地址开头、前缀长度为 8 至 32 的 IPv4 CIDR");
            continue;
        };
        let overlaps = |a: (u64, u64), b: (u64, u64)| a.0 < b.1 && b.0 < a.1;
        if reserved.iter().any(|r| overlaps(range, *r)) {
            push_error(fail, at, "此地址段与私有、示例或保留地址空间重叠");
        } else if assigned.iter().any(|r| overlaps(range, *r)) {
            push_error(fail, at, "此地址段与前面的地址段重叠");
        }
        assigned.push(range);
    }
}

fn validate_behavior_impl(config: &Value, scope: &str, catalog: &Catalog, fail: &mut Vec<Issue>, warn: &mut Vec<Issue>) {
    let project = scope == "project" || scope == "local";
    let permissions = get(config, "permissions").cloned().unwrap_or(Value::Null);
    validate_permissions(&permissions, project, fail, warn);
    validate_hooks(config, fail, warn);
    if let Some(env) = get(config, "env") {
        validate_environment(env, project, warn, catalog);
    }
    validate_managed_mcp(config, fail, warn);
    for key in ["cc-plugin-agents-md@builtin", "agents-md@builtin"] {
        let mode = get(config, "pluginConfigs")
            .and_then(|v| get(v, key))
            .and_then(|v| get(v, "options"))
            .and_then(|v| get(v, "instructionFiles"));
        if let Some(mode) = mode {
            let ok = mode.as_str().map(|m| {
                ["claude-md-or-agents-md", "claude-md-and-agents-md", "claude-md", "managed-only"]
                    .contains(&m)
            }).unwrap_or(false);
            if !ok {
                push_error(
                    fail,
                    format!("pluginConfigs.{key}.options.instructionFiles"),
                    "请选择有效的指令文件加载方式",
                );
            }
        }
    }
    validate_networks(&get(config, "gatewayInternalNetworks"), fail);
    for (key, rules) in pairs_opt(get(config, "autoMode")) {
        if let Value::Array(arr) = rules {
            if !arr.iter().any(|v| v.as_str() == Some("$defaults")) {
                push_warning(warn, format!("autoMode.{key}"), "省略 $defaults 可能替换内置规则");
            }
        }
    }
    if let Some(model) = get_str(config, "model") {
        let denied = list_opt(get(config, "deniedModels"));
        if denied.iter().any(|v| v.as_str() == Some(model)) {
            push_warning(warn, "model", "默认模型也出现在禁止使用的模型列表中");
        }
    }
    if project {
        if let Some(id) = get(config, "remote").and_then(|r| get_str(r, "defaultEnvironmentId")) {
            if id.starts_with("ccpool_") {
                push_warning(warn, "remote.defaultEnvironmentId", "项目和本地设置不支持自托管的环境 ID");
            }
        }
    }
    if scope != "managed" && has(config, "requireCoworkFullVmSandbox") {
        push_warning(warn, "requireCoworkFullVmSandbox", "仅组织托管配置可设置此项");
    }
    if get_str(config, "disableAutoMode") == Some("disable")
        && get(config, "permissions").and_then(|p| get_str(p, "defaultMode")) == Some("auto")
    {
        push_warning(warn, "permissions.defaultMode", "自动模式已被禁用");
    }
    if let Some(n) = get(config, "bashOutputMaxChars").and_then(|v| v.as_f64()) {
        if get(config, "bashOutputMaxChars").map(|v| v.is_number()).unwrap_or(false)
            && (n < 4000.0 || n > 128000.0)
        {
            push_warning(warn, "bashOutputMaxChars", "实际输出上限会被调整到 4000 至 128000 之间");
        }
    }
    if project {
        let bad = pairs_opt(get(config, "spinnerTipsOverride")).into_iter().any(|(k, v)| {
            k != "tips"
                || list(v).iter().any(|t| !t.is_string())
        });
        if bad {
            push_warning(warn, "spinnerTipsOverride", "项目和本地设置只支持 tips 中的纯文本提示");
        }
    }
    if let Some(oidc) = get(config, "inferenceIdpOidc") {
        if js_truthy(oidc) {
            let issuer_ok = get(oidc, "issuer").map(js_truthy).unwrap_or(false);
            let auth_ok = get(oidc, "authorizationUrl").map(js_truthy).unwrap_or(false);
            let token_ok = get(oidc, "tokenUrl").map(js_truthy).unwrap_or(false);
            if !issuer_ok && !(auth_ok && token_ok) {
                push_error(
                    fail,
                    "inferenceIdpOidc.issuer",
                    "请填写 issuer 或同时填写授权地址和令牌地址",
                );
            }
            if get_str(oidc, "bearerTokenType") == Some("access_token")
                && !get(oidc, "scopes").map(js_truthy).unwrap_or(false)
            {
                push_error(fail, "inferenceIdpOidc.scopes", "使用 access_token 时需要授权范围");
            }
        }
    }
    for (k, path_val) in [
        ("autoMemoryDirectory", get(config, "autoMemoryDirectory")),
        (
            "worktree.location",
            get(config, "worktree").and_then(|w| get(w, "location")),
        ),
    ] {
        if let Some(p) = path_val.and_then(|v| v.as_str()) {
            if !js_regex(r"(?i)^(~?/|[a-z]:[\\/]|\\\\)", p) {
                push_error(fail, k, "请使用绝对路径或以 ~/ 开头的目录");
            }
        }
    }
    if let Some(path) = get(config, "policyHelper").and_then(|v| get_str(v, "path")) {
        if !js_regex(r"(?i)^(/|[a-z]:[\\/]|\\\\)", path)
            || js_regex(r"[\\/]\.\.?([\\/]|$)", path)
        {
            push_error(fail, "policyHelper.path", "请使用不含 . 或 .. 分段的绝对路径");
        }
    }
    for k in ["minimumVersion", "requiredMinimumVersion", "requiredMaximumVersion"] {
        if let Some(s) = get_str(config, k) {
            if !js_regex(r"^\d+\.\d+\.\d+([-+].+)?$", s) {
                push_warning(warn, k, "请使用有效的版本号，例如 2.1.300");
            }
        }
    }
    let tls = get(config, "sandbox")
        .and_then(|s| get(s, "network"))
        .and_then(|n| get(n, "tlsTerminate"));
    let has_tls = |key: &str| tls.map(|t| has(t, key)).unwrap_or(false);
    if has_tls("caCertPath") != has_tls("caKeyPath") {
        push_error(
            fail,
            "sandbox.network.tlsTerminate",
            "自定义证书和密钥需要成对提供",
        );
    }
    let tls_truthy = tls.map(js_truthy).unwrap_or(false);
    let credentials = get(config, "sandbox").and_then(|s| get(s, "credentials"));
    for group in ["envVars", "files"] {
        let items: Vec<&Value> = credentials
            .and_then(|c| get(c, group))
            .map(list)
            .unwrap_or_default();
        for (i, item) in items.into_iter().enumerate() {
            let path = format!("sandbox.credentials.{group}.{i}");
            if get_str(item, "mode") == Some("mask") {
                if project {
                    push_warning(
                        warn,
                        format!("{path}.mode"),
                        "项目和本地设置中的 mask 条目会被忽略",
                    );
                } else if !tls_truthy {
                    push_warning(
                        warn,
                        format!("{path}.mode"),
                        "mask 需要在有效配置中启用 sandbox.network.tlsTerminate",
                    );
                }
            }
            if get(item, "maskClaims").map(js_truthy).unwrap_or(false)
                && !get(item, "decode").map(js_truthy).unwrap_or(false)
            {
                push_error(fail, format!("{path}.maskClaims"), "使用 maskClaims 时请指定 decode");
            }
            if let Some(extract) = get_str(item, "extract") {
                if !valid_pattern(extract) {
                    push_error(fail, format!("{path}.extract"), "无效的提取表达式");
                }
            }
        }
    }
}

pub fn validate_behavior(config: &Value, scope: &str, catalog: &Catalog, out: &mut Vec<Issue>) {
    let mut fail: Vec<Issue> = Vec::new();
    let mut warn: Vec<Issue> = Vec::new();
    validate_behavior_impl(config, scope, catalog, &mut fail, &mut warn);
    out.extend(fail);
    out.extend(warn);
}
