use crate::models::{Issue, ValidationResult, ValidationStats};
use std::collections::{BTreeMap, HashSet};

pub mod env_rules;
pub mod hooks;
pub mod keybindings;
pub mod mcp;
pub mod permissions;
pub mod schema;
pub mod settings;

pub use settings::validate_settings;

/// Normalize issues into the shared validation result shape.
pub fn make_result(issues: Vec<Issue>, keys: Option<usize>) -> ValidationResult {
    let mut normalized: Vec<Issue> = issues
        .into_iter()
        .map(|mut i| {
            if i.severity.is_empty() {
                i.severity = "error".to_string();
            }
            if i.code.is_empty() {
                i.code = "ISSUE".to_string();
            }
            i
        })
        .collect();

    let mut seen: HashSet<String> = HashSet::new();
    let mut unique: Vec<Issue> = Vec::new();
    for issue in normalized.drain(..) {
        let k = format!("{}|{}|{}|{}", issue.severity, issue.code, issue.path, issue.message);
        if seen.insert(k) {
            unique.push(issue);
        }
    }

    let rank = |s: &str| match s {
        "error" => 0,
        "warning" => 1,
        "info" => 2,
        _ => 9,
    };
    unique.sort_by(|a, b| {
        let s = rank(&a.severity).cmp(&rank(&b.severity));
        if s != std::cmp::Ordering::Equal {
            s
        } else {
            a.path.cmp(&b.path)
        }
    });

    let errors: Vec<Issue> = unique.iter().filter(|i| i.severity == "error").cloned().collect();
    let warnings: Vec<Issue> = unique.iter().filter(|i| i.severity == "warning").cloned().collect();
    let infos: Vec<Issue> = unique.iter().filter(|i| i.severity == "info").cloned().collect();
    let mut by_path: BTreeMap<String, Vec<Issue>> = BTreeMap::new();
    for issue in &unique {
        by_path.entry(issue.path.clone()).or_default().push(issue.clone());
    }

    ValidationResult {
        ok: errors.is_empty(),
        stats: ValidationStats {
            errors: errors.len(),
            warnings: warnings.len(),
            infos: infos.len(),
            keys,
        },
        issues: unique,
        errors,
        warnings,
        infos,
        by_path,
    }
}

pub fn simple_issue(severity: &str, code: &str, path: &str, message: impl Into<String>) -> Issue {
    Issue::new(severity, code, path, message)
}
