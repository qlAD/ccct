use super::{cached_regex, push_error, utf16_len};
use crate::models::Issue;
use serde_json::Value;
use std::collections::HashMap;

const MIB: usize = 1024 * 1024;
const THEME_BASES: [&str; 6] = [
    "dark",
    "light",
    "dark-daltonized",
    "light-daltonized",
    "dark-ansi",
    "light-ansi",
];

struct Frontmatter {
    has: bool,
    issues: Vec<String>,
    data: HashMap<String, String>,
}

fn is_delimiter(line: &str) -> bool {
    line.trim_end_matches([' ', '\t']) == "---"
}

fn scalar_value(rest: &str) -> String {
    if let Some(quote) = rest.chars().next().filter(|c| *c == '"' || *c == '\'') {
        let inner = &rest[quote.len_utf8()..];
        return match inner.find(quote) {
            Some(pos) => inner[..pos].to_string(),
            None => inner.to_string(),
        };
    }
    let without_comment = cached_regex(r"\s+#.*$")
        .map(|re| re.replace(rest, "").to_string())
        .unwrap_or_else(|| rest.to_string());
    without_comment.trim().to_string()
}

/// Parse a small, common subset of YAML frontmatter: top-level `key: value`
/// pairs (including block scalars) with comments, quoted values and nested
/// lines. Mirrors `parseFrontmatter` in server/extensions.mjs.
fn parse_frontmatter(content: &str) -> Frontmatter {
    let lines: Vec<&str> = content
        .split('\n')
        .map(|line| line.strip_suffix('\r').unwrap_or(line))
        .collect();
    let Some(first) = lines.first() else {
        return Frontmatter {
            has: false,
            issues: Vec::new(),
            data: HashMap::new(),
        };
    };
    if !is_delimiter(first) {
        return Frontmatter {
            has: false,
            issues: Vec::new(),
            data: HashMap::new(),
        };
    }
    let end = lines.iter().enumerate().skip(1).find(|(_, line)| is_delimiter(line)).map(|(i, _)| i);
    let Some(end) = end else {
        return Frontmatter {
            has: true,
            issues: vec!["请以单独一行 --- 结束 YAML 文件头".into()],
            data: HashMap::new(),
        };
    };
    let mut issues: Vec<String> = Vec::new();
    let mut data: HashMap<String, String> = HashMap::new();
    let mut current = String::new();
    let mut block_key = String::new();
    let mut block_lines: Vec<String> = Vec::new();
    let flush = |data: &mut HashMap<String, String>,
                 block_key: &mut String,
                 block_lines: &mut Vec<String>| {
        if !block_key.is_empty() {
            data.insert(block_key.clone(), block_lines.join(" ").trim().to_string());
            block_key.clear();
            block_lines.clear();
        }
    };
    for line in &lines[1..end] {
        let leading_spaces = line.bytes().take_while(|b| *b == b' ').count();
        if line.as_bytes().get(leading_spaces) == Some(&b'\t') {
            issues.push("YAML 文件头不能使用 Tab 缩进".into());
            continue;
        }
        let trim = line.trim();
        if trim.is_empty() || trim.starts_with('#') {
            continue;
        }
        if leading_spaces == 0 {
            let Some(colon) = line.find(':') else {
                issues.push("YAML 文件头应使用键值对".into());
                continue;
            };
            let key = line[..colon].trim();
            if key.is_empty() || key.chars().any(|c| c.is_whitespace()) || key.starts_with('-') {
                issues.push("YAML 文件头应使用键值对".into());
                continue;
            }
            flush(&mut data, &mut block_key, &mut block_lines);
            current = key.to_string();
            let rest = line[colon + 1..].trim();
            if rest.starts_with('|') || rest.starts_with('>') {
                block_key = key.to_string();
                block_lines.clear();
                data.insert(key.to_string(), String::new());
            } else {
                data.insert(key.to_string(), scalar_value(rest));
            }
            continue;
        }
        if current.is_empty() {
            issues.push("YAML 文件头应使用键值对".into());
            continue;
        }
        if block_key == current {
            block_lines.push(trim.to_string());
            data.insert(block_key.clone(), block_lines.join(" ").trim().to_string());
        }
    }
    flush(&mut data, &mut block_key, &mut block_lines);
    Frontmatter {
        has: true,
        issues,
        data,
    }
}

fn validate_themes(content: &str, out: &mut Vec<Issue>) {
    let stripped = content.strip_prefix('\u{feff}').unwrap_or(content);
    let Ok(data) = serde_json::from_str::<Value>(stripped) else {
        push_error(out, "content", "JSON 格式错误");
        return;
    };
    let Some(obj) = data.as_object() else {
        push_error(out, "content", "JSON 顶层应为对象");
        return;
    };
    if let Some(base) = obj.get("base") {
        let valid = base.as_str().map(|s| THEME_BASES.contains(&s)).unwrap_or(false);
        if !valid {
            push_error(out, "content", "请检查 base 基础主题名称");
        }
    }
    if let Some(overrides) = obj.get("overrides") {
        let valid = overrides
            .as_object()
            .map(|m| m.values().all(|v| v.is_string()))
            .unwrap_or(false);
        if !valid {
            push_error(out, "content", "overrides 需要颜色名称与颜色值的键值对");
        }
    }
}

pub fn validate_extension(kind: &str, content: &str) -> Vec<Issue> {
    let mut out: Vec<Issue> = Vec::new();
    if content.contains('\0') {
        push_error(&mut out, "content", "文件包含空字符，无法写入。");
        return out;
    }
    if content.trim().is_empty() {
        push_error(&mut out, "content", "文件内容为空");
        return out;
    }
    if content.len() > 2 * MIB {
        push_error(&mut out, "content", "文件超过 2 MiB");
        return out;
    }
    match kind {
        "themes" => validate_themes(content, &mut out),
        "workflows" => {
            let ok = cached_regex(r"^\s*export\s+const\s+meta\s*=\s*\{")
                .map(|re| re.is_match(content))
                .unwrap_or(false);
            if !ok {
                push_error(&mut out, "content", "请在开头声明 export const meta，包含 name 和 description");
            }
        }
        "skills" | "commands" | "agents" | "rules" | "outputStyles" => {
            let parsed = parse_frontmatter(content);
            if kind == "agents" && !parsed.has {
                push_error(&mut out, "content", "子代理需要以 --- 开始的 YAML 文件头");
                return out;
            }
            for message in &parsed.issues {
                push_error(&mut out, "content", message.clone());
            }
            if kind == "agents" && parsed.has && parsed.issues.is_empty() {
                let name = parsed.data.get("name").map(|s| s.trim()).unwrap_or("");
                let valid_name = !name.is_empty()
                    && !name.starts_with('-')
                    && !name.contains(':')
                    && utf16_len(name) <= 256;
                if !valid_name {
                    push_error(
                        &mut out,
                        "content",
                        "请填写 name，不能以 - 开头、包含冒号或超过 256 字符",
                    );
                }
                let description = parsed.data.get("description").map(|s| s.trim()).unwrap_or("");
                if description.is_empty() {
                    push_error(&mut out, "content", "请在文件头填写 description，说明何时调用这个子代理");
                }
            }
        }
        "agentsMd" | "worktreeInclude" => {}
        _ => push_error(&mut out, "content", "未知扩展文件类型。"),
    }
    out
}
