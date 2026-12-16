use super::{
    cached_regex, format_js_number, has, is_object, js_string_coerce, js_strict_equal, js_truthy, join,
    push_error, push_warning, utf16_len,
};
use crate::catalog::Catalog;
use crate::models::Issue;
use serde_json::Value;

fn type_matches(val: &Value, ty: &Value) -> bool {
    let Some(t) = ty.as_str() else { return false };
    match t {
        "array" => val.is_array(),
        "object" => is_object(val),
        "integer" => val.as_f64().map(|f| f.is_finite() && f.fract() == 0.0).unwrap_or(false),
        "number" => val.as_f64().map(|f| f.is_finite()).unwrap_or(false),
        "null" => val.is_null(),
        "string" => val.is_string(),
        "boolean" => val.is_boolean(),
        _ => false,
    }
}

fn type_name(t: &str) -> &str {
    match t {
        "string" => "字符串",
        "number" => "数字",
        "integer" => "整数",
        "boolean" => "布尔值",
        "object" => "对象",
        "array" => "数组",
        "null" => "null",
        _ => "未知",
    }
}

fn value_type_matches(input: &Value, ty: Option<&Value>) -> bool {
    match ty {
        Some(t) => type_matches(input, t),
        None => false,
    }
}

struct Candidate<'a> {
    notes: Vec<Issue>,
    matched: bool,
    fits: bool,
    errors: usize,
    part: &'a Value,
}

pub fn verify(input: &Value, node: &Value, catalog: &Catalog, path: &str, out: &mut Vec<Issue>) {
    let s = catalog.resolve_schema(node);
    let fail = |out: &mut Vec<Issue>, message: String, at: &str| {
        push_error(out, at.to_string(), message);
    };

    let union = match s.get("anyOf") {
        Some(v) if !v.is_null() => Some(v),
        _ => match s.get("oneOf") {
            Some(v) if !v.is_null() => Some(v),
            _ => None,
        },
    };
    if let Some(union_val) = union {
        let union_arr = union_val.as_array().cloned().unwrap_or_default();
        let mut candidates: Vec<Candidate> = Vec::new();
        for part in &union_arr {
            let mut notes = Vec::new();
            verify(input, part, catalog, path, &mut notes);
            let mut matched = false;
            for prop in ["type", "source"] {
                if has(input, prop) {
                    let want = part
                        .get("properties")
                        .and_then(|p| p.get(prop))
                        .and_then(|p| p.get("const"));
                    if let Some(w) = want {
                        if let Some(have) = input.get(prop) {
                            if js_strict_equal(w, have) {
                                matched = true;
                            }
                        }
                    }
                }
            }
            let fits = value_type_matches(input, part.get("type"));
            let errors = notes.iter().filter(|x| x.level == "error").count();
            candidates.push(Candidate {
                notes,
                matched,
                fits,
                errors,
                part,
            });
        }
        candidates.sort_by(|a, b| {
            let a_match = i32::from(a.matched);
            let b_match = i32::from(b.matched);
            let a_fits = i32::from(a.fits);
            let b_fits = i32::from(b.fits);
            b_match
                .cmp(&a_match)
                .then(b_fits.cmp(&a_fits))
                .then(a.errors.cmp(&b.errors))
                .then(a.notes.len().cmp(&b.notes.len()))
        });
        let best_errors = candidates.first().map(|c| c.errors).unwrap_or(0);
        let best_match = candidates.first().map(|c| c.matched).unwrap_or(false);
        if best_errors > 0 && !best_match && is_object(input) {
            let all_objects = candidates
                .iter()
                .all(|c| c.part.get("type").and_then(|v| v.as_str()) == Some("object"));
            if all_objects {
                for prop in ["type", "source"] {
                    let values: Vec<Option<&Value>> = union_arr
                        .iter()
                        .map(|x| x.get("properties").and_then(|p| p.get(prop)).and_then(|p| p.get("const")))
                        .collect();
                    if values.iter().all(|v| v.map(js_truthy).unwrap_or(false)) {
                        let list: Vec<String> = values
                            .iter()
                            .filter_map(|v| v.map(js_string_coerce))
                            .collect();
                        fail(out, format!("请选择 {}", list.join(" / ")), &join(path, prop));
                        return;
                    }
                }
            }
        }
        if best_errors > 0
            && union_arr.iter().all(|x| {
                x.get("type")
                    .map(|t| js_truthy(t) && !value_type_matches(input, Some(t)))
                    .unwrap_or(false)
            })
        {
            // Preserve the order in which unique types first appear (matches JS Set).
            let mut ordered: Vec<String> = Vec::new();
            for x in &union_arr {
                if let Some(t) = x.get("type").and_then(|v| v.as_str()) {
                    let n = type_name(t).to_string();
                    if !ordered.contains(&n) {
                        ordered.push(n);
                    }
                }
            }
            fail(out, format!("应为{}", ordered.join("或")), path);
            return;
        }
        if s.get("oneOf").map(js_truthy).unwrap_or(false)
            && candidates.iter().filter(|c| c.errors == 0).count() > 1
        {
            fail(out, "请只保留一种配置形式".into(), path);
            return;
        }
        if let Some(best) = candidates.into_iter().next() {
            out.extend(best.notes);
        }
        return;
    }

    if let Some(ty) = s.get("type") {
        if js_truthy(ty) {
            let types: Vec<&Value> = match ty {
                Value::Array(a) => a.iter().collect(),
                other => vec![other],
            };
            if !types.iter().any(|t| type_matches(input, t)) {
                let names: Vec<&str> = types
                    .iter()
                    .filter_map(|t| t.as_str())
                    .map(type_name)
                    .collect();
                fail(out, format!("应为{}", names.join("或")), path);
                return;
            }
        }
    }

    let mut enum_failed = false;
    if let Some(en) = s.get("enum").and_then(|v| v.as_array()) {
        if !en.iter().any(|v| js_strict_equal(v, input)) {
            if path.starts_with("env.") {
                let on_off_re = cached_regex("(?i)^(1|0|true|false)$").unwrap();
                let on_off = en.iter().all(|v| on_off_re.is_match(&js_string_coerce(v)));
                let joined: Vec<String> = en.iter().map(js_string_coerce).collect();
                if js_truthy(input) {
                    let val = js_string_coerce(input);
                    let ok = cached_regex("(?i)^(1|0|true|false|yes|no|on|off)$")
                        .map(|r| r.is_match(&val))
                        .unwrap_or(false);
                    if !on_off || !ok {
                        push_warning(
                            out,
                            path.to_string(),
                            format!("建议值为 {}，其他值请参照文档确认", joined.join(" / ")),
                        );
                    }
                }
                return;
            }
            let joined: Vec<String> = en.iter().map(js_string_coerce).collect();
            fail(out, format!("可选值为 {}", joined.join(" / ")), path);
            enum_failed = true;
        }
    }
    if enum_failed {
        return;
    }

    if let Some(c) = s.get("const") {
        if has(s, "const") {
            if let Some(c) = Some(c) {
                if !js_strict_equal(input, c) {
                    fail(out, format!("必须为 {}", crate::fsutil::compact_json(c)), path);
                }
            }
        }
    }

    if let Some(text) = input.as_str() {
        if let Some(n) = s.get("minLength").and_then(|v| v.as_f64()) {
            if n > 0.0 && (utf16_len(text) as f64) < n {
                fail(out, "请填写非空内容".into(), path);
            }
        }
        if let Some(n) = s.get("maxLength").and_then(|v| v.as_f64()) {
            if n > 0.0 && (utf16_len(text) as f64) > n {
                fail(out, format!("最多填写 {} 个字符", format_js_number(n)), path);
            }
        }
        if let Some(pat) = s.get("pattern").and_then(|v| v.as_str()) {
            let ok = cached_regex(pat).map(|r| r.is_match(text)).unwrap_or(false);
            if !ok {
                let msg = if pat == "^https://" {
                    "请填写 HTTPS 地址".to_string()
                } else if pat == "^https?://" {
                    "请填写 HTTP 或 HTTPS 地址".to_string()
                } else {
                    format!("格式不符合要求 {pat}")
                };
                fail(out, msg, path);
            }
        }
        if s.get("format").and_then(|v| v.as_str()) == Some("uri") {
            if url::Url::parse(text).is_err() {
                fail(out, "请输入完整的 URL".into(), path);
            }
        }
        if s.get("format").and_then(|v| v.as_str()) == Some("uuid") {
            let ok = cached_regex("(?i)^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$")
                .map(|r| r.is_match(text))
                .unwrap_or(false);
            if !ok {
                fail(out, "请输入标准 UUID".into(), path);
            }
        }
    }

    if let Some(x) = input.as_f64() {
        if input.is_number() || matches!(input, Value::Number(_)) {
            if let Some(min) = s.get("minimum").and_then(|v| v.as_f64()) {
                if x < min {
                    fail(out, format!("最小值为 {}", format_js_number(min)), path);
                }
            }
            if let Some(max) = s.get("maximum").and_then(|v| v.as_f64()) {
                if x > max {
                    fail(out, format!("最大值为 {}", format_js_number(max)), path);
                }
            }
            if let Some(ex) = s.get("exclusiveMinimum").and_then(|v| v.as_f64()) {
                if x <= ex {
                    fail(out, format!("必须大于 {}", format_js_number(ex)), path);
                }
            }
        }
    }

    if let Some(arr) = input.as_array() {
        if let Some(min) = s.get("minItems").and_then(|v| v.as_f64()) {
            if (arr.len() as f64) < min {
                fail(out, format!("至少需要 {} 项", format_js_number(min)), path);
            }
        }
        if let Some(max) = s.get("maxItems").and_then(|v| v.as_f64()) {
            if (arr.len() as f64) > max {
                fail(out, format!("最多可填 {} 项", format_js_number(max)), path);
            }
        }
        let unique = s.get("uniqueItems").map(js_truthy).unwrap_or(false);
        let mut seen_primitives: Vec<String> = Vec::new();
        for (i, v) in arr.iter().enumerate() {
            let child = join(path, &i.to_string());
            if unique {
                let key = match v {
                    Value::String(x) => format!("s:{x}"),
                    Value::Bool(x) => format!("b:{x}"),
                    Value::Null => "null".into(),
                    Value::Number(n) => format!("n:{}", n.as_f64().map(|f| f.to_string()).unwrap_or_else(|| n.to_string())),
                    _ => String::new(),
                };
                if !key.is_empty() {
                    if seen_primitives.contains(&key) {
                        push_warning(out, child.clone(), "此项重复，可删除");
                    }
                    seen_primitives.push(key);
                }
            }
            if let Some(items) = s.get("items") {
                verify(v, items, catalog, &child, out);
            }
        }
    } else if is_object(input) {
        let obj = input.as_object().unwrap();
        if let Some(req) = s.get("required").and_then(|v| v.as_array()) {
            for key in req {
                if let Some(key) = key.as_str() {
                    if !obj.contains_key(key) {
                        fail(out, format!("缺少必填项 {key}"), &join(path, key));
                    }
                }
            }
        }
        let s_props = s.get("properties").and_then(|v| v.as_object());
        for (key, value) in obj {
            let child = join(path, key);
            if let Some(pn) = s.get("propertyNames") {
                let key_val = Value::String(key.clone());
                verify(&key_val, pn, catalog, &child, out);
            }
            if let Some(prop_schema) = s_props.and_then(|p| p.get(key)) {
                verify(value, prop_schema, catalog, &child, out);
            } else if let Some(ap) = s.get("additionalProperties") {
                if ap == &Value::Bool(false) {
                    if path == "hooks" {
                        fail(out, "未知的钩子事件，请检查名称和大小写".into(), &child);
                    } else {
                        push_warning(out, child.clone(), "未收录的配置项，将保留原值，请核对 Claude Code 版本");
                    }
                } else if is_object(ap) {
                    verify(value, ap, catalog, &child, out);
                }
            }
        }
    }
}
