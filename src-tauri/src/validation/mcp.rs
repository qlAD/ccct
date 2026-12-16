use super::{cached_regex, get, has, is_object, js_string_coerce, js_truthy, list_opt, pairs_opt, push_error, push_warning};
use crate::models::Issue;
use serde_json::Value;

const RESERVED: [&str; 5] = [
    "workspace",
    "claude-in-chrome",
    "computer-use",
    "Claude Preview",
    "Claude Browser",
];
const TRANSPORTS: [&str; 5] = ["stdio", "http", "streamable-http", "sse", "ws"];

fn nonempty(v: Option<&Value>) -> bool {
    v.and_then(|x| x.as_str()).map(|s| !s.trim().is_empty()).unwrap_or(false)
}

fn valid_endpoint(value: Option<&Value>, protocols: &[&str], expand: bool) -> bool {
    let Some(text) = value.and_then(|v| v.as_str()) else { return false };
    if text.trim().is_empty() {
        return false;
    }
    let variable = cached_regex(r"\$\{[a-zA-Z_][a-zA-Z0-9_]*(?::-[^}]*)?\}").unwrap();
    if variable.is_match(text) {
        if !expand {
            return false;
        }
        let trimmed = text.trim();
        let scheme_re = cached_regex(r"(?i)^[a-z][a-z0-9+.-]*:").unwrap();
        return match scheme_re.find(trimmed) {
            Some(m) => protocols.iter().any(|p| *p == m.as_str().to_lowercase()),
            None => true,
        };
    }
    match url::Url::parse(text) {
        Ok(u) => {
            let scheme = format!("{}:", u.scheme().to_lowercase());
            protocols.iter().any(|p| *p == scheme) && u.host_str().map(|h| !h.is_empty()).unwrap_or(false)
        }
        Err(_) => false,
    }
}

fn is_int(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64().filter(|f| f.is_finite() && f.fract() == 0.0),
        _ => None,
    }
}

pub fn validate_mcp(config: &Value) -> Vec<Issue> {
    let mut issues: Vec<Issue> = Vec::new();
    let error = |issues: &mut Vec<Issue>, path: String, message: &str| {
        push_error(issues, path, message);
    };
    let warning = |issues: &mut Vec<Issue>, path: String, message: &str| {
        push_warning(issues, path, message);
    };
    if !is_object(config) || !get(config, "mcpServers").map(is_object).unwrap_or(false) {
        error(&mut issues, "mcpServers".into(), "MCP 配置须包含对象类型的 mcpServers。");
        return issues;
    }
    for key in config.as_object().unwrap().keys() {
        if key != "mcpServers" && key != "$schema" {
            error(&mut issues, key.clone(), "MCP 配置只支持 mcpServers 和 $schema。");
        }
    }
    if has(config, "$schema") && !nonempty(get(config, "$schema")) {
        error(&mut issues, "$schema".into(), "请输入有效的 Schema 地址。");
    }
    let Some(servers) = get(config, "mcpServers").and_then(|v| v.as_object()) else {
        return issues;
    };
    for (name, server) in servers {
        let base = format!("mcpServers.{name}");
        let warn_space = |issues: &mut Vec<Issue>, field: &str, value: Option<&Value>| {
            if let Some(v) = value.and_then(|x| x.as_str()) {
                if v.trim() != v {
                    warning(
                        issues,
                        format!("{base}.{field}"),
                        "首尾带有空白字符，Claude Code 会原样使用。",
                    );
                }
            }
        };
        let name_ok = cached_regex(r"^[A-Za-z0-9_-]+$").map(|r| r.is_match(name)).unwrap_or(false);
        if !name_ok || RESERVED.contains(&name.as_str()) {
            error(
                &mut issues,
                base.clone(),
                "服务名只允许字母、数字、连字符、下划线，且不能与内置服务重名。",
            );
        }
        if !is_object(server) {
            error(&mut issues, base.clone(), "服务必须是 JSON 对象。");
            continue;
        }
        let ty: Option<&Value> = match get(server, "type") {
            None => None,
            Some(v) if v.is_null() => None,
            Some(v) => Some(v),
        };
        // JS: server.type === undefined ? 'stdio' : server.type. JSON null is not undefined.
        let ty_val: Value = if has(server, "type") {
            get(server, "type").cloned().unwrap_or(Value::Null)
        } else {
            Value::String("stdio".into())
        };
        let _ = ty;
        let ty_str = ty_val.as_str();
        if !ty_str.map(|t| TRANSPORTS.contains(&t)).unwrap_or(false) {
            error(
                &mut issues,
                format!("{base}.type"),
                "可选 stdio、http、streamable-http、sse 或 ws。",
            );
        } else if ty_str == Some("stdio") {
            if has(server, "url") {
                error(
                    &mut issues,
                    format!("{base}.type"),
                    "远程服务须设置 type，省略时默认为 stdio。",
                );
            }
            if !nonempty(get(server, "command")) {
                error(&mut issues, format!("{base}.command"), "请输入要启动的本地命令。");
            }
            warn_space(&mut issues, "command", get(server, "command"));
        } else {
            let ws = ty_str == Some("ws");
            let protocols: &[&str] = if ws { &["ws:", "wss:"] } else { &["http:", "https:"] };
            match get(server, "url") {
                Some(Value::String(s)) if s.is_empty() => {
                    warning(
                        &mut issues,
                        format!("{base}.url"),
                        "空地址是占位符，Claude Code 将跳过连接。",
                    );
                }
                _ => {
                    if !valid_endpoint(get(server, "url"), protocols, true) {
                        error(
                            &mut issues,
                            format!("{base}.url"),
                            if ws {
                                "请输入 ws:// 或 wss:// 地址。"
                            } else {
                                "请输入 http:// 或 https:// 地址。"
                            },
                        );
                    }
                }
            }
            warn_space(&mut issues, "url", get(server, "url"));
        }
        if has(server, "args") {
            match get(server, "args") {
                Some(Value::Array(arr)) if arr.iter().all(|v| v.is_string()) => {
                    for (i, arg) in arr.iter().enumerate() {
                        warn_space(&mut issues, &format!("args.{i}"), Some(arg));
                    }
                }
                _ => error(&mut issues, format!("{base}.args"), "参数须为字符串数组。"),
            }
        }
        for key in ["env", "headers"] {
            if !has(server, key) {
                continue;
            }
            let Some(map) = get(server, key) else { continue };
            if !is_object(map) {
                error(&mut issues, format!("{base}.{key}"), "须为键值对对象。");
            } else {
                for (k, v) in pairs_opt(Some(map)) {
                    if k.trim().is_empty() || !v.is_string() {
                        error(
                            &mut issues,
                            format!("{base}.{key}.{k}"),
                            "键不能为空，值必须是字符串。",
                        );
                    }
                    warn_space(&mut issues, &format!("{key}.{k}"), Some(&Value::String(k.clone())));
                    warn_space(&mut issues, &format!("{key}.{k}"), Some(v));
                }
            }
        }
        if has(server, "timeout") {
            let ok = get(server, "timeout")
                .and_then(is_int)
                .map(|n| n >= 1000.0)
                .unwrap_or(false);
            if !ok {
                error(
                    &mut issues,
                    format!("{base}.timeout"),
                    "超时时间须为不小于 1000 的毫秒整数。",
                );
            }
        }
        for key in ["alwaysLoad", "bareElicitationCapability"] {
            if has(server, key) && !get(server, key).map(|v| v.is_boolean()).unwrap_or(false) {
                error(&mut issues, format!("{base}.{key}"), "须为布尔值。");
            }
        }
        if has(server, "headersHelper") && !nonempty(get(server, "headersHelper")) {
            error(
                &mut issues,
                format!("{base}.headersHelper"),
                "请输入生成请求头的命令。",
            );
        }
        if has(server, "oauth") {
            let auth = get(server, "oauth").unwrap_or(&Value::Null);
            let prefix = format!("{base}.oauth");
            if matches!(ty_str, Some("ws") | Some("stdio")) {
                warning(&mut issues, prefix.clone(), "该传输方式不使用 OAuth。");
            }
            if !is_object(auth) {
                error(&mut issues, prefix, "OAuth 参数应为对象。");
            } else {
                if has(auth, "clientSecret") {
                    error(
                        &mut issues,
                        format!("{prefix}.clientSecret"),
                        "请通过 claude mcp add 的 --client-secret 选项设置密钥。",
                    );
                }
                for key in ["clientId", "scopes"] {
                    if has(auth, key) && !nonempty(get(auth, key)) {
                        error(&mut issues, format!("{prefix}.{key}"), "须为非空字符串。");
                    }
                }
                if has(auth, "authServerMetadataUrl")
                    && !valid_endpoint(get(auth, "authServerMetadataUrl"), &["https:"], false)
                {
                    error(
                        &mut issues,
                        format!("{prefix}.authServerMetadataUrl"),
                        "授权服务器元数据须使用 HTTPS。",
                    );
                }
                if has(auth, "callbackPort") {
                    let ok = get(auth, "callbackPort")
                        .and_then(is_int)
                        .map(|n| (1.0..=65535.0).contains(&n))
                        .unwrap_or(false);
                    if !ok {
                        error(
                            &mut issues,
                            format!("{prefix}.callbackPort"),
                            "回调端口须为 1 到 65535 之间的整数。",
                        );
                    }
                }
            }
        }
    }
    let _ = (js_truthy, js_string_coerce, list_opt);
    issues
}
