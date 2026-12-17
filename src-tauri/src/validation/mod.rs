pub mod behavior;
pub mod extensions;
pub mod keybindings;
pub mod mcp;
pub mod instructions;
pub mod schema;

use crate::catalog::Catalog;
use crate::models::Issue;
use regex::Regex;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};

pub use extensions::validate_extension;
pub use instructions::{instruction_scopes, validate_instructions};
pub use keybindings::validate_keys;
pub use mcp::validate_mcp;

pub fn validate_scope(value: &Value, scope: &str, catalog: &Catalog) -> Vec<Issue> {
    if instruction_scopes().contains(&scope) {
        return validate_instructions(value, scope);
    }
    if scope == "keybindings" {
        return validate_keys(value, catalog);
    }
    if crate::locations::is_mcp_scope(scope) {
        // MCP config files use their dedicated validator.
        return validate_mcp(value);
    }
    validate(value, scope, catalog)
}

pub fn validate(config: &Value, scope: &str, catalog: &Catalog) -> Vec<Issue> {
    let mut out: Vec<Issue> = Vec::new();
    schema::verify(config, &catalog.schema, catalog, "", &mut out);
    if !is_object(config) {
        return out;
    }
    let obj = config.as_object().unwrap();
    // Documentation entry metadata checks.
    let mut seen: HashSet<&str> = HashSet::new();
    for entry in &catalog.entries {
        let _ = &mut seen;
        let value = lookup_entry(config, &entry.key);
        let Some(value) = value else { continue };
        let _ = value;
        if !entry.scopes.iter().any(|s| s == scope) {
            let names: Vec<&str> = entry
                .scopes
                .iter()
                .map(|s| match s.as_str() {
                    "user" => "用户",
                    "project" => "项目",
                    "local" => "本地",
                    "managed" => "组织托管",
                    "global" => "全局配置",
                    _ => "未知",
                })
                .collect();
            let note = format!("仅适用于{}，在这里不会生效", names.join("、"));
            if scope == "global" || entry.category == "global" {
                out.push(Issue::error(entry.key.clone(), note));
            } else {
                out.push(Issue::warning(entry.key.clone(), note));
            }
        }
        if entry.deprecated {
            out.push(Issue::warning(entry.key.clone(), "此设置已弃用或移除，请查阅文档确认替代方式"));
        }
    }
    if scope == "global" {
        for key in obj.keys() {
            if !catalog.entry_index.contains_key(key) {
                out.push(Issue::error(key.clone(), "只可编辑文档列出的全局偏好"));
            }
        }
    }
    behavior::validate_behavior(config, scope, catalog, &mut out);
    out
}

pub fn lookup_entry(config: &Value, key: &str) -> Option<Value> {
    let mut cur = config;
    for part in key.split('.') {
        let obj = cur.as_object()?;
        cur = obj.get(part)?;
    }
    Some(cur.clone())
}

// ---------- JS-compatibility helpers shared by validators ----------

pub fn is_object(v: &Value) -> bool {
    v.is_object()
}

pub fn js_truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(true),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

pub fn has(v: &Value, key: &str) -> bool {
    v.as_object().map(|o| o.contains_key(key)).unwrap_or(false)
}

pub fn get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

pub fn get_str<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    get(v, key).and_then(|x| x.as_str())
}

pub fn list(value: &Value) -> Vec<&Value> {
    match value {
        Value::Array(a) => a.iter().collect(),
        _ => Vec::new(),
    }
}

pub fn list_opt(value: Option<&Value>) -> Vec<&Value> {
    value.map(list).unwrap_or_default()
}

pub fn pairs(value: &Value) -> Vec<(String, &Value)> {
    match value.as_object() {
        Some(o) => o.iter().map(|(k, v)| (k.clone(), v)).collect(),
        None => Vec::new(),
    }
}

pub fn pairs_opt(value: Option<&Value>) -> Vec<(String, &Value)> {
    value.map(pairs).unwrap_or_default()
}

pub fn js_string_coerce(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        Value::String(s) => s.clone(),
        Value::Array(a) => a
            .iter()
            .map(|x| {
                if matches!(x, Value::Null) {
                    String::new()
                } else {
                    js_string_coerce(x)
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

pub fn js_strict_equal(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Null, Value::Null) => true,
        (Value::Bool(x), Value::Bool(y)) => x == y,
        (Value::String(x), Value::String(y)) => x == y,
        (Value::Number(x), Value::Number(y)) => match (x.as_f64(), y.as_f64()) {
            (Some(fx), Some(fy)) => fx == fy,
            _ => x.to_string() == y.to_string(),
        },
        _ => false,
    }
}

pub fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

pub fn join(path: &str, key: &str) -> String {
    if path.is_empty() {
        key.to_string()
    } else {
        format!("{path}.{key}")
    }
}

pub fn push_error(out: &mut Vec<Issue>, path: impl Into<String>, message: impl Into<String>) {
    out.push(Issue::error(path, message));
}

pub fn push_warning(out: &mut Vec<Issue>, path: impl Into<String>, message: impl Into<String>) {
    out.push(Issue::warning(path, message));
}

pub fn format_js_number(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        format!("{}", n as i64)
    } else {
        let s = format!("{n}");
        s
    }
}

/// Cache compiled regular expressions; schema validation hits the same handful
/// of patterns for every configured field.
pub fn cached_regex(pattern: &str) -> Option<Regex> {
    static CACHE: OnceLock<Mutex<HashMap<String, Option<Regex>>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(found) = guard.get(pattern) {
        return found.clone();
    }
    let compiled = Regex::new(pattern).ok();
    guard.insert(pattern.to_string(), compiled.clone());
    compiled
}
