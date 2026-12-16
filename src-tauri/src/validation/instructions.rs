use super::push_warning;
use crate::models::Issue;
use serde_json::Value;

pub fn instruction_scopes() -> [&'static str; 5] {
    ["userMd", "projectMd", "dotMd", "localMd", "managedMd"]
}

pub fn validate_instructions(value: &Value, scope: &str) -> Vec<Issue> {
    let error = |message: &str| vec![Issue::error("content", message)];
    if !instruction_scopes().contains(&scope) {
        return error("未知指令文件范围。");
    }
    let obj = value.as_object();
    let Some(obj) = obj else {
        return error("指令文件只接受一个字符串字段 content。");
    };
    if !obj.contains_key("content") || obj.len() != 1 || !obj.get("content").map(|v| v.is_string()).unwrap_or(false)
    {
        return error("指令文件只接受一个字符串字段 content。");
    }
    let content = obj.get("content").and_then(|v| v.as_str()).unwrap_or("");
    if content.contains('\0') || content.chars().any(|c| (c as u32) >= 0xD800 && (c as u32) <= 0xDFFF) {
        return error("Markdown 包含空字符或不完整的 Unicode 字符，无法无损写入。");
    }
    if content.len() > 2 * 1024 * 1024 {
        return error("指令文件超过 2 MiB。");
    }
    let mut issues = Vec::new();
    // Strip one trailing newline sequence before counting lines (limit 201 like JS split).
    let stripped = if let Some(s) = content.strip_suffix("\r\n") {
        s
    } else if let Some(s) = content.strip_suffix('\n') {
        s
    } else if let Some(s) = content.strip_suffix('\r') {
        s
    } else {
        content
    };
    let mut lines = 1usize;
    let bytes = stripped.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\r' {
            if i + 1 < bytes.len() && bytes[i + 1] == b'\n' {
                i += 2;
            } else {
                i += 1;
            }
            lines += 1;
            if lines > 200 {
                break;
            }
        } else if bytes[i] == b'\n' {
            i += 1;
            lines += 1;
            if lines > 200 {
                break;
            }
        } else {
            i += 1;
        }
    }
    if lines > 200 {
        push_warning(
            &mut issues,
            "content",
            "长指令会占用更多上下文。建议控制在 200 行以内，或拆分到按路径加载的规则中。",
        );
    }
    if scope == "localMd" && !content.is_empty() {
        push_warning(&mut issues, "content", "请将 CLAUDE.local.md 加入 .gitignore，避免提交个人指令。");
    }
    issues
}
