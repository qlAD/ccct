use crate::catalog::Catalog;
use crate::models::{Issue, ValidationResult};
use crate::validation::make_result;
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

pub const MCP_TRANSPORTS: [&str; 4] = ["stdio", "http", "sse", "ws"];
const REMOTE_FIELDS: [&str; 7] = ["type", "url", "headers", "headersHelper", "oauth", "timeout", "alwaysLoad"];
const STDIO_FIELDS: [&str; 4] = ["type", "command", "args", "env"];
const OAUTH_FIELDS: [&str; 4] = ["clientId", "callbackPort", "authServerMetadataUrl", "scopes"];
const MCP_DOC_URL: &str = "https://code.claude.com/docs/en/mcp";

static SERVER_NAME_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Za-z0-9_-]+$").unwrap());
static EXPANSION_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\$\{[^}]+\}").unwrap());

fn is_non_empty_string(v: &Value) -> bool {
    v.as_str().map(|s| !s.trim().is_empty()).unwrap_or(false)
}

fn is_string_map(v: &Value) -> bool {
    v.as_object().map(|o| o.values().all(|x| x.is_string())).unwrap_or(false)
}

fn is_string_array(v: &Value) -> bool {
    v.as_array().map(|a| a.iter().all(|x| x.is_string())).unwrap_or(false)
}

fn is_valid_url(v: &Value, allowed_protocols: &[&str]) -> bool {
    match v.as_str() {
        Some(s) => url::Url::parse(s)
            .map(|u| allowed_protocols.contains(&u.scheme()))
            .unwrap_or(false),
        None => false,
    }
}

fn has_unclosed_expansion(v: &Value) -> bool {
    match v.as_str() {
        Some(s) if s.contains("${") => !EXPANSION_RE.is_match(s),
        _ => false,
    }
}

fn check_expansions(value: &Value, path: &str, issues: &mut Vec<Issue>) {
    match value {
        Value::String(_) => {
            if has_unclosed_expansion(value) {
                issues.push(
                    Issue::new(
                        "warning",
                        "MCP_ENV_EXPANSION",
                        path,
                        "环境变量展开语法不完整：应写成 ${VAR} 或 ${VAR:-default}。",
                    )
                    .hint("检查 ${ 与 } 是否成对。")
                    .doc_url(MCP_DOC_URL),
                );
            }
        }
        Value::Array(arr) => {
            for (i, item) in arr.iter().enumerate() {
                check_expansions(item, &format!("{path}[{i}]"), issues);
            }
        }
        Value::Object(obj) => {
            for (k, v) in obj {
                let child = if path.is_empty() { k.clone() } else { format!("{path}.{k}") };
                check_expansions(v, &child, issues);
            }
        }
        _ => {}
    }
}

fn add(
    issues: &mut Vec<Issue>,
    severity: &str,
    code: &str,
    path: &str,
    message: impl Into<String>,
    hint: Option<&str>,
) {
    let mut i = Issue::new(severity, code, path, message).doc_url(MCP_DOC_URL);
    if let Some(h) = hint {
        if !h.is_empty() {
            i.hint = Some(h.to_string());
        }
    }
    issues.push(i);
}

/// Validate a full `.mcp.json`-shaped document (`{ mcpServers: {...} }`).
pub fn validate_mcp_config(config: &Value, _catalog: &Catalog) -> ValidationResult {
    let mut issues: Vec<Issue> = Vec::new();

    let root = match config.as_object() {
        Some(o) => o,
        None => {
            add(
                &mut issues,
                "error",
                "MCP_ROOT",
                "",
                "MCP 配置必须是对象，形如 { \"mcpServers\": { ... } }。",
                None,
            );
            return make_result(issues, None);
        }
    };

    for key in root.keys() {
        if key != "mcpServers" {
            add(
                &mut issues,
                "warning",
                "UNKNOWN_KEY",
                key,
                format!("MCP 文件包含未知的顶层字段 \"{key}\"，Claude Code 会忽略它。"),
                Some("顶层只需要 mcpServers。"),
            );
        }
    }
    let servers_val = match root.get("mcpServers") {
        Some(v) => v,
        None => {
            add(
                &mut issues,
                "error",
                "MCP_ROOT",
                "mcpServers",
                "缺少 mcpServers 对象。",
                Some("写成 { \"mcpServers\": { \"server-name\": { ... } } }。"),
            );
            return make_result(issues, None);
        }
    };
    let servers = match servers_val.as_object() {
        Some(o) => o,
        None => {
            add(
                &mut issues,
                "error",
                "MCP_ROOT",
                "mcpServers",
                "mcpServers 必须是对象（服务器名 → 服务器配置）。",
                None,
            );
            return make_result(issues, None);
        }
    };

    for (name, server_val) in servers {
        let base = format!("mcpServers.{name}");
        if !SERVER_NAME_RE.is_match(name) {
            add(
                &mut issues,
                "warning",
                "MCP_NAME_INVALID",
                &base,
                format!("服务器名 \"{name}\" 含有特殊字符。claude mcp 添加的服务器只允许字母、数字、连字符和下划线。"),
                Some("建议使用 kebab-case 或 snake_case 名称。"),
            );
        }
        let server = match server_val.as_object() {
            Some(s) => s,
            None => {
                add(
                    &mut issues,
                    "error",
                    "MCP_SERVER_INVALID",
                    &base,
                    format!("服务器 \"{name}\" 的配置必须是对象。"),
                    Some("指定 type 与 command/url 等字段。"),
                );
                continue;
            }
        };

        let mut ty: Option<String> = None;
        let mut type_invalid = false;
        if let Some(type_val) = server.get("type") {
            match type_val.as_str() {
                Some(t) if MCP_TRANSPORTS.contains(&t) => ty = Some(t.to_string()),
                _ => {
                    add(
                        &mut issues,
                        "error",
                        "MCP_TYPE_INVALID",
                        &format!("{base}.type"),
                        format!("传输类型必须是 {} 之一。", MCP_TRANSPORTS.iter().map(|t| format!("\"{t}\"")).collect::<Vec<_>>().join("、")),
                        Some("stdio 用于本地进程，http/sse/ws 用于远程服务。"),
                    );
                    type_invalid = true;
                }
            }
        } else if server.contains_key("command") {
            ty = Some("stdio".to_string());
        } else if server.get("url").map(is_non_empty_string).unwrap_or(false) {
            add(
                &mut issues,
                "error",
                "MCP_TRANSPORT_INVALID",
                &base,
                "远程 MCP 服务器缺少 type 字段（必须指定 \"http\"、\"sse\" 或 \"ws\"）。",
                Some("例如 { \"type\": \"http\", \"url\": \"https://...\" }。"),
            );
            type_invalid = true;
        } else {
            add(
                &mut issues,
                "error",
                "MCP_TRANSPORT_INVALID",
                &base,
                "无法判断传输类型：stdio 服务器需要 command，远程服务器需要 type 与 url。",
                None,
            );
            type_invalid = true;
        }

        if type_invalid {
            continue;
        }
        let ty = match ty {
            Some(t) if MCP_TRANSPORTS.contains(&t.as_str()) => t,
            _ => continue,
        };

        if ty == "stdio" {
            for key in server.keys() {
                if !STDIO_FIELDS.contains(&key.as_str()) {
                    add(
                        &mut issues,
                        "warning",
                        "UNKNOWN_FIELD",
                        &format!("{base}.{key}"),
                        format!("stdio 服务器包含未知字段 \"{key}\"，会被忽略。"),
                        Some(&format!("可用字段：{}。", STDIO_FIELDS.join("、"))),
                    );
                }
            }
            if !server.get("command").map(is_non_empty_string).unwrap_or(false) {
                add(
                    &mut issues,
                    "error",
                    "MCP_FIELD_REQUIRED",
                    &format!("{base}.command"),
                    "stdio 服务器必须提供非空的 command。",
                    Some("例如 \"npx\"、\"uvx\" 或脚本绝对路径。"),
                );
            }
            if let Some(args) = server.get("args") {
                if !is_string_array(args) {
                    add(
                        &mut issues,
                        "error",
                        "MCP_FIELD_INVALID",
                        &format!("{base}.args"),
                        "args 必须是字符串数组。",
                        Some("每个数组元素是一个参数。"),
                    );
                }
            }
            if let Some(env) = server.get("env") {
                if !is_string_map(env) {
                    add(
                        &mut issues,
                        "error",
                        "MCP_FIELD_INVALID",
                        &format!("{base}.env"),
                        "env 必须是字符串到字符串的映射。",
                        Some("例如 { \"AIRTABLE_API_KEY\": \"${AIRTABLE_API_KEY}\" }。"),
                    );
                }
            }
            check_expansions(server_val, &base, &mut issues);
            continue;
        }

        // Remote transports: http, sse, ws
        for key in server.keys() {
            if !REMOTE_FIELDS.contains(&key.as_str()) {
                add(
                    &mut issues,
                    "warning",
                    "UNKNOWN_FIELD",
                    &format!("{base}.{key}"),
                    format!("远程服务器包含未知字段 \"{key}\"，会被忽略。"),
                    Some(&format!("可用字段：{}。", REMOTE_FIELDS.join("、"))),
                );
            }
        }

        let allowed_protocols: &[&str] = if ty == "ws" { &["ws", "wss"] } else { &["http", "https"] };
        let url_val = server.get("url");
        if !url_val.map(is_non_empty_string).unwrap_or(false) {
            add(
                &mut issues,
                "error",
                "MCP_FIELD_REQUIRED",
                &format!("{base}.url"),
                "远程 MCP 服务器必须提供非空的 url。",
                Some(if ty == "ws" { "例如 wss://mcp.example.com/socket。" } else { "例如 https://mcp.example.com/mcp。" }),
            );
        } else if !is_valid_url(url_val.unwrap(), allowed_protocols) {
            let list = allowed_protocols.iter().map(|p| format!("{p}:")).collect::<Vec<_>>().join(" / ");
            add(
                &mut issues,
                "error",
                "MCP_FIELD_INVALID",
                &format!("{base}.url"),
                format!("url 必须是合法的 {list} 地址。"),
                Some(if ty == "ws" {
                    "WebSocket 服务器使用 ws:// 或 wss://。"
                } else {
                    "HTTP / SSE 服务器使用 http:// 或 https://。"
                }),
            );
        }
        if let Some(headers) = server.get("headers") {
            if !is_string_map(headers) {
                add(
                    &mut issues,
                    "error",
                    "MCP_FIELD_INVALID",
                    &format!("{base}.headers"),
                    "headers 必须是字符串到字符串的映射。",
                    Some("例如 { \"Authorization\": \"Bearer ${TOKEN}\" }。"),
                );
            }
        }
        if let Some(hh) = server.get("headersHelper") {
            if !is_non_empty_string(hh) {
                add(
                    &mut issues,
                    "error",
                    "MCP_FIELD_INVALID",
                    &format!("{base}.headersHelper"),
                    "headersHelper 必须是非空命令或脚本路径。",
                    Some("连接时运行该命令，并把输出的 JSON 合并进请求头。"),
                );
            }
        }
        if let Some(al) = server.get("alwaysLoad") {
            if !al.is_boolean() {
                add(
                    &mut issues,
                    "error",
                    "MCP_FIELD_INVALID",
                    &format!("{base}.alwaysLoad"),
                    "alwaysLoad 必须是布尔值。",
                    None,
                );
            }
        }
        if let Some(timeout) = server.get("timeout") {
            let path = format!("{base}.timeout");
            match timeout.as_f64() {
                None => add(
                    &mut issues,
                    "error",
                    "MCP_FIELD_INVALID",
                    &path,
                    "timeout 必须是毫秒数。",
                    Some("例如 600000 表示 10 分钟。"),
                ),
                Some(n) if !n.is_finite() => add(
                    &mut issues,
                    "error",
                    "MCP_FIELD_INVALID",
                    &path,
                    "timeout 必须是毫秒数。",
                    Some("例如 600000 表示 10 分钟。"),
                ),
                Some(n) if n.fract() != 0.0 || n < 1000.0 => add(
                    &mut issues,
                    "error",
                    "MCP_FIELD_RANGE",
                    &path,
                    "timeout 必须是不小于 1000 的整数（毫秒）。",
                    Some("文档建议每个服务器至少设为 1000 毫秒。"),
                ),
                _ => {}
            }
        }
        if let Some(oauth_val) = server.get("oauth") {
            let path = format!("{base}.oauth");
            if ty == "ws" {
                add(
                    &mut issues,
                    "warning",
                    "MCP_OAUTH_UNSUPPORTED",
                    &path,
                    "WebSocket 服务器不支持 OAuth 配置（认证仅支持请求头）。",
                    Some("请改用 headers 或 headersHelper 传递令牌，或改用 http 传输。"),
                );
            } else if let Some(oauth) = oauth_val.as_object() {
                for key in oauth.keys() {
                    if !OAUTH_FIELDS.contains(&key.as_str()) {
                        add(
                            &mut issues,
                            "warning",
                            "UNKNOWN_FIELD",
                            &format!("{path}.{key}"),
                            format!("oauth 包含未知字段 \"{key}\"，会被忽略。"),
                            Some(&format!("可用字段：{}。", OAUTH_FIELDS.join("、"))),
                        );
                    }
                }
                if let Some(cid) = oauth.get("clientId") {
                    if !is_non_empty_string(cid) {
                        add(
                            &mut issues,
                            "error",
                            "MCP_FIELD_INVALID",
                            &format!("{path}.clientId"),
                            "oauth.clientId 必须是非空字符串。",
                            None,
                        );
                    }
                }
                if let Some(port) = oauth.get("callbackPort") {
                    let ok = port
                        .as_f64()
                        .map(|p| p.fract() == 0.0 && (1.0..=65535.0).contains(&p))
                        .unwrap_or(false);
                    if !ok {
                        add(
                            &mut issues,
                            "error",
                            "MCP_FIELD_RANGE",
                            &format!("{path}.callbackPort"),
                            "oauth.callbackPort 必须是 1–65535 之间的整数端口。",
                            None,
                        );
                    }
                }
                if let Some(meta_url) = oauth.get("authServerMetadataUrl") {
                    if !is_valid_url(meta_url, &["https"]) {
                        add(
                            &mut issues,
                            "error",
                            "MCP_FIELD_INVALID",
                            &format!("{path}.authServerMetadataUrl"),
                            "oauth.authServerMetadataUrl 必须是合法的 https:// URL。",
                            None,
                        );
                    }
                }
                if let Some(scopes) = oauth.get("scopes") {
                    if !scopes.is_string() {
                        add(
                            &mut issues,
                            "error",
                            "MCP_FIELD_INVALID",
                            &format!("{path}.scopes"),
                            "oauth.scopes 必须是空格分隔的单个字符串。",
                            Some("例如 \"channels:read chat:write\"。"),
                        );
                    }
                }
            } else {
                add(
                    &mut issues,
                    "error",
                    "MCP_FIELD_INVALID",
                    &path,
                    "oauth 必须是对象。",
                    Some("可用字段：clientId、callbackPort、authServerMetadataUrl、scopes。"),
                );
            }
        }
        check_expansions(server_val, &base, &mut issues);
    }

    make_result(issues, None)
}
