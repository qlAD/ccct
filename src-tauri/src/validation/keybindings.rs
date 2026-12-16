use crate::catalog::Catalog;
use crate::models::{Issue, ValidationResult};
use crate::validation::make_result;
use regex::Regex;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

const KEYBINDINGS_DOC_URL: &str = "https://code.claude.com/docs/en/keybindings";
static COMMAND_ACTION_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^command:[a-zA-Z0-9:\-_]+$").unwrap());
static FUNCTION_KEY_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^f(?:[1-9]|1[0-2])$").unwrap());
static WHITESPACE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());

fn catalog_string_list(catalog: &Catalog, field: &str, defaults: &[&str]) -> HashSet<String> {
    let arr = catalog.keybindings.get(field).and_then(|v| v.as_array());
    match arr {
        Some(list) => list.iter().filter_map(|v| v.as_str().map(|s| s.to_lowercase())).collect(),
        None => defaults.iter().map(|s| s.to_string()).collect(),
    }
}

/// Validate a single keystroke or chord string (e.g. "ctrl+k", "ctrl+x ctrl+s", "escape").
pub fn validate_keystroke(keystroke: &str, catalog: &Catalog) -> Option<String> {
    if keystroke.trim().is_empty() {
        return Some("按键不能为空。".to_string());
    }
    if keystroke != keystroke.trim() {
        return Some("按键首尾不能有空白。".to_string());
    }
    let modifiers = catalog_string_list(catalog, "modifiers", &["ctrl", "shift", "alt", "meta", "cmd"]);
    let special = catalog_string_list(catalog, "specialKeys", &["escape", "enter", "tab", "space", "up", "down", "left", "right"]);
    let strokes: Vec<&str> = WHITESPACE_RE.split(keystroke).collect();
    if strokes.len() > 4 {
        return Some("和弦最多由 4 个按键组成。".to_string());
    }
    for stroke in strokes {
        if stroke.is_empty() {
            return Some("按键格式无效。".to_string());
        }
        let parts: Vec<&str> = stroke.split('+').collect();
        if parts.iter().any(|p| p.is_empty()) {
            return Some(format!("按键 \"{stroke}\" 格式无效（检查 \"+\" 两侧）。"));
        }
        let raw_key = parts[parts.len() - 1];
        let mods: Vec<String> = parts[..parts.len() - 1].iter().map(|m| m.to_lowercase()).collect();
        let mut seen: HashSet<String> = HashSet::new();
        for m in &mods {
            if !modifiers.contains(m) {
                return Some(format!("未知修饰键 \"{m}\"。可用修饰键：ctrl、shift、alt/meta、cmd。"));
            }
            if !seen.insert(m.clone()) {
                return Some(format!("修饰键 \"{m}\" 重复。"));
            }
        }
        let key = raw_key.to_lowercase();
        let is_single_char = raw_key.chars().count() == 1 && !raw_key.chars().any(|c| c.is_whitespace());
        let is_special = special.contains(&key) || FUNCTION_KEY_RE.is_match(&key);
        if !is_single_char && !is_special {
            return Some(format!("未知按键名 \"{raw_key}\"。单字符键或特殊键（escape、enter、tab、space、方向键等）才有效。"));
        }
    }
    None
}

fn js_value_to_string(v: Option<&Value>) -> String {
    match v {
        None => "undefined".to_string(),
        Some(Value::Null) => "null".to_string(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Array(a)) => a
            .iter()
            .map(|x| match x {
                Value::Null => String::new(),
                other => js_value_to_string(Some(other)),
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(Value::Object(_)) => "[object Object]".to_string(),
    }
}

/// Validate a keybindings.json document.
pub fn validate_keybindings(config: &Value, catalog: &Catalog) -> ValidationResult {
    let mut issues: Vec<Issue> = Vec::new();
    let add = |issues: &mut Vec<Issue>, severity: &str, code: &str, path: &str, message: String, hint: Option<&str>| {
        let mut i = Issue::new(severity, code, path, message).doc_url(KEYBINDINGS_DOC_URL);
        if let Some(h) = hint {
            if !h.is_empty() {
                i.hint = Some(h.to_string());
            }
        }
        issues.push(i);
    };

    let root = match config.as_object() {
        Some(o) => o,
        None => {
            add(
                &mut issues,
                "error",
                "INVALID_TYPE",
                "",
                "keybindings.json 的顶层必须是对象，包含 bindings 数组。".into(),
                Some("例如 { \"bindings\": [{ \"context\": \"Chat\", \"bindings\": { \"ctrl+e\": \"chat:externalEditor\" } }] }。"),
            );
            return make_result(issues, None);
        }
    };

    for key in root.keys() {
        if !["$schema", "$docs", "bindings"].contains(&key.as_str()) {
            add(
                &mut issues,
                "warning",
                "UNKNOWN_KEY",
                key,
                format!("keybindings.json 包含未知顶层字段 \"{key}\"，会被忽略。"),
                Some("可用字段：$schema、$docs、bindings。"),
            );
        }
    }

    let blocks = match root.get("bindings").and_then(|v| v.as_array()) {
        Some(b) => b,
        None => {
            let message = if root.contains_key("bindings") { "bindings 必须是数组。" } else { "缺少 bindings 数组。" };
            add(
                &mut issues,
                "error",
                "INVALID_TYPE",
                "bindings",
                message.into(),
                Some("每个元素为 { \"context\": \"Chat\", \"bindings\": { ... } }。"),
            );
            return make_result(issues, None);
        }
    };

    let context_order: Vec<String> = catalog
        .keybindings
        .get("contexts")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|c| c.get("name").and_then(|n| n.as_str()).map(|s| s.to_string())).collect())
        .unwrap_or_default();
    let context_names: HashSet<String> = context_order.iter().cloned().collect();

    // seenPerContext: context-key -> keystroke -> first path
    let mut seen_per_context: HashMap<String, HashMap<String, String>> = HashMap::new();

    for (bi, block_val) in blocks.iter().enumerate() {
        let b_path = format!("bindings[{bi}]");
        let block = match block_val.as_object() {
            Some(b) => b,
            None => {
                add(
                    &mut issues,
                    "error",
                    "INVALID_BLOCK",
                    &b_path,
                    "键位块必须是对象，包含 context 与 bindings。".into(),
                    Some("例如 { \"context\": \"Chat\", \"bindings\": { \"ctrl+e\": \"chat:externalEditor\" } }。"),
                );
                continue;
            }
        };
        for key in block.keys() {
            if !["context", "bindings"].contains(&key.as_str()) {
                add(
                    &mut issues,
                    "warning",
                    "UNKNOWN_KEY",
                    &format!("{b_path}.{key}"),
                    format!("键位块包含未知字段 \"{key}\"，会被忽略。"),
                    Some("可用字段：context、bindings。"),
                );
            }
        }
        let ctx_val = block.get("context");
        let ctx_ok = ctx_val.and_then(|v| v.as_str()).map(|s| !s.is_empty()).unwrap_or(false);
        if !ctx_ok {
            add(
                &mut issues,
                "error",
                "INVALID_TYPE",
                &format!("{b_path}.context"),
                "context 必须是字符串，例如 \"Chat\" 或 \"Global\"。".into(),
                Some("可用上下文见键位面板的上下文列表。"),
            );
        } else if !context_names.is_empty() {
            let ctx = ctx_val.and_then(|v| v.as_str()).unwrap_or("");
            if !context_names.contains(ctx) {
                add(
                    &mut issues,
                    "error",
                    "UNKNOWN_CONTEXT",
                    &format!("{b_path}.context"),
                    format!("未知上下文 \"{ctx}\"。"),
                    Some(&format!("可用上下文：{}。", context_order.join("、"))),
                );
            }
        }
        let bindings = match block.get("bindings").and_then(|v| v.as_object()) {
            Some(b) => b,
            None => {
                add(
                    &mut issues,
                    "error",
                    "INVALID_TYPE",
                    &format!("{b_path}.bindings"),
                    "bindings 必须是\"按键 → 动作\"的对象，动作可写 null 解除绑定。".into(),
                    Some("例如 { \"ctrl+e\": \"chat:externalEditor\", \"ctrl+s\": null }。"),
                );
                continue;
            }
        };

        let ctx_key = match ctx_val.and_then(|v| v.as_str()) {
            Some(s) => format!("s:{s}"),
            None => "nonstring".to_string(),
        };
        let seen = seen_per_context.entry(ctx_key).or_default();
        let ctx_display = js_value_to_string(ctx_val);

        for (keystroke, action) in bindings {
            let path = format!("{b_path}.bindings.{keystroke}");
            if let Some(err_msg) = validate_keystroke(keystroke, catalog) {
                add(
                    &mut issues,
                    "error",
                    "INVALID_KEYSTROKE",
                    &path,
                    format!("按键 \"{keystroke}\" 不合法：{err_msg}"),
                    Some("示例：ctrl+k、shift+tab、ctrl+x ctrl+s、escape。"),
                );
            }
            if let Some(first_path) = seen.get(keystroke) {
                add(
                    &mut issues,
                    "warning",
                    "DUPLICATE_BINDING",
                    &path,
                    format!("上下文 {ctx_display} 中的按键 \"{keystroke}\" 已在 {first_path} 绑定，后绑定的值会覆盖先前的值。"),
                    Some("合并同一个 context 的键位块，或删除重复按键。"),
                );
            } else {
                seen.insert(keystroke.clone(), path.clone());
            }

            if action.is_null() {
                continue;
            }
            match action.as_str() {
                None => {
                    add(
                        &mut issues,
                        "error",
                        "UNKNOWN_ACTION",
                        &path,
                        "动作必须是字符串，或 null 表示解除默认绑定。".into(),
                        Some("例如 \"chat:submit\"、\"command:compact\" 或 null。"),
                    );
                }
                Some(action_str) => {
                    if action_str.starts_with("command:") {
                        if !COMMAND_ACTION_RE.is_match(action_str) {
                            add(
                                &mut issues,
                                "error",
                                "UNKNOWN_ACTION",
                                &path,
                                format!("命令动作 \"{action_str}\" 格式不合法。"),
                                Some("格式为 command:<命令名>，只允许字母、数字、冒号、连字符和下划线，例如 command:compact。"),
                            );
                        }
                    } else if !catalog.action_ids.contains(action_str) {
                        add(
                            &mut issues,
                            "error",
                            "UNKNOWN_ACTION",
                            &path,
                            format!("未知动作 \"{action_str}\"。"),
                            Some("使用键位面板中的内置动作列表，或使用 command:<name> 绑定斜杠命令。"),
                        );
                    }
                }
            }
        }
    }

    make_result(issues, None)
}
