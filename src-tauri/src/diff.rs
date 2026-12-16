use serde_json::{json, Map, Value};
use std::collections::BTreeSet;

/// Structural diff for JSON-like values. Objects recurse; arrays and primitives compare as leaves.
pub fn diff_objects(before: &Value, after: &Value) -> Vec<Value> {
    let mut changes: Vec<(String, Value)> = Vec::new();

    fn walk(b: &Value, a: &Value, path: &str, changes: &mut Vec<(String, Value)>) {
        if crate::validation::schema::deep_equal(b, a) {
            return;
        }
        if let (Some(bo), Some(ao)) = (b.as_object(), a.as_object()) {
            let mut keys: BTreeSet<String> = BTreeSet::new();
            for k in bo.keys() {
                keys.insert(k.clone());
            }
            for k in ao.keys() {
                keys.insert(k.clone());
            }
            for key in keys {
                let p = if path.is_empty() { key.clone() } else { format!("{path}.{key}") };
                match (bo.get(&key), ao.get(&key)) {
                    (None, Some(av)) => changes.push((p.clone(), json!({"type": "added", "path": p, "after": av}))),
                    (Some(bv), None) => changes.push((p.clone(), json!({"type": "removed", "path": p, "before": bv}))),
                    (Some(bv), Some(av)) => walk(bv, av, &p, changes),
                    (None, None) => {}
                }
            }
            return;
        }
        changes.push((path.to_string(), json!({"type": "changed", "path": path, "before": b, "after": a})));
    }

    walk(before, after, "", &mut changes);
    changes.sort_by(|x, y| x.0.cmp(&y.0));
    changes.into_iter().map(|(_, v)| v).collect()
}

fn split_lines(text: Option<&str>) -> Vec<String> {
    match text {
        None => Vec::new(),
        Some(t) => {
            let s = t.replace("\r\n", "\n");
            if s.is_empty() {
                return Vec::new();
            }
            let body = if let Some(stripped) = s.strip_suffix('\n') { stripped.to_string() } else { s };
            body.split('\n').map(|x| x.to_string()).collect()
        }
    }
}

#[derive(Debug, Clone)]
struct Op {
    kind: &'static str, // context | del | add
    text: String,
    old_no: Option<usize>,
    new_no: Option<usize>,
}

/// Line-based unified diff with context hunks.
pub fn line_diff(before_text: Option<&str>, after_text: Option<&str>, context: usize) -> Value {
    let a = split_lines(before_text);
    let b = split_lines(after_text);
    let n = a.len();
    let m = b.len();

    let mut ops: Vec<Op> = Vec::new();
    if n.saturating_mul(m) > 4_000_000 {
        for (i, text) in a.iter().enumerate() {
            ops.push(Op { kind: "del", text: text.clone(), old_no: Some(i + 1), new_no: None });
        }
        for (j, text) in b.iter().enumerate() {
            ops.push(Op { kind: "add", text: text.clone(), old_no: None, new_no: Some(j + 1) });
        }
    } else {
        let mut dp = vec![vec![0u32; m + 1]; n + 1];
        for i in (0..n).rev() {
            for j in (0..m).rev() {
                dp[i][j] = if a[i] == b[j] {
                    dp[i + 1][j + 1] + 1
                } else {
                    dp[i + 1][j].max(dp[i][j + 1])
                };
            }
        }
        let (mut i, mut j) = (0usize, 0usize);
        while i < n && j < m {
            if a[i] == b[j] {
                ops.push(Op { kind: "context", text: a[i].clone(), old_no: Some(i + 1), new_no: Some(j + 1) });
                i += 1;
                j += 1;
            } else if dp[i + 1][j] >= dp[i][j + 1] {
                ops.push(Op { kind: "del", text: a[i].clone(), old_no: Some(i + 1), new_no: None });
                i += 1;
            } else {
                ops.push(Op { kind: "add", text: b[j].clone(), old_no: None, new_no: Some(j + 1) });
                j += 1;
            }
        }
        while i < n {
            ops.push(Op { kind: "del", text: a[i].clone(), old_no: Some(i + 1), new_no: None });
            i += 1;
        }
        while j < m {
            ops.push(Op { kind: "add", text: b[j].clone(), old_no: None, new_no: Some(j + 1) });
            j += 1;
        }
    }

    let additions = ops.iter().filter(|o| o.kind == "add").count();
    let deletions = ops.iter().filter(|o| o.kind == "del").count();
    let change_idx: Vec<usize> = ops
        .iter()
        .enumerate()
        .filter(|(_, o)| o.kind != "context")
        .map(|(i, _)| i)
        .collect();

    if change_idx.is_empty() {
        let lines: Vec<Value> = ops
            .iter()
            .map(|o| json!({"type": o.kind, "text": o.text, "oldNo": o.old_no, "newNo": o.new_no}))
            .collect();
        return json!({"lines": lines, "additions": 0, "deletions": 0, "hunks": 0, "changed": false});
    }

    let mut ranges: Vec<(usize, usize)> = Vec::new();
    let mut start = change_idx[0];
    let mut end = change_idx[0];
    for &idx in change_idx.iter().skip(1) {
        if idx - end <= context * 2 + 1 {
            end = idx;
        } else {
            ranges.push((start, end));
            start = idx;
            end = idx;
        }
    }
    ranges.push((start, end));

    let mut out: Vec<Value> = Vec::new();
    let mut hunks = 0usize;
    for (s, e) in ranges {
        let from = s.saturating_sub(context);
        let to = (e + context).min(ops.len().saturating_sub(1));
        let slice = &ops[from..=to];

        let mut old_start = 1usize;
        let mut new_start = 1usize;
        if let Some(o) = slice.iter().find(|o| o.old_no.is_some()) {
            old_start = o.old_no.unwrap();
        }
        if let Some(o) = slice.iter().find(|o| o.new_no.is_some()) {
            new_start = o.new_no.unwrap();
        }
        if !slice.iter().any(|o| o.old_no.is_some()) {
            let mut before = from as isize - 1;
            while before >= 0 && ops[before as usize].old_no.is_none() {
                before -= 1;
            }
            old_start = if before >= 0 { ops[before as usize].old_no.unwrap() + 1 } else { 1 };
        }
        if !slice.iter().any(|o| o.new_no.is_some()) {
            let mut before = from as isize - 1;
            while before >= 0 && ops[before as usize].new_no.is_none() {
                before -= 1;
            }
            new_start = if before >= 0 { ops[before as usize].new_no.unwrap() + 1 } else { 1 };
        }
        let old_count = slice.iter().filter(|o| o.kind != "add").count();
        let new_count = slice.iter().filter(|o| o.kind != "del").count();
        out.push(json!({
            "type": "hunk",
            "text": format!("@@ -{old_start},{old_count} +{new_start},{new_count} @@"),
            "oldNo": null,
            "newNo": null,
        }));
        for o in slice {
            let mut obj = Map::new();
            obj.insert("type".into(), json!(o.kind));
            obj.insert("text".into(), json!(o.text));
            if let Some(v) = o.old_no {
                obj.insert("oldNo".into(), json!(v));
            }
            if let Some(v) = o.new_no {
                obj.insert("newNo".into(), json!(v));
            }
            out.push(Value::Object(obj));
        }
        hunks += 1;
    }

    json!({"lines": out, "additions": additions, "deletions": deletions, "hunks": hunks, "changed": true})
}

/// Render a lineDiff result as plain unified-diff text.
pub fn render_line_diff(diff: &Value, before_label: &str, after_label: &str) -> String {
    let mut out = vec![format!("--- {before_label}"), format!("+++ {after_label}")];
    if let Some(lines) = diff.get("lines").and_then(|v| v.as_array()) {
        for line in lines {
            let kind = line.get("type").and_then(|v| v.as_str()).unwrap_or("context");
            let text = line.get("text").and_then(|v| v.as_str()).unwrap_or("");
            match kind {
                "hunk" => out.push(text.to_string()),
                "add" => out.push(format!("+{text}")),
                "del" => out.push(format!("-{text}")),
                _ => out.push(format!(" {text}")),
            }
        }
    }
    out.join("\n")
}
