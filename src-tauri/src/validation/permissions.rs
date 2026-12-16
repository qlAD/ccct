//! Permission rule parsing and validation.
//! Rule syntax: Tool | Tool(specifier). Deny/ask also accept tool-name globs.

use crate::catalog::Catalog;
use crate::models::Issue;
use regex::Regex;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::LazyLock;

static TOOL_NAME_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Za-z][A-Za-z0-9_]*$").unwrap());
static TOOL_GLOB_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Za-z0-9_*]+$").unwrap());
static MCP_TOOL_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^mcp__[A-Za-z0-9_-]+__[A-Za-z0-9_.*-]+$").unwrap());
static MCP_ANY_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^mcp__\*$").unwrap());
static MCP_ASK_DENY_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^mcp__[A-Za-z0-9_*.-]+$").unwrap());
static TOOL_NAME_BAD_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\s()]").unwrap());
static WHITESPACE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s").unwrap());

pub const PERMISSIONS_DOC_URL: &str = "https://code.claude.com/docs/en/permissions#permission-rule-syntax";

pub struct ParsedPermissionRule {
    pub tool: Option<String>,
    pub content: Option<String>,
    pub issues: Vec<Issue>,
}

fn rule_issue(severity: &str, code: &str, message: impl Into<String>, hint: Option<&str>) -> Issue {
    let mut issue = Issue::new(severity, code, "", message);
    if let Some(h) = hint {
        issue.hint = Some(h.to_string());
    }
    issue
}

pub fn is_known_tool(tool: &str, catalog: &Catalog) -> bool {
    catalog.tool_names.is_empty() || catalog.tool_names.contains(tool)
}

pub fn parse_permission_rule(rule: &Value, kind: &str, catalog: &Catalog) -> ParsedPermissionRule {
    let mut issues: Vec<Issue> = Vec::new();
    let rule_str = match rule.as_str() {
        Some(s) => s,
        None => {
            issues.push(rule_issue(
                "error",
                "MALFORMED_RULE",
                "权限规则必须是字符串。",
                Some("规则格式为 Tool 或 Tool(content)，例如 Bash(npm run *)。"),
            ));
            return ParsedPermissionRule { tool: None, content: None, issues };
        }
    };

    if rule_str.is_empty() || rule_str.trim() != rule_str {
        issues.push(rule_issue(
            "error",
            "MALFORMED_RULE",
            "权限规则不能为空，且首尾不能有空白。",
            Some("规则格式为 Tool 或 Tool(content)。"),
        ));
        return ParsedPermissionRule { tool: None, content: None, issues };
    }

    let paren = rule_str.find('(');
    let mut tool: String = rule_str.to_string();
    let mut content: Option<String> = None;

    if let Some(paren_idx) = paren {
        if !rule_str.ends_with(')') {
            issues.push(rule_issue(
                "error",
                "MALFORMED_RULE",
                "Malformed Tool(content) rule：规则必须以右括号 \")\" 结尾。",
                Some("例如 Bash(npm run *) 或 Read(./.env)。"),
            ));
            return ParsedPermissionRule { tool: None, content: None, issues };
        }
        tool = rule_str[..paren_idx].to_string();
        content = Some(rule_str[paren_idx + 1..rule_str.len() - 1].to_string());
        if tool.is_empty() || TOOL_NAME_BAD_RE.is_match(&tool) {
            issues.push(rule_issue(
                "error",
                "MALFORMED_RULE",
                "Malformed Tool(content) rule：工具名不合法。",
                Some("工具名应为 Bash、Read、Edit 等内置工具名。"),
            ));
            return ParsedPermissionRule { tool: None, content: None, issues };
        }
        let c = content.as_deref().unwrap_or("");
        if c.is_empty() || c.trim().is_empty() {
            issues.push(rule_issue(
                "error",
                "MALFORMED_RULE",
                "Malformed Tool(content) rule：括号内的说明符不能为空。",
                Some("匹配整个工具请直接写工具名，或使用 Tool(*)。"),
            ));
            return ParsedPermissionRule { tool: Some(tool), content, issues };
        }
    }

    if tool.starts_with("mcp__") {
        if content.is_some() {
            issues.push(rule_issue(
                "error",
                "MCP_RULE_WITH_PARENS",
                "带括号的 mcp__ 规则会被 Claude Code 跳过。",
                Some("MCP 工具规则请写成 mcp__server__tool 或 mcp__server__*，不要带括号。"),
            ));
            return ParsedPermissionRule { tool: Some(tool), content, issues };
        }
        if kind == "allow" {
            if MCP_ANY_RE.is_match(&tool) || !MCP_TOOL_RE.is_match(&tool) {
                issues.push(rule_issue(
                    "warning",
                    "RULE_IGNORED",
                    "allow 规则中的 mcp 工具通配必须写在字面量 mcp__<server>__ 前缀之后，否则会被跳过。",
                    Some("例如 mcp__github__get_* 或 mcp__memory__.*。"),
                ));
            }
        } else if !MCP_ANY_RE.is_match(&tool) && !MCP_ASK_DENY_RE.is_match(&tool) {
            issues.push(rule_issue(
                "error",
                "MALFORMED_RULE",
                "mcp 工具名包含非法字符。",
                Some("可写成 mcp__server__tool、mcp__server__* 或 mcp__*。"),
            ));
        }
        return ParsedPermissionRule { tool: Some(tool), content, issues };
    }

    if content.is_none() && WHITESPACE_RE.is_match(&tool) {
        issues.push(rule_issue(
            "warning",
            "UNKNOWN_TOOL",
            format!("规则 \"{tool}\" 不匹配任何已知工具名（工具名区分大小写且不含空格）。"),
            Some("转录中显示的名称（如 Stop Task）可能与规范工具名（TaskStop）不同。"),
        ));
        return ParsedPermissionRule { tool: Some(tool), content, issues };
    }

    let has_glob = tool.contains('*');
    if has_glob {
        if !TOOL_GLOB_RE.is_match(&tool) {
            issues.push(rule_issue(
                "error",
                "MALFORMED_RULE",
                "工具名通配符只能包含字母、数字、下划线和 \"*\"。",
                Some("例如 mcp__* 或 *。"),
            ));
            return ParsedPermissionRule { tool: Some(tool), content, issues };
        }
        if kind == "allow" {
            issues.push(rule_issue(
                "warning",
                "RULE_IGNORED",
                "allow 规则只接受字面量 mcp__<server>__ 前缀之后的通配符，此规则会被跳过。",
                Some("把 \"*\" 换成具体工具名，或改用 mcp__server__*。"),
            ));
        }
        return ParsedPermissionRule { tool: Some(tool), content, issues };
    }

    if !TOOL_NAME_RE.is_match(&tool) {
        issues.push(rule_issue(
            "error",
            "MALFORMED_RULE",
            format!("工具名 \"{tool}\" 不合法：只能包含字母、数字和下划线，且以字母开头。"),
            Some("例如 Bash、Read、Edit、WebFetch。"),
        ));
        return ParsedPermissionRule { tool: Some(tool), content, issues };
    }

    if !is_known_tool(&tool, catalog) {
        issues.push(rule_issue(
            "warning",
            "UNKNOWN_TOOL",
            format!("工具 \"{tool}\" 不在内置工具列表中，规则可能不生效。"),
            Some("请检查大小写；MCP 工具应使用 mcp__<server>__<tool> 形式。"),
        ));
    }

    if kind == "allow" && tool == "Read" && content.as_deref() == Some("*") {
        issues.push(rule_issue(
            "info",
            "RULE_HINT",
            "allow Read(*) 只预批准工作目录内的读取，且不同版本语义可能变化。",
            Some("不写说明符的 Read 在所有工作目录生效；要限制读取范围请使用 deny 规则。"),
        ));
    }

    ParsedPermissionRule { tool: Some(tool), content, issues }
}

pub fn validate_permission_lists(permissions: &Value, catalog: &Catalog) -> Vec<Issue> {
    let mut out = Vec::new();
    for kind in ["allow", "ask", "deny"] {
        let list = match permissions.get(kind).and_then(|v| v.as_array()) {
            Some(l) => l,
            None => continue,
        };
        let mut seen: HashMap<String, usize> = HashMap::new();
        for (index, rule) in list.iter().enumerate() {
            let path = format!("permissions.{kind}[{index}]");
            let key = format!("permissions.{kind}");
            let parsed = parse_permission_rule(rule, kind, catalog);
            for issue in parsed.issues {
                let mut i = issue;
                i.path = path.clone();
                i.key = Some(key.clone());
                i.doc_url = Some(PERMISSIONS_DOC_URL.to_string());
                out.push(i);
            }
            if let Some(rule_str) = rule.as_str() {
                if let Some(first) = seen.get(rule_str) {
                    out.push(
                        Issue::new(
                            "warning",
                            "DUPLICATE_RULE",
                            path.clone(),
                            format!("规则 \"{rule_str}\" 与第 {} 项重复。", first + 1),
                        )
                        .key(key.clone())
                        .hint("删除重复项，保持权限列表整洁。")
                        .doc_url(PERMISSIONS_DOC_URL),
                    );
                } else {
                    seen.insert(rule_str.to_string(), index);
                }
            }
        }
    }
    out
}
