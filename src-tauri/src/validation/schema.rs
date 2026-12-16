//! Minimal, dependency-free JSON Schema (draft-07 subset) validator.
//! Covers the keywords used by the published Claude Code settings schema.

use regex::Regex;
use serde_json::Value;

#[derive(Debug, Clone)]
pub struct SchemaIssue {
    pub path: String,
    pub keyword: String,
    pub message: String,
}

pub fn is_plain_object(v: &Value) -> bool {
    v.is_object()
}

pub fn type_name(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(n) => {
            if n.is_i64() || n.is_u64() || n.as_f64().map(|f| f.fract() == 0.0).unwrap_or(false) {
                "integer"
            } else {
                "number"
            }
        }
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

pub fn deep_equal(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Null, Value::Null) => true,
        (Value::Bool(x), Value::Bool(y)) => x == y,
        (Value::Number(x), Value::Number(y)) => {
            if let (Some(xf), Some(yf)) = (x.as_f64(), y.as_f64()) {
                xf == yf
            } else {
                x == y
            }
        }
        (Value::String(x), Value::String(y)) => x == y,
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y.iter()).all(|(a, b)| deep_equal(a, b))
        }
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).map(|yv| deep_equal(v, yv)).unwrap_or(false))
        }
        _ => false,
    }
}

pub fn matches_type(value: &Value, ty: &str) -> bool {
    match ty {
        "object" => value.is_object(),
        "array" => value.is_array(),
        "string" => value.is_string(),
        "number" => value.is_number(),
        "integer" => value.is_number() && type_name(value) == "integer",
        "boolean" => value.is_boolean(),
        "null" => value.is_null(),
        _ => true,
    }
}

fn join_path(base: &str, key: &str) -> String {
    if base.is_empty() {
        key.to_string()
    } else {
        format!("{base}.{key}")
    }
}

fn index_path(base: &str, index: usize) -> String {
    format!("{base}[{index}]")
}

fn resolve_pointer<'a>(root: &'a Value, reference: &str) -> Option<&'a Value> {
    if !reference.starts_with("#/") {
        return None;
    }
    let mut node = root;
    for raw in reference[2..].split('/') {
        let part = raw.replace("~1", "/").replace("~0", "~");
        node = match node {
            Value::Object(map) => map.get(&part)?,
            Value::Array(arr) => arr.get(part.parse::<usize>().ok()?)?,
            _ => return None,
        };
    }
    Some(node)
}

fn check(root: &Value, node: &Value, val: &Value, path: &str, issues: &mut Vec<SchemaIssue>) {
    let node_obj = match node.as_object() {
        Some(o) => o,
        None => return,
    };
    if let Some(reference) = node_obj.get("$ref").and_then(|v| v.as_str()) {
        if let Some(target) = resolve_pointer(root, reference) {
            check(root, target, val, path, issues);
        }
        return;
    }

    if let Some(all_of) = node_obj.get("allOf").and_then(|v| v.as_array()) {
        for sub in all_of {
            check(root, sub, val, path, issues);
        }
    }

    if let Some(any_of) = node_obj.get("anyOf").and_then(|v| v.as_array()) {
        let passes = any_of.iter().any(|sub| {
            let mut tmp = Vec::new();
            check(root, sub, val, path, &mut tmp);
            tmp.is_empty()
        });
        if !passes {
            let first_err = find_first_error(root, any_of, val, path);
            let message = match first_err {
                Some(e) => format!("does not match any allowed shape ({e})"),
                None => "does not match any allowed shape".to_string(),
            };
            issues.push(SchemaIssue { path: if path.is_empty() { "$".into() } else { path.into() }, keyword: "anyOf".into(), message });
        }
    }

    if let Some(one_of) = node_obj.get("oneOf").and_then(|v| v.as_array()) {
        let mut passing = 0;
        for sub in one_of {
            let mut tmp = Vec::new();
            check(root, sub, val, path, &mut tmp);
            if tmp.is_empty() {
                passing += 1;
            }
        }
        if passing != 1 {
            issues.push(SchemaIssue {
                path: if path.is_empty() { "$".into() } else { path.into() },
                keyword: "oneOf".into(),
                message: format!("must match exactly one allowed shape (matched {passing})"),
            });
        }
    }

    if let Some(not) = node_obj.get("not") {
        let mut tmp = Vec::new();
        check(root, not, val, path, &mut tmp);
        if tmp.is_empty() {
            issues.push(SchemaIssue {
                path: if path.is_empty() { "$".into() } else { path.into() },
                keyword: "not".into(),
                message: "matches a forbidden shape".into(),
            });
        }
    }

    if let Some(ty) = node_obj.get("type") {
        let types: Vec<String> = match ty {
            Value::String(s) => vec![s.clone()],
            Value::Array(arr) => arr.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect(),
            _ => vec![],
        };
        if !types.is_empty() && !types.iter().any(|t| matches_type(val, t)) {
            issues.push(SchemaIssue {
                path: if path.is_empty() { "$".into() } else { path.into() },
                keyword: "type".into(),
                message: format!("expected {}, received {}", types.join(" | "), type_name(val)),
            });
            return;
        }
    }

    if let Some(c) = node_obj.get("const") {
        if !deep_equal(val, c) {
            issues.push(SchemaIssue {
                path: if path.is_empty() { "$".into() } else { path.into() },
                keyword: "const".into(),
                message: format!("must equal {}", serde_json::to_string(c).unwrap_or_default()),
            });
        }
    }

    if let Some(enum_values) = node_obj.get("enum").and_then(|v| v.as_array()) {
        if !enum_values.iter().any(|e| deep_equal(val, e)) {
            let allowed: Vec<String> = enum_values.iter().map(|e| serde_json::to_string(e).unwrap_or_default()).collect();
            issues.push(SchemaIssue {
                path: if path.is_empty() { "$".into() } else { path.into() },
                keyword: "enum".into(),
                message: format!("must be one of {}", allowed.join(", ")),
            });
        }
    }

    if let Some(s) = val.as_str() {
        if let Some(min) = node_obj.get("minLength").and_then(|v| v.as_f64()) {
            if (s.chars().count() as f64) < min {
                issues.push(SchemaIssue {
                    path: if path.is_empty() { "$".into() } else { path.into() },
                    keyword: "minLength".into(),
                    message: format!("must be at least {min} characters"),
                });
            }
        }
        if let Some(max) = node_obj.get("maxLength").and_then(|v| v.as_f64()) {
            if (s.chars().count() as f64) > max {
                issues.push(SchemaIssue {
                    path: if path.is_empty() { "$".into() } else { path.into() },
                    keyword: "maxLength".into(),
                    message: format!("must be at most {max} characters"),
                });
            }
        }
        if let Some(pattern) = node_obj.get("pattern").and_then(|v| v.as_str()) {
            if let Ok(re) = Regex::new(pattern) {
                if !re.is_match(s) {
                    issues.push(SchemaIssue {
                        path: if path.is_empty() { "$".into() } else { path.into() },
                        keyword: "pattern".into(),
                        message: format!("does not match pattern {pattern}"),
                    });
                }
            }
        }
    }

    if let Some(num) = val.as_f64() {
        if val.is_number() {
            if let Some(min) = node_obj.get("minimum").and_then(|v| v.as_f64()) {
                if num < min {
                    issues.push(SchemaIssue {
                        path: if path.is_empty() { "$".into() } else { path.into() },
                        keyword: "minimum".into(),
                        message: format!("must be >= {min}"),
                    });
                }
            }
            if let Some(max) = node_obj.get("maximum").and_then(|v| v.as_f64()) {
                if num > max {
                    issues.push(SchemaIssue {
                        path: if path.is_empty() { "$".into() } else { path.into() },
                        keyword: "maximum".into(),
                        message: format!("must be <= {max}"),
                    });
                }
            }
            if let Some(min) = node_obj.get("exclusiveMinimum").and_then(|v| v.as_f64()) {
                if num <= min {
                    issues.push(SchemaIssue {
                        path: if path.is_empty() { "$".into() } else { path.into() },
                        keyword: "exclusiveMinimum".into(),
                        message: format!("must be > {min}"),
                    });
                }
            }
            if let Some(max) = node_obj.get("exclusiveMaximum").and_then(|v| v.as_f64()) {
                if num >= max {
                    issues.push(SchemaIssue {
                        path: if path.is_empty() { "$".into() } else { path.into() },
                        keyword: "exclusiveMaximum".into(),
                        message: format!("must be < {max}"),
                    });
                }
            }
            if let Some(mult) = node_obj.get("multipleOf").and_then(|v| v.as_f64()) {
                if mult > 0.0 {
                    let q = num / mult;
                    if (q - q.round()).abs() > 1e-9 {
                        issues.push(SchemaIssue {
                            path: if path.is_empty() { "$".into() } else { path.into() },
                            keyword: "multipleOf".into(),
                            message: format!("must be a multiple of {mult}"),
                        });
                    }
                }
            }
        }
    }

    if let Some(arr) = val.as_array() {
        if let Some(min) = node_obj.get("minItems").and_then(|v| v.as_u64()) {
            if (arr.len() as u64) < min {
                issues.push(SchemaIssue {
                    path: if path.is_empty() { "$".into() } else { path.into() },
                    keyword: "minItems".into(),
                    message: format!("must contain at least {min} items"),
                });
            }
        }
        if let Some(max) = node_obj.get("maxItems").and_then(|v| v.as_u64()) {
            if (arr.len() as u64) > max {
                issues.push(SchemaIssue {
                    path: if path.is_empty() { "$".into() } else { path.into() },
                    keyword: "maxItems".into(),
                    message: format!("must contain at most {max} items"),
                });
            }
        }
        if node_obj.get("uniqueItems").and_then(|v| v.as_bool()) == Some(true) {
            for i in 0..arr.len() {
                for j in 0..i {
                    if deep_equal(&arr[i], &arr[j]) {
                        issues.push(SchemaIssue {
                            path: index_path(path, i),
                            keyword: "uniqueItems".into(),
                            message: "must not contain duplicate items".into(),
                        });
                        break;
                    }
                }
            }
        }
        if let Some(items) = node_obj.get("items") {
            if let Some(schema_arr) = items.as_array() {
                for i in 0..arr.len().min(schema_arr.len()) {
                    check(root, &schema_arr[i], &arr[i], &index_path(path, i), issues);
                }
            } else if items.is_object() {
                for (i, item) in arr.iter().enumerate() {
                    check(root, items, item, &index_path(path, i), issues);
                }
            }
        }
    }

    if let Some(obj) = val.as_object() {
        if let Some(required) = node_obj.get("required").and_then(|v| v.as_array()) {
            for req in required.iter().filter_map(|v| v.as_str()) {
                if !obj.contains_key(req) {
                    issues.push(SchemaIssue {
                        path: join_path(path, req),
                        keyword: "required".into(),
                        message: format!("missing required property \"{req}\""),
                    });
                }
            }
        }
        let props = node_obj.get("properties").and_then(|v| v.as_object());
        for (key, value) in obj {
            if let Some(prop_schema) = props.and_then(|p| p.get(key)) {
                check(root, prop_schema, value, &join_path(path, key), issues);
                continue;
            }
            let mut matched_pattern = false;
            if let Some(patterns) = node_obj.get("patternProperties").and_then(|v| v.as_object()) {
                for (pat, sub) in patterns {
                    if let Ok(re) = Regex::new(pat) {
                        if re.is_match(key) {
                            matched_pattern = true;
                            check(root, sub, value, &join_path(path, key), issues);
                        }
                    }
                }
            }
            if matched_pattern {
                continue;
            }
            match node_obj.get("additionalProperties") {
                Some(Value::Bool(false)) => {
                    issues.push(SchemaIssue {
                        path: join_path(path, key),
                        keyword: "additionalProperties".into(),
                        message: format!("unexpected property \"{key}\""),
                    });
                }
                Some(extra) if extra.is_object() => {
                    check(root, extra, value, &join_path(path, key), issues);
                }
                _ => {}
            }
        }
    }
}

fn find_first_error(root: &Value, branches: &[Value], val: &Value, path: &str) -> Option<String> {
    for sub in branches {
        let mut tmp = Vec::new();
        check(root, sub, val, path, &mut tmp);
        if let Some(first) = tmp.first() {
            return Some(format!("{}: {}", first.path, first.message));
        }
    }
    None
}

pub fn validate_json_schema(schema: &Value, value: &Value) -> Vec<SchemaIssue> {
    let mut issues = Vec::new();
    check(schema, schema, value, "", &mut issues);
    issues
}

/// Read a value using the JS-style bracket/dot path string (e.g. `sandbox.credentials.files[0].mode`).
pub fn get_by_path_string<'a>(root: &'a Value, path: &str) -> Option<&'a Value> {
    let re = Regex::new(r"[^.\[\]]+|\[\d+\]").unwrap();
    let mut cur = root;
    for m in re.find_iter(path) {
        let token = m.as_str();
        if let Some(inner) = token.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
            let idx: usize = inner.parse().ok()?;
            cur = cur.as_array()?.get(idx)?;
        } else {
            cur = cur.as_object()?.get(token)?;
        }
    }
    Some(cur)
}
