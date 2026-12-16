use crate::catalog::Catalog;
use crate::models::Issue;
use crate::validation::permissions::parse_permission_rule;
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

pub const HOOK_TYPES: [&str; 5] = ["command", "http", "mcp_tool", "prompt", "agent"];
const TOOL_EVENTS: [&str; 5] = ["PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionRequest", "PermissionDenied"];
const COMMON_FIELDS: [&str; 5] = ["type", "if", "timeout", "statusMessage", "once"];
const HOOK_DOC_URL: &str = "https://code.claude.com/docs/en/hooks";

static REGEX_META_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[^A-Za-z0-9_\- ,|]").unwrap());

fn type_spec(ty: &str) -> Option<(&'static [&'static str], &'static [&'static str])> {
    match ty {
        "command" => Some((&["command"], &["args", "async", "asyncRewake", "shell", "onFailure"])),
        "http" => Some((&["url"], &["headers", "allowedEnvVars", "onFailure"])),
        "mcp_tool" => Some((&["server", "tool"], &["input", "onFailure"])),
        "prompt" => Some((&["prompt"], &["model", "continueOnBlock"])),
        "agent" => Some((&["prompt"], &["model"])),
        _ => None,
    }
}

fn is_non_empty_string(v: &Value) -> bool {
    v.as_str().map(|s| !s.trim().is_empty()).unwrap_or(false)
}

fn is_http_url(v: &Value) -> bool {
    let s = match v.as_str() {
        Some(s) => s,
        None => return false,
    };
    url::Url::parse(s)
        .map(|u| matches!(u.scheme(), "http" | "https"))
        .unwrap_or(false)
}

fn is_string_map(v: &Value) -> bool {
    v.as_object().map(|o| o.values().all(|x| x.is_string())).unwrap_or(false)
}

fn is_string_array(v: &Value) -> bool {
    v.as_array().map(|a| a.iter().all(|x| x.is_string())).unwrap_or(false)
}

fn uses_regex_matcher(matcher: &str) -> bool {
    REGEX_META_RE.is_match(matcher)
}

fn value_is_missing(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => true,
        Some(Value::String(s)) => s.trim().is_empty(),
        _ => false,
    }
}

/// Validate the `hooks` setting.
pub fn validate_hooks_config(hooks: &Value, catalog: &Catalog) -> Vec<Issue> {
    let mut issues: Vec<Issue> = Vec::new();
    let add = |issues: &mut Vec<Issue>, severity: &str, code: &str, path: &str, message: String, hint: Option<&str>| {
        let mut i = Issue::new(severity, code, path, message).key("hooks").doc_url(HOOK_DOC_URL);
        if let Some(h) = hint {
            i.hint = Some(h.to_string());
        }
        issues.push(i);
    };

    let root = match hooks.as_object() {
        Some(o) => o,
        None => {
            add(
                &mut issues,
                "error",
                "HOOKS_ROOT",
                "hooks",
                "hooks 必须是对象，键为事件名，值为 matcher 组数组。".into(),
                Some("例如 { \"PostToolUse\": [{ \"matcher\": \"Edit|Write\", \"hooks\": [...] }] }。"),
            );
            return issues;
        }
    };

    for (event_name, groups_val) in root {
        let event_path = format!("hooks.{event_name}");
        let meta = catalog.hook_meta(event_name);
        if meta.is_none() {
            add(
                &mut issues,
                "error",
                "UNKNOWN_EVENT",
                &event_path,
                format!("未知的 Hook 事件 \"{event_name}\"。"),
                Some("事件名区分大小写，例如 PreToolUse、PostToolUse、SessionStart、Stop。"),
            );
            continue;
        }
        let meta = meta.unwrap();
        let groups = match groups_val.as_array() {
            Some(g) => g,
            None => {
                add(
                    &mut issues,
                    "error",
                    "HOOK_GROUP_INVALID",
                    &event_path,
                    format!("事件 {event_name} 的值必须是 matcher 组数组。"),
                    Some("即使没有 matcher，也要写成 [{ \"hooks\": [...] }]。"),
                );
                continue;
            }
        };

        for (gi, group_val) in groups.iter().enumerate() {
            let group_path = format!("{event_path}[{gi}]");
            let group = match group_val.as_object() {
                Some(g) => g,
                None => {
                    add(
                        &mut issues,
                        "error",
                        "HOOK_GROUP_INVALID",
                        &group_path,
                        "matcher 组必须是对象。".into(),
                        Some("格式：{ \"matcher\": \"Bash\", \"hooks\": [...] }。"),
                    );
                    continue;
                }
            };
            for key in group.keys() {
                if key != "matcher" && key != "hooks" {
                    add(
                        &mut issues,
                        "warning",
                        "UNKNOWN_FIELD",
                        &format!("{group_path}.{key}"),
                        format!("matcher 组包含未知字段 \"{key}\"，会被忽略。"),
                        Some("可用字段：matcher、hooks。"),
                    );
                }
            }

            if let Some(matcher) = group.get("matcher") {
                let matcher_path = format!("{group_path}.matcher");
                if !matcher.is_string() {
                    add(
                        &mut issues,
                        "error",
                        "HOOK_FIELD_INVALID",
                        &matcher_path,
                        "matcher 必须是字符串。".into(),
                        Some("例如 \"Bash\"、\"Edit|Write\" 或 \"mcp__memory__.*\"。"),
                    );
                } else if meta.get("matcherSupported").and_then(|v| v.as_bool()) == Some(false) {
                    add(
                        &mut issues,
                        "warning",
                        "MATCHER_IGNORED",
                        &matcher_path,
                        format!("事件 {event_name} 不支持 matcher，该过滤条件会被忽略（每次触发都会运行）。"),
                        Some("可以删除 matcher 字段。"),
                    );
                } else {
                    let m = matcher.as_str().unwrap_or("");
                    if uses_regex_matcher(m) {
                        if let Err(err) = Regex::new(m) {
                            add(
                                &mut issues,
                                "warning",
                                "INVALID_MATCHER",
                                &matcher_path,
                                format!("matcher 不是合法的正则表达式：{err}。"),
                                Some("简单名称用 | 分隔，例如 Bash|Edit；正则写法示例 ^Notebook。"),
                            );
                        }
                    }
                }
            }

            let handlers = match group.get("hooks").and_then(|v| v.as_array()) {
                Some(h) if !h.is_empty() => h,
                _ => {
                    add(
                        &mut issues,
                        "error",
                        "HOOK_FIELD_REQUIRED",
                        &format!("{group_path}.hooks"),
                        "matcher 组必须包含至少一个 hook 处理器。".into(),
                        Some("在 hooks 数组中添加 { \"type\": \"command\", \"command\": \"...\" } 等处理器。"),
                    );
                    continue;
                }
            };

            for (hi, handler_val) in handlers.iter().enumerate() {
                let h_path = format!("{group_path}.hooks[{hi}]");
                let handler = match handler_val.as_object() {
                    Some(h) => h,
                    None => {
                        add(
                            &mut issues,
                            "error",
                            "HOOK_HANDLER_INVALID",
                            &h_path,
                            "Hook 处理器必须是对象。".into(),
                            Some("每个处理器至少包含 type 与对应必填字段。"),
                        );
                        continue;
                    }
                };
                let ty_val = handler.get("type");
                let ty = ty_val.and_then(|v| v.as_str());
                let valid_ty = ty.filter(|t| HOOK_TYPES.contains(t));
                if ty_val.is_none() || ty_val.is_some() && !ty_val.unwrap().is_string() || ty.is_some() && valid_ty.is_none() {
                    let type_list = HOOK_TYPES.iter().map(|t| format!("\"{t}\"")).collect::<Vec<_>>().join("、");
                    add(
                        &mut issues,
                        "error",
                        "HOOK_FIELD_INVALID",
                        &format!("{h_path}.type"),
                        format!("Hook 类型必须是 {type_list} 之一。"),
                        Some("处理器类型：command、http、mcp_tool、prompt、agent。"),
                    );
                } else if let Some(t) = valid_ty {
                    let supported: Vec<String> = meta
                        .get("handlerTypes")
                        .and_then(|v| v.as_array())
                        .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
                        .unwrap_or_default();
                    if !supported.is_empty() && !supported.iter().any(|s| s == t) {
                        add(
                            &mut issues,
                            "error",
                            "HOOK_TYPE_NOT_SUPPORTED",
                            &format!("{h_path}.type"),
                            format!("事件 {event_name} 不支持 type \"{t}\" 的 Hook（该处理器会被跳过）。"),
                            Some(&format!("此事件支持的处理器类型：{}。", supported.join("、"))),
                        );
                    }
                }

                let spec = valid_ty.and_then(type_spec);
                let mut allowed_fields: Vec<&str> = COMMON_FIELDS.to_vec();
                if let Some((required, optional)) = spec {
                    allowed_fields.extend_from_slice(required);
                    allowed_fields.extend_from_slice(optional);
                }
                if spec.is_some() {
                    for key in handler.keys() {
                        if !allowed_fields.contains(&key.as_str()) {
                            add(
                                &mut issues,
                                "warning",
                                "UNKNOWN_FIELD",
                                &format!("{h_path}.{key}"),
                                format!("Hook 处理器包含未知字段 \"{key}\"，会被忽略。"),
                                Some(&format!("可用字段：{}。", allowed_fields.join("、"))),
                            );
                        }
                    }
                }

                if let Some((required, _optional)) = spec {
                    for req in required {
                        let val = handler.get(*req);
                        if value_is_missing(val) {
                            add(
                                &mut issues,
                                "error",
                                "HOOK_FIELD_REQUIRED",
                                &format!("{h_path}.{req}"),
                                format!("type \"{t}\" 的 Hook 必须提供非空字段 \"{req}\"。", t = valid_ty.unwrap_or("")),
                                Some(&format!("在处理器对象中添加 \"{req}\"。")),
                            );
                        }
                    }
                }

                // Common fields
                if let Some(if_val) = handler.get("if") {
                    let if_path = format!("{h_path}.if");
                    let valid_str = if_val.as_str().map(|s| !s.trim().is_empty()).unwrap_or(false);
                    if !valid_str {
                        add(
                            &mut issues,
                            "error",
                            "HOOK_FIELD_INVALID",
                            &if_path,
                            "if 必须是权限规则格式的字符串。".into(),
                            Some("例如 \"Bash(git *)\" 或 \"Edit(*.ts)\"。"),
                        );
                    } else {
                        let parsed = parse_permission_rule(if_val, "allow", catalog);
                        if let Some(fatal) = parsed.issues.iter().find(|i| i.severity == "error") {
                            add(
                                &mut issues,
                                "error",
                                "HOOK_FIELD_INVALID",
                                &if_path,
                                format!("if 不是合法的权限规则：{}", fatal.message),
                                Some("例如 \"Bash(git *)\" 或 \"Edit(*.ts)\"。"),
                            );
                        }
                        if !TOOL_EVENTS.contains(&event_name.as_str()) {
                            add(
                                &mut issues,
                                "warning",
                                "HOOK_IF_NEVER_RUNS",
                                &if_path,
                                format!("if 只在工具相关事件（PreToolUse、PostToolUse、PostToolUseFailure、PermissionRequest、PermissionDenied）上求值；在 {event_name} 上该 Hook 永远不会运行。"),
                                Some("把 if 条件移到对应工具的 matcher，或删除 if。"),
                            );
                        }
                    }
                }
                if let Some(tv) = handler.get("timeout") {
                    let ok = tv.as_f64().map(|n| n.is_finite() && n > 0.0).unwrap_or(false);
                    if !ok {
                        add(
                            &mut issues,
                            "error",
                            "HOOK_FIELD_INVALID",
                            &format!("{h_path}.timeout"),
                            "timeout 必须是大于 0 的秒数。".into(),
                            Some("例如 30 表示 30 秒。"),
                        );
                    }
                }
                if let Some(sm) = handler.get("statusMessage") {
                    if !sm.is_string() {
                        add(
                            &mut issues,
                            "error",
                            "HOOK_FIELD_INVALID",
                            &format!("{h_path}.statusMessage"),
                            "statusMessage 必须是字符串。".into(),
                            None,
                        );
                    }
                }
                if let Some(once) = handler.get("once") {
                    if !once.is_boolean() {
                        add(
                            &mut issues,
                            "error",
                            "HOOK_FIELD_INVALID",
                            &format!("{h_path}.once"),
                            "once 必须是布尔值。".into(),
                            None,
                        );
                    }
                }

                if let Some(ty) = valid_ty {
                    let bad = |issues: &mut Vec<Issue>, field: &str, message: &str, hint: Option<&str>| {
                        let mut i = Issue::new("error", "HOOK_FIELD_INVALID", format!("{h_path}.{field}"), message)
                            .key("hooks")
                            .doc_url(HOOK_DOC_URL);
                        if let Some(h) = hint {
                            i.hint = Some(h.to_string());
                        }
                        issues.push(i);
                    };
                    match ty {
                        "command" => {
                            if let Some(v) = handler.get("command") {
                                if !v.is_string() {
                                    bad(&mut issues, "command", "command 必须是字符串。", Some("命令会交给 shell 执行（或与 args 组成 exec 形式）。"));
                                }
                            }
                            if let Some(v) = handler.get("args") {
                                if !is_string_array(v) {
                                    bad(&mut issues, "args", "args 必须是字符串数组。", Some("每个元素是一个参数，不经过 shell 解析。"));
                                }
                            }
                            for flag in ["async", "asyncRewake", "once"] {
                                if let Some(v) = handler.get(flag) {
                                    if !v.is_boolean() {
                                        bad(&mut issues, flag, &format!("{flag} 必须是布尔值。"), None);
                                    }
                                }
                            }
                            if let Some(v) = handler.get("shell") {
                                if !matches!(v.as_str(), Some("bash") | Some("powershell")) {
                                    bad(&mut issues, "shell", "shell 只能是 \"bash\" 或 \"powershell\"。", None);
                                }
                            }
                        }
                        "http" => {
                            if let Some(v) = handler.get("url") {
                                if !is_non_empty_string(v) || !is_http_url(v) {
                                    bad(&mut issues, "url", "url 必须是合法的 http:// 或 https:// 地址。", Some("例如 https://hooks.example.com/pre-tool-use。"));
                                }
                            }
                            if let Some(v) = handler.get("headers") {
                                if !is_string_map(v) {
                                    bad(&mut issues, "headers", "headers 必须是字符串到字符串的映射。", Some("请求头值支持 $VAR 或 ${VAR} 插值。"));
                                }
                            }
                            if let Some(v) = handler.get("allowedEnvVars") {
                                if !is_string_array(v) {
                                    bad(&mut issues, "allowedEnvVars", "allowedEnvVars 必须是环境变量名数组。", Some("只有列出的变量才能插值到 headers 中。"));
                                }
                            }
                        }
                        "mcp_tool" => {
                            if let Some(v) = handler.get("server") {
                                if !is_non_empty_string(v) {
                                    bad(&mut issues, "server", "server 必须是非空字符串。", Some("填写已配置的 MCP 服务器名（插件服务器用 plugin:<name>:<server>）。"));
                                }
                            }
                            if let Some(v) = handler.get("tool") {
                                if !is_non_empty_string(v) {
                                    bad(&mut issues, "tool", "tool 必须是非空字符串。", Some("填写该 MCP 服务器上的工具名。"));
                                }
                            }
                            if let Some(v) = handler.get("input") {
                                if !v.is_object() {
                                    bad(&mut issues, "input", "input 必须是对象，值是工具参数。", Some("字符串值支持 ${path} 形式的占位符。"));
                                }
                            }
                        }
                        "prompt" | "agent" => {
                            if let Some(v) = handler.get("prompt") {
                                if !v.is_string() {
                                    bad(&mut issues, "prompt", "prompt 必须是字符串。", Some("可用 $ARGUMENTS 引用事件输入的 JSON。"));
                                }
                            }
                            if let Some(v) = handler.get("model") {
                                if !v.is_string() {
                                    bad(&mut issues, "model", "model 必须是字符串。", Some("例如 \"sonnet\" 或 \"haiku\"。"));
                                }
                            }
                            if let Some(v) = handler.get("continueOnBlock") {
                                if !v.is_boolean() {
                                    bad(&mut issues, "continueOnBlock", "continueOnBlock 必须是布尔值。", None);
                                }
                            }
                        }
                        _ => {}
                    }
                    if let Some(v) = handler.get("onFailure") {
                        if !matches!(v.as_str(), Some("continue") | Some("block")) {
                            bad(&mut issues, "onFailure", "onFailure 只能是 \"continue\" 或 \"block\"。", Some("block 在 Hook 失败时阻止触发它的动作。"));
                        }
                    }
                }
            }
        }
    }
    issues
}
