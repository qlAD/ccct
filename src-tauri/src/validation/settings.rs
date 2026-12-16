use crate::catalog::Catalog;
use crate::models::{Issue, ValidationResult};
use crate::validation::env_rules::validate_env_block;
use crate::validation::hooks::validate_hooks_config;
use crate::validation::make_result;
use crate::validation::permissions::validate_permission_lists;
use crate::validation::schema::{get_by_path_string, is_plain_object, type_name, validate_json_schema};
use regex::Regex;
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

const DOCS_SETTINGS: &str = "https://code.claude.com/docs/en/settings-reference";

static TIP_ID_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Za-z0-9._-]{1,64}$").unwrap());
static CRED_MODE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^sandbox\.credentials\.(files|envVars)\[\d+\]\.mode$").unwrap());
static CRED_EXTRA_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^sandbox\.credentials\.(files|envVars)\[\d+\]\.(extract|onExtractNoMatch|decode|maskClaims|maskDuplicates|injectHosts)$").unwrap()
});

fn scope_label(scope: &str) -> String {
    match scope {
        "user" => "用户设置",
        "project" => "共享项目设置",
        "local" => "项目本地设置",
        "managed" => "托管设置",
        "global" => "全局配置 (~/.claude.json)",
        other => other,
    }
    .to_string()
}

fn doc_url_of(entry: &Value) -> Option<String> {
    entry.get("docUrl").and_then(|v| v.as_str()).map(|s| s.to_string())
}

fn str_list(value: Option<&Value>, key: &str) -> Vec<String> {
    value
        .and_then(|v| v.get(key))
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default()
}

fn e_str<'a>(entry: &'a Value, key: &str) -> Option<&'a str> {
    entry.get(key).and_then(|v| v.as_str())
}

fn e_bool(entry: &Value, key: &str) -> Option<bool> {
    entry.get(key).and_then(|v| v.as_bool())
}

fn e_f64(entry: &Value, key: &str) -> Option<f64> {
    entry.get(key).and_then(|v| v.as_f64())
}

fn value_display(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".to_string(),
        other => serde_json::to_string(other).unwrap_or_default(),
    }
}

fn type_matches_allowed(value: &Value, allowed: &[String]) -> bool {
    if allowed.is_empty() {
        return true;
    }
    let actual = type_name(value);
    allowed.iter().any(|t| {
        if t == actual {
            return true;
        }
        if t == "number" && actual == "integer" {
            return true;
        }
        if t == "integer" && actual == "number" && value.as_f64().map(|f| f.fract() == 0.0).unwrap_or(false) {
            return true;
        }
        false
    })
}

fn matches_number(value: &Value, allowed_types: &[String], integer: bool) -> bool {
    if integer || (allowed_types.iter().any(|t| t == "integer") && !allowed_types.iter().any(|t| t == "number")) {
        return value.is_number() && type_name(value) == "integer";
    }
    value.as_f64().map(|f| f.is_finite()).unwrap_or(false) && value.is_number()
}

fn read_path<'a>(obj: &'a Value, parts: &[&str]) -> Option<&'a Value> {
    let mut cur = obj;
    for part in parts {
        cur = cur.as_object()?.get(*part)?;
    }
    Some(cur)
}

#[allow(clippy::too_many_arguments)]
fn push(
    issues: &mut Vec<Issue>,
    severity: &str,
    code: &str,
    key: &str,
    path: &str,
    message: String,
    hint: Option<&str>,
    doc_url: Option<&str>,
) {
    let mut issue = Issue::new(severity, code, path, message).key(key);
    if let Some(h) = hint {
        if !h.is_empty() {
            issue.hint = Some(h.to_string());
        }
    }
    if let Some(d) = doc_url {
        if !d.is_empty() {
            issue.doc_url = Some(d.to_string());
        }
    }
    issues.push(issue);
}

fn validate_spinner_tips_override(obj: &Map<String, Value>, key: &str, doc_url: Option<&str>) -> Vec<Issue> {
    let mut out: Vec<Issue> = Vec::new();
    let add = |out: &mut Vec<Issue>, severity: &str, code: &str, path: &str, message: String, hint: Option<&str>| {
        let mut i = Issue::new(severity, code, path, message).key(key);
        if let Some(h) = hint {
            if !h.is_empty() {
                i.hint = Some(h.to_string());
            }
        }
        if let Some(d) = doc_url {
            if !d.is_empty() {
                i.doc_url = Some(d.to_string());
            }
        }
        out.push(i);
    };
    if obj.get("tips").is_none() && obj.get("tipsFile").is_none() {
        add(
            &mut out,
            "error",
            "FIELD_REQUIRED",
            &format!("{key}.tips"),
            "spinnerTipsOverride 至少需要 tips 或 tipsFile 之一。".into(),
            Some("添加 tips 数组或 tipsFile 路径。"),
        );
    }
    if let Some(tips) = obj.get("tips") {
        if let Some(arr) = tips.as_array() {
            for (i, tip) in arr.iter().enumerate() {
                let p = format!("{key}.tips[{i}]");
                if let Some(s) = tip.as_str() {
                    if s.is_empty() {
                        add(&mut out, "error", "FIELD_INVALID", &p, "提示文本不能为空字符串。".into(), None);
                    }
                    continue;
                }
                let tip_obj = match tip.as_object() {
                    Some(o) => o,
                    None => {
                        add(
                            &mut out,
                            "error",
                            "INVALID_TYPE",
                            &p,
                            format!("\"{p}\" 必须是字符串或 {{ id, text, cooldownSessions, priority }} 对象。"),
                            None,
                        );
                        continue;
                    }
                };
                for f in tip_obj.keys() {
                    if !["id", "text", "cooldownSessions", "priority"].contains(&f.as_str()) {
                        add(
                            &mut out,
                            "warning",
                            "UNKNOWN_FIELD",
                            &format!("{p}.{f}"),
                            format!("提示对象包含未知字段 \"{f}\"，会被忽略。"),
                            Some("可用字段：id、text、cooldownSessions、priority。"),
                        );
                    }
                }
                match tip_obj.get("id") {
                    None => add(
                        &mut out,
                        "error",
                        "FIELD_REQUIRED",
                        &format!("{p}.id"),
                        "提示对象缺少必填字段 \"id\"。".into(),
                        Some("id 最长 64 个字符，仅含字母、数字、点、下划线和连字符。"),
                    ),
                    Some(v) => {
                        let ok = v.as_str().map(|s| TIP_ID_RE.is_match(s)).unwrap_or(false);
                        if !ok {
                            add(
                                &mut out,
                                "error",
                                "FIELD_INVALID",
                                &format!("{p}.id"),
                                "提示 id 必须是 1–64 个字母、数字、点、下划线或连字符。".into(),
                                None,
                            );
                        }
                    }
                }
                match tip_obj.get("text") {
                    None => add(
                        &mut out,
                        "error",
                        "FIELD_REQUIRED",
                        &format!("{p}.text"),
                        "提示对象缺少必填字段 \"text\"。".into(),
                        None,
                    ),
                    Some(v) => match v.as_str() {
                        None => add(
                            &mut out,
                            "error",
                            "FIELD_INVALID",
                            &format!("{p}.text"),
                            "提示 text 必须是非空字符串。".into(),
                            None,
                        ),
                        Some(s) if s.is_empty() => add(
                            &mut out,
                            "error",
                            "FIELD_INVALID",
                            &format!("{p}.text"),
                            "提示 text 必须是非空字符串。".into(),
                            None,
                        ),
                        Some(s) if s.contains('\r') || s.contains('\n') => add(
                            &mut out,
                            "error",
                            "FIELD_INVALID",
                            &format!("{p}.text"),
                            "提示 text 必须是单行文本（最多 500 字符）。".into(),
                            None,
                        ),
                        _ => {}
                    },
                }
                if let Some(cd) = tip_obj.get("cooldownSessions") {
                    let ok = cd
                        .as_f64()
                        .map(|n| n.fract() == 0.0 && (0.0..=1000.0).contains(&n))
                        .unwrap_or(false);
                    if !ok {
                        add(
                            &mut out,
                            "error",
                            "OUT_OF_RANGE",
                            &format!("{p}.cooldownSessions"),
                            "cooldownSessions 必须是 0–1000 的整数。".into(),
                            None,
                        );
                    }
                }
                if let Some(pr) = tip_obj.get("priority") {
                    let ok = pr
                        .as_f64()
                        .map(|n| n.fract() == 0.0 && (-10.0..=10.0).contains(&n))
                        .unwrap_or(false);
                    if !ok {
                        add(
                            &mut out,
                            "error",
                            "OUT_OF_RANGE",
                            &format!("{p}.priority"),
                            "priority 必须是 -10 到 10 的整数。".into(),
                            None,
                        );
                    }
                }
            }
        } else {
            add(
                &mut out,
                "error",
                "INVALID_TYPE",
                &format!("{key}.tips"),
                format!("\"{key}.tips\" 必须是数组，元素为字符串或提示对象。"),
                None,
            );
        }
    }
    out
}

/// Validate a settings.json-shaped object.
pub fn validate_settings(settings: &Value, scope: &str, catalog: &Catalog, include_schema: bool) -> ValidationResult {
    let mut issues: Vec<Issue> = Vec::new();
    if !is_plain_object(settings) {
        push(
            &mut issues,
            "error",
            "SETTINGS_ROOT",
            "",
            "",
            "配置必须是一个 JSON 对象（键值对），不能是数组、字符串或 null。".into(),
            Some("settings.json 的顶层应形如 { \"model\": \"sonnet\", \"permissions\": { ... } }。"),
            None,
        );
        return make_result(issues, Some(0));
    }
    let settings_obj = settings.as_object().unwrap();
    let scope_lbl = scope_label(scope);

    // 1. Catalog-driven validation
    for key in &catalog.order {
        let entry = match catalog.keys.get(key) {
            Some(e) => e,
            None => continue,
        };
        if e_bool(entry, "virtual") == Some(true) {
            continue;
        }
        let parts: Vec<&str> = key.split('.').collect();
        let value = match read_path(settings, &parts) {
            Some(v) => v,
            None => continue,
        };
        let scopes = catalog.entry_scopes(entry);
        let doc = doc_url_of(entry);
        let doc_ref = doc.as_deref();

        if !scope.is_empty() && !scopes.iter().any(|s| s == scope) {
            let allowed = scopes.iter().map(|s| scope_label(s)).collect::<Vec<_>>().join("、");
            let msg = if scopes.len() == 1 && scopes[0] == "global" {
                format!("\"{key}\" 只对 ~/.claude.json 全局配置生效，在{scope_lbl}中会被忽略。")
            } else {
                format!("\"{key}\" 仅适用于{allowed}，在{scope_lbl}中 Claude Code 会忽略它。")
            };
            push(
                &mut issues,
                "warning",
                "SCOPE_NOT_ALLOWED",
                key,
                key,
                msg,
                Some(&format!("此键允许的作用域：{}。", scopes.join(" / "))),
                doc_ref,
            );
        }

        let tn = type_name(value);
        match e_str(entry, "control").unwrap_or("") {
            "toggle" => {
                if !value.is_boolean() {
                    push(
                        &mut issues,
                        "error",
                        "INVALID_TYPE",
                        key,
                        key,
                        format!("\"{key}\" 必须是布尔值（true / false），当前为 {tn}。"),
                        Some("在编辑器中打开开关，或填写 true / false。"),
                        doc_ref,
                    );
                }
            }
            "select" | "combobox" => {
                if !value.is_string() {
                    push(
                        &mut issues,
                        "error",
                        "INVALID_TYPE",
                        key,
                        key,
                        format!("\"{key}\" 必须是字符串，当前为 {tn}。"),
                        None,
                        doc_ref,
                    );
                } else if e_str(entry, "control") == Some("select") {
                    let enum_values = str_list(Some(entry), "enum");
                    if !enum_values.is_empty() && e_bool(entry, "allowCustom") != Some(true) {
                        let s = value.as_str().unwrap_or("");
                        if !enum_values.iter().any(|e| e == s) {
                            push(
                                &mut issues,
                                "error",
                                "INVALID_ENUM",
                                key,
                                key,
                                format!("\"{key}\" 的取值 \"{s}\" 不在允许范围内（{}）。", enum_values.join("、")),
                                Some(&format!("可选值：{}。", enum_values.join("、"))),
                                doc_ref,
                            );
                        }
                    }
                }
            }
            "number" => {
                let allowed_types = str_list(Some(entry), "allowedTypes");
                let integer = e_bool(entry, "integer") == Some(true);
                if !matches_number(value, &allowed_types, integer) {
                    push(
                        &mut issues,
                        "error",
                        "INVALID_TYPE",
                        key,
                        key,
                        format!("\"{key}\" 必须是{}，当前为 {tn}。", if integer { "整数" } else { "数字" }),
                        None,
                        doc_ref,
                    );
                } else {
                    let n = value.as_f64().unwrap_or(0.0);
                    let mut range_error: Option<String> = None;
                    if let Some(ex) = e_f64(entry, "exclusiveMinimum") {
                        if n <= ex {
                            range_error = Some(format!("必须大于 {}", value_display(&Value::from(ex))));
                        }
                    } else if let Some(mn) = e_f64(entry, "minimum") {
                        if n < mn {
                            range_error = Some(format!("不能小于 {}", value_display(&Value::from(mn))));
                        }
                    }
                    if range_error.is_none() {
                        if let Some(ex) = e_f64(entry, "exclusiveMaximum") {
                            if n >= ex {
                                range_error = Some(format!("必须小于 {}", value_display(&Value::from(ex))));
                            }
                        } else if let Some(mx) = e_f64(entry, "maximum") {
                            if n > mx {
                                range_error = Some(format!("不能大于 {}", value_display(&Value::from(mx))));
                            }
                        }
                    }
                    if let Some(re) = range_error {
                        push(
                            &mut issues,
                            "error",
                            "OUT_OF_RANGE",
                            key,
                            key,
                            format!("\"{key}\" 的取值 {} 超出范围：{re}。", value_display(value)),
                            None,
                            doc_ref,
                        );
                    }
                }
            }
            "list" => match value.as_array() {
                None => {
                    push(
                        &mut issues,
                        "error",
                        "INVALID_TYPE",
                        key,
                        key,
                        format!("\"{key}\" 必须是数组，当前为 {tn}。"),
                        Some("例如 [\"a\", \"b\"]。"),
                        doc_ref,
                    );
                }
                Some(arr) => {
                    let item_enum = str_list(Some(entry), "itemEnum");
                    for (i, item) in arr.iter().enumerate() {
                        let ipath = format!("{key}[{i}]");
                        match item.as_str() {
                            None => push(
                                &mut issues,
                                "error",
                                "INVALID_TYPE",
                                key,
                                &ipath,
                                format!("\"{key}\" 的第 {} 项必须是字符串，当前为 {tn}。", i + 1, tn = type_name(item)),
                                None,
                                doc_ref,
                            ),
                            Some(s) => {
                                if !item_enum.is_empty() && !item_enum.iter().any(|e| e == s) {
                                    push(
                                        &mut issues,
                                        "error",
                                        "INVALID_ENUM",
                                        key,
                                        &ipath,
                                        format!("\"{key}\" 的第 {} 项 \"{s}\" 不在允许范围内（{}）。", i + 1, item_enum.join("、")),
                                        None,
                                        doc_ref,
                                    );
                                }
                            }
                        }
                    }
                }
            },
            "map" => match value.as_object() {
                None => {
                    push(
                        &mut issues,
                        "error",
                        "INVALID_TYPE",
                        key,
                        key,
                        format!("\"{key}\" 必须是对象（键值映射），当前为 {tn}。"),
                        None,
                        doc_ref,
                    );
                }
                Some(obj) => {
                    let value_control = e_str(entry, "valueControl").unwrap_or("");
                    let value_enum = str_list(Some(entry), "valueEnum");
                    for (mk, mv) in obj {
                        let p = format!("{key}.{mk}");
                        match value_control {
                            "toggle" => {
                                if !mv.is_boolean() {
                                    push(
                                        &mut issues,
                                        "error",
                                        "INVALID_TYPE",
                                        key,
                                        &p,
                                        format!("\"{p}\" 必须是布尔值，当前为 {}。", type_name(mv)),
                                        None,
                                        doc_ref,
                                    );
                                }
                            }
                            "select" => {
                                let ok = mv.as_str().map(|s| value_enum.iter().any(|e| e == s)).unwrap_or(false);
                                if !ok {
                                    push(
                                        &mut issues,
                                        "error",
                                        "INVALID_ENUM",
                                        key,
                                        &p,
                                        format!("\"{p}\" 必须是 {} 之一。", value_enum.join("、")),
                                        None,
                                        doc_ref,
                                    );
                                }
                            }
                            "list" => {
                                let ok = mv.as_array().map(|a| a.iter().all(|x| x.is_string())).unwrap_or(false);
                                if !ok {
                                    push(
                                        &mut issues,
                                        "error",
                                        "INVALID_TYPE",
                                        key,
                                        &p,
                                        format!("\"{p}\" 必须是字符串数组。"),
                                        None,
                                        doc_ref,
                                    );
                                }
                            }
                            _ => {
                                if !mv.is_string() {
                                    push(
                                        &mut issues,
                                        "error",
                                        "INVALID_TYPE",
                                        key,
                                        &p,
                                        format!("\"{p}\" 必须是字符串，当前为 {}。", type_name(mv)),
                                        None,
                                        doc_ref,
                                    );
                                }
                            }
                        }
                    }
                }
            },
            "object" => match value.as_object() {
                None => {
                    push(
                        &mut issues,
                        "error",
                        "INVALID_TYPE",
                        key,
                        key,
                        format!("\"{key}\" 必须是对象，当前为 {tn}。"),
                        Some("例如 { ... }。"),
                        doc_ref,
                    );
                }
                Some(obj) => {
                    let fields_key = e_str(entry, "fields");
                    if let Some(fields) = fields_key.and_then(|fk| catalog.composite_fields(fk)) {
                        let allowed: Vec<String> = fields
                            .iter()
                            .filter_map(|f| f.get("name").and_then(|v| v.as_str()).map(|s| s.to_string()))
                            .collect();
                        let allowed_set: HashSet<&str> = allowed.iter().map(|s| s.as_str()).collect();
                        for fk in obj.keys() {
                            if !allowed_set.contains(fk.as_str()) {
                                push(
                                    &mut issues,
                                    "warning",
                                    "UNKNOWN_FIELD",
                                    key,
                                    &format!("{key}.{fk}"),
                                    format!("\"{key}\" 包含未知字段 \"{fk}\"，会被忽略。"),
                                    Some(&format!("可用字段：{}。", allowed.join("、"))),
                                    doc_ref,
                                );
                            }
                        }
                        for f in fields {
                            let fname = f.get("name").and_then(|v| v.as_str()).unwrap_or("");
                            let fcontrol = f.get("control").and_then(|v| v.as_str()).unwrap_or("");
                            let required = f.get("required").and_then(|v| v.as_bool()).unwrap_or(false);
                            let fp = format!("{key}.{fname}");
                            let fhelp = f.get("help").and_then(|v| v.as_str()).unwrap_or("");
                            let fv = obj.get(fname);
                            if fv.is_none() {
                                if required {
                                    push(
                                        &mut issues,
                                        "error",
                                        "FIELD_REQUIRED",
                                        key,
                                        &fp,
                                        format!("\"{key}\" 缺少必填字段 \"{fname}\"。"),
                                        Some(fhelp),
                                        doc_ref,
                                    );
                                }
                                continue;
                            }
                            let fv = fv.unwrap();
                            match fcontrol {
                                "toggle" => {
                                    if !fv.is_boolean() {
                                        push(
                                            &mut issues,
                                            "error",
                                            "INVALID_TYPE",
                                            key,
                                            &fp,
                                            format!("\"{fp}\" 必须是布尔值，当前为 {}。", type_name(fv)),
                                            None,
                                            doc_ref,
                                        );
                                    }
                                }
                                "select" => {
                                    let f_enum = str_list(Some(f), "enum");
                                    let ok = fv.as_str().map(|s| f_enum.is_empty() || f_enum.iter().any(|e| e == s)).unwrap_or(false);
                                    if !ok {
                                        push(
                                            &mut issues,
                                            "error",
                                            "INVALID_ENUM",
                                            key,
                                            &fp,
                                            format!("\"{fp}\" 必须是 {} 之一。", f_enum.join("、")),
                                            None,
                                            doc_ref,
                                        );
                                    }
                                }
                                "number" => {
                                    let integer = f.get("integer").and_then(|v| v.as_bool()).unwrap_or(false);
                                    let ok = fv
                                        .as_f64()
                                        .map(|n| n.is_finite() && (!integer || n.fract() == 0.0))
                                        .unwrap_or(false);
                                    if !ok {
                                        push(
                                            &mut issues,
                                            "error",
                                            "INVALID_TYPE",
                                            key,
                                            &fp,
                                            format!("\"{fp}\" 必须是{}，当前为 {}。", if integer { "整数" } else { "数字" }, type_name(fv)),
                                            None,
                                            doc_ref,
                                        );
                                    } else {
                                        let n = fv.as_f64().unwrap_or(0.0);
                                        let min = f.get("minimum").and_then(|v| v.as_f64());
                                        let max = f.get("maximum").and_then(|v| v.as_f64());
                                        if min.map(|m| n < m).unwrap_or(false) || max.map(|m| n > m).unwrap_or(false) {
                                            let min_txt = min.map(|m| value_display(&Value::from(m))).unwrap_or_else(|| "-∞".to_string());
                                            let max_txt = max.map(|m| value_display(&Value::from(m))).unwrap_or_else(|| "+∞".to_string());
                                            push(
                                                &mut issues,
                                                "error",
                                                "OUT_OF_RANGE",
                                                key,
                                                &fp,
                                                format!("\"{fp}\" 超出允许范围（{min_txt} 到 {max_txt}）。"),
                                                None,
                                                doc_ref,
                                            );
                                        }
                                    }
                                }
                                "json" => {}
                                "list" => {
                                    let ok = fv.as_array().map(|a| a.iter().all(|x| x.is_string())).unwrap_or(false);
                                    if !ok {
                                        push(
                                            &mut issues,
                                            "error",
                                            "INVALID_TYPE",
                                            key,
                                            &fp,
                                            format!("\"{fp}\" 必须是字符串数组。"),
                                            None,
                                            doc_ref,
                                        );
                                    } else if required && fv.as_array().map(|a| a.is_empty()).unwrap_or(false) {
                                        push(
                                            &mut issues,
                                            "error",
                                            "FIELD_REQUIRED",
                                            key,
                                            &fp,
                                            format!("\"{fp}\" 至少需要一项。"),
                                            None,
                                            doc_ref,
                                        );
                                    }
                                }
                                _ => match fv.as_str() {
                                    None => push(
                                        &mut issues,
                                        "error",
                                        "INVALID_TYPE",
                                        key,
                                        &fp,
                                        format!("\"{fp}\" 必须是字符串，当前为 {}。", type_name(fv)),
                                        None,
                                        doc_ref,
                                    ),
                                    Some(s) => {
                                        if required && s.trim().is_empty() {
                                            push(
                                                &mut issues,
                                                "error",
                                                "FIELD_REQUIRED",
                                                key,
                                                &fp,
                                                format!("\"{fp}\" 不能为空。"),
                                                Some(fhelp),
                                                doc_ref,
                                            );
                                        }
                                    }
                                },
                            }
                        }
                        if key == "spinnerTipsOverride" {
                            for issue in validate_spinner_tips_override(obj, key, doc_ref) {
                                issues.push(issue);
                            }
                        }
                    }
                }
            },
            "json" => {
                let allow_false = e_bool(entry, "allowFalse") == Some(true) && value == &Value::Bool(false);
                let allowed_types = str_list(Some(entry), "allowedTypes");
                if !allow_false && !type_matches_allowed(value, &allowed_types) {
                    push(
                        &mut issues,
                        "error",
                        "INVALID_TYPE",
                        key,
                        key,
                        format!("\"{key}\" 的类型应为 {}，当前为 {tn}。", allowed_types.join(" | ")),
                        None,
                        doc_ref,
                    );
                }
                if key == "permissions" {
                    let allowed = [
                        "allow", "ask", "deny", "defaultMode", "disableBypassPermissionsMode", "disableAutoMode",
                        "blockReadsOutsideWorkingDirectories", "blockWritesOutsideWorkingDirectories",
                        "additionalDirectories", "denyInsteadOfPrompting",
                    ];
                    if let Some(obj) = value.as_object() {
                        for pk in obj.keys() {
                            if !allowed.contains(&pk.as_str()) {
                                push(
                                    &mut issues,
                                    "warning",
                                    "UNKNOWN_FIELD",
                                    key,
                                    &format!("permissions.{pk}"),
                                    format!("permissions 包含未知字段 \"{pk}\"，会被忽略。"),
                                    None,
                                    doc_ref,
                                );
                            }
                        }
                    }
                }
            }
            _ => {
                if !value.is_string() {
                    push(
                        &mut issues,
                        "error",
                        "INVALID_TYPE",
                        key,
                        key,
                        format!("\"{key}\" 必须是字符串，当前为 {tn}。"),
                        None,
                        doc_ref,
                    );
                }
            }
        }
    }

    // 2. Domain-specific validators
    if let Some(permissions) = settings.get("permissions") {
        issues.extend(validate_permission_lists(permissions, catalog));
    }
    if let Some(env) = settings.get("env") {
        issues.extend(validate_env_block(env, scope, catalog));
    }
    if let Some(hooks) = settings.get("hooks") {
        issues.extend(validate_hooks_config(hooks, catalog));
    }

    // 3. Unknown top-level keys
    let mut known_roots: HashMap<String, (Vec<String>, HashSet<String>)> = HashMap::new();
    for k in &catalog.order {
        let root = k.split('.').next().unwrap_or(k).to_string();
        let entry = known_roots.entry(root).or_default();
        entry.0.push(k.clone());
        entry.1.insert(k.clone());
    }
    for key in settings_obj.keys() {
        if key == "$schema" {
            continue;
        }
        if catalog.keys.contains_key(key) {
            continue;
        }
        if let Some((children_order, children_set)) = known_roots.get(key) {
            if let Some(child_obj) = settings_obj.get(key).and_then(|v| v.as_object()) {
                for child_key in child_obj.keys() {
                    let child_path = format!("{key}.{child_key}");
                    if !children_set.contains(&child_path) {
                        let known_children: Vec<String> = children_order
                            .iter()
                            .map(|x| x.strip_prefix(&format!("{key}.")).unwrap_or(x).to_string())
                            .collect();
                        push(
                            &mut issues,
                            "warning",
                            "UNKNOWN_FIELD",
                            key,
                            &child_path,
                            format!("\"{key}\" 包含未知字段 \"{child_key}\"，会被忽略。"),
                            Some(&format!("已知子键：{}。", known_children.join("、"))),
                            Some(DOCS_SETTINGS),
                        );
                    }
                }
            }
            continue;
        }
        push(
            &mut issues,
            "warning",
            "UNKNOWN_KEY",
            key,
            key,
            format!("未知配置项 \"{key}\"：官方文档未定义，Claude Code 可能忽略它（若为未来版本预留可保留）。"),
            Some("检查拼写，或在配置项目录中搜索正确的键名。"),
            Some(DOCS_SETTINGS),
        );
    }

    // 4. Cross-setting checks
    let empty = Map::new();
    let perms = settings.get("permissions").and_then(|v| v.as_object()).unwrap_or(&empty);
    if let Some(mode) = perms.get("defaultMode").and_then(|v| v.as_str()) {
        if (mode == "auto" || mode == "bypassPermissions") && (scope == "project" || scope == "local") {
            push(
                &mut issues,
                "warning",
                "SCOPE_IGNORED",
                "permissions.defaultMode",
                "permissions.defaultMode",
                format!("defaultMode \"{mode}\" 不会从{scope_lbl}生效，请改在用户设置或托管设置中配置。"),
                Some("项目与本地设置只能设置 default / manual / acceptEdits / plan / dontAsk。"),
                Some(DOCS_SETTINGS),
            );
        }
        if mode == "bypassPermissions" && perms.get("disableBypassPermissionsMode").and_then(|v| v.as_str()) == Some("disable") {
            push(
                &mut issues,
                "warning",
                "CONFLICT",
                "permissions.defaultMode",
                "permissions.defaultMode",
                "defaultMode 为 bypassPermissions，但 disableBypassPermissionsMode 为 disable，bypass 模式将被禁用。".into(),
                Some("移除其中一个设置，或改用其他权限模式。"),
                Some(DOCS_SETTINGS),
            );
        }
        if mode == "auto"
            && (settings.get("disableAutoMode").and_then(|v| v.as_str()) == Some("disable")
                || perms.get("disableAutoMode").and_then(|v| v.as_str()) == Some("disable"))
        {
            push(
                &mut issues,
                "warning",
                "CONFLICT",
                "permissions.defaultMode",
                "permissions.defaultMode",
                "defaultMode 为 auto，但 disableAutoMode 为 disable，auto 模式将不可用。".into(),
                Some("移除其中一个设置。"),
                Some(DOCS_SETTINGS),
            );
        }
    }
    let effort_rank = |v: &str| match v {
        "low" => Some(1),
        "medium" => Some(2),
        "high" => Some(3),
        "xhigh" => Some(4),
        "max" => Some(5),
        _ => None,
    };
    if let (Some(el), Some(ml)) = (
        settings.get("effortLevel").and_then(|v| v.as_str()),
        settings.get("maxEffortLevel").and_then(|v| v.as_str()),
    ) {
        if let (Some(er), Some(mr)) = (effort_rank(el), effort_rank(ml)) {
            if er > mr {
                push(
                    &mut issues,
                    "warning",
                    "CONFLICT",
                    "effortLevel",
                    "effortLevel",
                    format!("effortLevel 为 \"{el}\"，高于 maxEffortLevel 的上限 \"{ml}\"，实际推理强度会被上限截断。"),
                    Some("降低 effortLevel 或提高 maxEffortLevel。"),
                    Some(DOCS_SETTINGS),
                );
            }
        }
    }

    // 5. Official JSON Schema deep validation (supplemental, tolerant of schema lag)
    if include_schema {
        let custom_prefixes = [
            "permissions", "hooks", "env", "statusLine", "fileSuggestion", "spinnerVerbs",
            "spinnerTipsOverride", "voice", "autoMode", "worktree",
        ];
        let schema_issues = validate_json_schema(&catalog.settings_schema, settings);
        for si in schema_issues {
            let p = si.path.as_str();
            if !p.is_empty()
                && custom_prefixes.iter().any(|pre| {
                    p == *pre || p.starts_with(&format!("{pre}.")) || p.starts_with(&format!("{pre}["))
                })
            {
                continue;
            }
            if !p.is_empty() && catalog.keys.contains_key(p) {
                continue;
            }
            if si.keyword == "enum" && CRED_MODE_RE.is_match(p) {
                if get_by_path_string(settings, p).and_then(|v| v.as_str()) == Some("mask") {
                    continue;
                }
            }
            if si.keyword == "additionalProperties" && CRED_EXTRA_RE.is_match(p) {
                continue;
            }
            let mut severity = "error";
            let code;
            let p_disp = if p.is_empty() { "(根)" } else { p };
            let mut message = format!("字段 {p_disp} 不符合官方配置 Schema：{}。", si.message);
            let mut hint = "对照配置项详情中的类型、取值范围与示例检查该值。";
            match si.keyword.as_str() {
                "additionalProperties" => {
                    severity = "warning";
                    code = "UNKNOWN_FIELD";
                    message = format!("字段 {p} 不在官方 JSON Schema 中，可能拼写错误或为更新版文档新增字段；Claude Code 可能忽略它。");
                    hint = "检查字段名拼写；如果它来自最新官方文档，可以保留。";
                }
                "type" => code = "INVALID_TYPE",
                "enum" | "const" => code = "INVALID_ENUM",
                "minimum" | "maximum" | "exclusiveMinimum" | "exclusiveMaximum" => code = "OUT_OF_RANGE",
                "required" => code = "FIELD_REQUIRED",
                "uniqueItems" => code = "DUPLICATE_VALUE",
                _ => code = "SCHEMA_VALIDATION",
            }
            issues.push(
                Issue::new(severity, code, p, message)
                    .hint(hint)
                    .doc_url(DOCS_SETTINGS),
            );
        }
    }

    make_result(issues, Some(settings_obj.len()))
}

pub fn validate_mcp_config(config: &Value, catalog: &Catalog) -> ValidationResult {
    crate::validation::mcp::validate_mcp_config(config, catalog)
}

pub fn validate_keybindings_config(config: &Value, catalog: &Catalog) -> ValidationResult {
    crate::validation::keybindings::validate_keybindings(config, catalog)
}
