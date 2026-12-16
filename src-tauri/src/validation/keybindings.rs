use super::{cached_regex, push_error};
use crate::catalog::Catalog;
use crate::models::Issue;
use serde_json::Value;

const RESERVED: [&str; 7] = ["ctrl+c", "ctrl+d", "ctrl+m", "ctrl+[", "ctrl+i", "ctrl+h", "capslock"];

pub fn validate_keys(value: &Value, catalog: &Catalog) -> Vec<Issue> {
    let mut issues: Vec<Issue> = Vec::new();
    let error = |issues: &mut Vec<Issue>, path: String, message: &str| {
        push_error(issues, path, message);
    };
    let warn = |issues: &mut Vec<Issue>, path: String, message: &str| {
        issues.push(Issue::warning(path, message));
    };
    let Some(obj) = value.as_object() else {
        error(&mut issues, "bindings".into(), "必须包含 bindings 数组");
        return issues;
    };
    let Some(bindings) = obj.get("bindings").and_then(|v| v.as_array()) else {
        error(&mut issues, "bindings".into(), "必须包含 bindings 数组");
        return issues;
    };
    for key in ["$docs", "$schema"] {
        if let Some(v) = obj.get(key) {
            if !v.is_string() {
                error(&mut issues, key.into(), "必须是链接字符串");
            }
        }
    }
    let key_re = cached_regex(r"^(?:(?:ctrl|shift|alt|cmd)\+)*(?:\S|escape|esc|enter|return|tab|space|up|down|left|right|pageup|pagedown|home|end|backspace|delete|wheelup|wheeldown|f\d{1,2})$").unwrap();
    let word_colon = cached_regex(r"^[A-Za-z0-9_]+:[A-Za-z0-9_]+$").unwrap();
    let control_re = cached_regex(r"\bcontrol\+").unwrap();
    let alt_re = cached_regex(r"\b(?:opt|option|meta)\+").unwrap();
    let cmd_re = cached_regex(r"\b(?:command|super|win)\+").unwrap();
    let mut seen: Vec<String> = Vec::new();
    for (index, block) in bindings.iter().enumerate() {
        let path = format!("bindings.{index}");
        let Some(block_obj) = block.as_object() else {
            error(&mut issues, path, "需要上下文对象");
            continue;
        };
        let context = block_obj.get("context");
        let context_str = context.and_then(|v| v.as_str());
        if !context_str.map(|c| catalog.contexts.iter().any(|x| x == c)).unwrap_or(false) {
            error(&mut issues, format!("{path}.context"), "请选择有效的快捷键上下文");
        }
        let Some(actions_map) = block_obj.get("bindings").and_then(|v| v.as_object()) else {
            error(&mut issues, format!("{path}.bindings"), "需要按键与动作的映射对象");
            continue;
        };
        for (key, action) in actions_map {
            let target = format!("{path}.bindings.{key}");
            let norm = key.trim().to_lowercase();
            let norm = control_re.replace_all(&norm, "ctrl+").to_string();
            let norm = alt_re.replace_all(&norm, "alt+").to_string();
            let norm = cmd_re.replace_all(&norm, "cmd+").to_string();
            let invalid = norm.is_empty()
                || norm
                    .split_whitespace()
                    .any(|k| !key_re.is_match(k));
            if invalid {
                error(
                    &mut issues,
                    target.clone(),
                    "无效的按键组合，可使用 ctrl+e 或 ctrl+k ctrl+s",
                );
            }
            if RESERVED.contains(&norm.as_str()) {
                error(&mut issues, target.clone(), "这是 Claude Code 保留的按键");
            }
            let id = format!(
                "{}:{}",
                context_str.unwrap_or("undefined"),
                norm
            );
            if seen.contains(&id) {
                warn(&mut issues, target.clone(), "同一上下文存在重复映射");
            }
            seen.push(id);
            if !action.is_null() {
                let known = action
                    .as_str()
                    .map(|a| catalog.actions.contains(a))
                    .unwrap_or(false);
                if !known {
                    let is_warn = action
                        .as_str()
                        .map(|a| word_colon.is_match(a))
                        .unwrap_or(false);
                    if is_warn {
                        warn(
                            &mut issues,
                            target.clone(),
                            "需要已知动作，或使用 null 解除绑定",
                        );
                    } else {
                        error(
                            &mut issues,
                            target.clone(),
                            "需要已知动作，或使用 null 解除绑定",
                        );
                    }
                }
            }
        }
    }
    issues
}
