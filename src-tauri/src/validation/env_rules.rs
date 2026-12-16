use crate::catalog::Catalog;
use crate::models::Issue;
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

const ENV_DOC_URL: &str = "https://code.claude.com/docs/en/settings-reference#env";

static ENV_NAME_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Za-z_][A-Za-z0-9_]*$").unwrap());
static NUM_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[-+]?(?:\d[\d_]*\.?[\d_]*|\.\d+)(?:[eE][-+]?\d+)?$").unwrap());
static EXPORTER_SELECTORS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^OTEL_(?:LOGS|METRICS|TRACES)_EXPORTER$").unwrap());
static CONTENT_LOGGING_VARS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^OTEL_LOG_(?:USER_PROMPTS|TOOL_CONTENT|TOOL_DETAILS)$").unwrap());

fn is_truthy_falsy(v: &str) -> bool {
    matches!(v, "1" | "0" | "true" | "false" | "yes" | "no" | "on" | "off")
}

fn is_off_value(v: &str) -> bool {
    matches!(v, "0" | "false" | "off" | "no" | "none" | "")
}

fn is_off_exception(name: &str, value: &str) -> bool {
    let v = value.trim().to_lowercase();
    if EXPORTER_SELECTORS.is_match(name) {
        return v == "none";
    }
    if CONTENT_LOGGING_VARS.is_match(name) {
        return is_off_value(&v);
    }
    false
}

fn js_string(value: &Value) -> String {
    match value {
        Value::Null => "null".to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        Value::String(s) => s.clone(),
        Value::Array(arr) => arr
            .iter()
            .map(|v| match v {
                Value::Null => String::new(),
                other => js_string(other),
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".to_string(),
    }
}

pub fn validate_env_block(env: &Value, scope: &str, catalog: &Catalog) -> Vec<Issue> {
    let mut issues = Vec::new();
    let obj = match env.as_object() {
        Some(o) => o,
        None => return issues,
    };
    let in_project = scope == "project";
    let in_local = scope == "local";

    for (name, value) in obj {
        let path = format!("env.{name}");
        let add = |severity: &str, code: &str, message: String, hint: Option<&str>| -> Issue {
            let mut issue = Issue::new(severity, code, path.clone(), message)
                .key("env")
                .doc_url(ENV_DOC_URL);
            if let Some(h) = hint {
                issue.hint = Some(h.to_string());
            }
            issue
        };

        if !ENV_NAME_RE.is_match(name) {
            issues.push(add(
                "error",
                "ENV_NAME_INVALID",
                format!("环境变量名 \"{name}\" 不合法：需以字母或下划线开头，只包含字母、数字和下划线。"),
                Some("例如 API_TIMEOUT_MS、CLAUDE_CODE_EFFORT_LEVEL。"),
            ));
        }

        let value_str = match value.as_str() {
            Some(s) => s.to_string(),
            None => {
                issues.push(add(
                    "error",
                    "ENV_VALUE_TYPE",
                    format!("环境变量 {name} 的值必须是字符串（settings.json 的 env 块只接受字符串）。"),
                    Some(&format!("请写成 \"{}\"。", js_string(value))),
                ));
                continue;
            }
        };

        let meta = catalog.env_meta(name);
        if let Some(meta) = meta {
            let control = meta.get("control").and_then(|v| v.as_str()).unwrap_or("");
            if control == "number" && !value_str.trim().is_empty() && !NUM_RE.is_match(value_str.trim()) {
                issues.push(add(
                    "warning",
                    "ENV_VALUE_HINT",
                    format!("{name} 期望数字，当前值 \"{value_str}\" 可能被忽略或回退到默认值。"),
                    Some("支持整数、小数、科学计数法（如 2e3）与数字分隔符（如 64_000）。"),
                ));
            }
            if control == "toggle" && !value_str.trim().is_empty() && !is_truthy_falsy(&value_str.trim().to_lowercase()) {
                let presence = meta.get("presenceOnly").and_then(|v| v.as_bool()).unwrap_or(false);
                issues.push(add(
                    "warning",
                    "ENV_VALUE_HINT",
                    format!("{name} 是开关变量，当前值 \"{value_str}\" 不是常见的开/关写法（1/0、true/false、yes/no、on/off）。"),
                    Some(if presence {
                        "该变量只判断是否设置；写 \"1\" 开启、删除或用 \"0\" 关闭。"
                    } else {
                        "写 \"1\" 开启，或写 \"0\" 关闭。"
                    }),
                ));
            }
            if meta.get("anyFileIgnored").and_then(|v| v.as_bool()).unwrap_or(false) {
                issues.push(add(
                    "warning",
                    "ENV_IGNORED_EVERYWHERE",
                    format!("{name} 在 settings.json 的 env 块中会被 Claude Code 忽略（只能由启动环境提供）。"),
                    Some("请改在 shell 启动环境中设置。"),
                ));
            } else if meta.get("projectLocalIgnored").and_then(|v| v.as_bool()).unwrap_or(false) && (in_project || in_local) {
                if !is_off_exception(name, &value_str) {
                    issues.push(add(
                        "warning",
                        "ENV_IGNORED_IN_PROJECT",
                        format!(
                            "{name} 在{} settings 的 env 块中会被忽略，仓库无法控制该变量。",
                            if in_project { "共享项目" } else { "项目本地" }
                        ),
                        Some("请把该变量放到用户 settings、托管 settings 或 shell 环境变量中。"),
                    ));
                }
            }
        }
    }
    issues
}
