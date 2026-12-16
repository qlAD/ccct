use crate::catalog::Catalog;
use crate::error::{AppError, AppResult};
use crate::fsutil::{json_pretty, now_iso};
use crate::models::{CreateProfileInput, ExportContent, Profile, UpdateProfileInput};
use crate::paths::WorkspacePaths;
use crate::services::profile_service::{
    create_profile, get_profile, list_profiles, update_profile,
};
use crate::services::workspace::{
    effective_config, read_keybindings, read_mcp, read_scopes, save_keybindings, save_mcp,
};
use crate::validation::settings::validate_settings;
use rusqlite::Connection;
use serde_json::{json, Map, Value};

#[derive(Debug)]
pub struct DetectedImport {
    pub kind: String,
    pub data: Value,
}

fn normalize_profile_payload(p: &Value, fallback_name: &str) -> AppResult<Value> {
    let obj = p
        .as_object()
        .ok_or_else(|| AppError::new(400, "INVALID_IMPORT", "方案条目必须是 JSON 对象。"))?;
    let settings = match obj.get("settings") {
        None => json!({}),
        Some(v) if v.is_object() => v.clone(),
        Some(_) => {
            let nm = obj.get("name").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or(fallback_name);
            return Err(AppError::new(
                400,
                "INVALID_IMPORT",
                format!("方案 \"{nm}\" 的 settings 必须是 JSON 对象。"),
            ));
        }
    };
    let name = obj
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| fallback_name.to_string());
    let description = obj.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let tags: Vec<String> = obj
        .get("tags")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default();
    let mut out = Map::new();
    out.insert("name".into(), json!(name));
    out.insert("description".into(), json!(description));
    out.insert("tags".into(), json!(tags));
    out.insert("settings".into(), settings);
    if let Some(tid) = obj.get("templateId").filter(|v| !v.is_null() && v.as_str().map(|s| !s.is_empty()).unwrap_or(false)) {
        out.insert("templateId".into(), tid.clone());
    }
    Ok(Value::Object(out))
}

fn validate_envelope(data: &Value, expected: &str) -> AppResult<DetectedImport> {
    if expected == "bundle" {
        let ok = data.get("kind").and_then(|v| v.as_str()) == Some("ccct-bundle")
            && data.get("profiles").map(|v| v.is_array()).unwrap_or(false);
        if !ok {
            return Err(AppError::new(
                400,
                "INVALID_IMPORT",
                "方案包格式无效：需要 { \"kind\": \"ccct-bundle\", \"profiles\": [...] }。",
            ));
        }
        let mut profiles = Vec::new();
        if let Some(arr) = data.get("profiles").and_then(|v| v.as_array()) {
            for (i, p) in arr.iter().enumerate() {
                profiles.push(normalize_profile_payload(p, &format!("导入方案 {}", i + 1))?);
            }
        }
        let mut out = data.as_object().cloned().unwrap_or_default();
        out.insert("profiles".into(), Value::Array(profiles));
        return Ok(DetectedImport { kind: "bundle".into(), data: Value::Object(out) });
    }
    if expected == "profile" {
        let ok = data.get("kind").and_then(|v| v.as_str()) == Some("ccct-profile")
            && data.get("profile").map(|v| v.is_object()).unwrap_or(false);
        if !ok {
            return Err(AppError::new(
                400,
                "INVALID_IMPORT",
                "单方案格式无效：需要 { \"kind\": \"ccct-profile\", \"profile\": { ... } }。",
            ));
        }
        let profile = normalize_profile_payload(data.get("profile").unwrap(), "导入方案")?;
        let mut out = data.as_object().cloned().unwrap_or_default();
        out.insert("profile".into(), profile);
        return Ok(DetectedImport { kind: "profile".into(), data: Value::Object(out) });
    }
    Err(AppError::new(400, "UNSUPPORTED_IMPORT", format!("不支持的导入类型：{expected}")))
}

pub fn detect_import(text: &str, catalog: &Catalog, forced_kind: Option<&str>) -> AppResult<DetectedImport> {
    if text.trim().is_empty() {
        return Err(AppError::new(400, "EMPTY_IMPORT", "导入内容为空，请粘贴 JSON 或选择文件。"));
    }
    let data: Value = serde_json::from_str(text)
        .map_err(|e| AppError::new(400, "INVALID_JSON", format!("导入内容不是合法的 JSON：{e}")))?;
    if !data.is_object() {
        return Err(AppError::new(400, "UNSUPPORTED_IMPORT", "导入内容必须是 JSON 对象（不能是数组、字符串或数字）。"));
    }
    if let Some(kind) = forced_kind {
        let allowed = ["settings", "global", "mcp", "keybindings", "profile", "bundle"];
        if !allowed.contains(&kind) {
            return Err(AppError::new(
                400,
                "INVALID_KIND",
                format!("不支持的导入类型：{kind}（可用：settings、global、mcp、keybindings、profile、bundle）。"),
            ));
        }
        if kind == "bundle" || kind == "profile" {
            return validate_envelope(&data, kind);
        }
        return Ok(DetectedImport { kind: kind.to_string(), data });
    }
    if data.get("kind").and_then(|v| v.as_str()) == Some("ccct-bundle") {
        return validate_envelope(&data, "bundle");
    }
    if data.get("kind").and_then(|v| v.as_str()) == Some("ccct-profile") {
        return validate_envelope(&data, "profile");
    }
    if data.get("kind").and_then(|v| v.as_str()) == Some("ccct-effective") {
        if let Some(settings) = data.get("settings").filter(|v| v.is_object()) {
            return Ok(DetectedImport { kind: "settings".into(), data: settings.clone() });
        }
    }

    let obj = data.as_object().unwrap();
    let keys: Vec<&String> = obj.keys().collect();
    let known_settings = |k: &str| catalog.setting(k).is_some();
    if keys.iter().any(|k| *k == "mcpServers") && keys.iter().all(|k| *k == "mcpServers" || !known_settings(k)) {
        return Ok(DetectedImport { kind: "mcp".into(), data });
    }
    if keys.iter().any(|k| *k == "bindings")
        && keys
            .iter()
            .all(|k| ["$schema", "$docs", "bindings"].contains(&k.as_str()) || !known_settings(k))
    {
        return Ok(DetectedImport { kind: "keybindings".into(), data });
    }
    if !keys.is_empty()
        && keys.iter().all(|k| {
            catalog
                .setting(k)
                .map(|e| {
                    let scopes = catalog.entry_scopes(e);
                    scopes.len() == 1 && scopes[0] == "global"
                })
                .unwrap_or(false)
        })
    {
        return Ok(DetectedImport { kind: "global".into(), data });
    }
    Ok(DetectedImport { kind: "settings".into(), data })
}

/// Deep-merge settings; objects merge recursively, arrays union (deduped), incoming scalars win.
pub fn merge_settings(base: &Value, incoming: &Value) -> Value {
    if let (Some(b), Some(i)) = (base.as_object(), incoming.as_object()) {
        let mut out = b.clone();
        for (k, v) in i {
            if let Some(existing) = out.get(k).cloned() {
                out.insert(k.clone(), merge_settings(&existing, v));
            } else {
                out.insert(k.clone(), v.clone());
            }
        }
        return Value::Object(out);
    }
    if let (Some(b), Some(i)) = (base.as_array(), incoming.as_array()) {
        let mut out = b.clone();
        for item in i {
            if !out.iter().any(|x| crate::validation::schema::deep_equal(x, item)) {
                out.push(item.clone());
            }
        }
        return Value::Array(out);
    }
    incoming.clone()
}

/// Merge keybindings blocks per context (incoming bindings win).
pub fn merge_keybindings(base: &Value, incoming: &Value) -> Value {
    let mut out = match base.as_object() {
        Some(o) => o.clone(),
        None => {
            let mut m = Map::new();
            m.insert("bindings".into(), json!([]));
            m
        }
    };
    if !out.get("bindings").map(|v| v.is_array()).unwrap_or(false) {
        out.insert("bindings".into(), json!([]));
    }
    if let Some(inc_obj) = incoming.as_object() {
        for (k, v) in inc_obj {
            if k != "bindings" && !out.contains_key(k) {
                out.insert(k.clone(), v.clone());
            }
        }
    }
    let incoming_blocks = incoming.get("bindings").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let mut blocks = out.get("bindings").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    for block in incoming_blocks {
        if !block.is_object() {
            blocks.push(block);
            continue;
        }
        let ctx = block.get("context").cloned();
        let inc_bindings = block.get("bindings").filter(|v| v.is_object());
        let existing_idx = blocks.iter().position(|b| {
            b.is_object()
                && b.get("context") == ctx.as_ref()
                && ctx.is_some()
                && b.get("bindings").map(|x| x.is_object()).unwrap_or(false)
        });
        if let (Some(idx), Some(inc_b)) = (existing_idx, inc_bindings) {
            if let Some(existing_bindings) = blocks[idx].get_mut("bindings").and_then(|v| v.as_object_mut()) {
                for (k, v) in inc_b.as_object().unwrap() {
                    existing_bindings.insert(k.clone(), v.clone());
                }
            }
        } else {
            blocks.push(block);
        }
    }
    out.insert("bindings".into(), Value::Array(blocks));
    Value::Object(out)
}

pub fn export_profile(profile: &Profile) -> Value {
    let mut p = Map::new();
    p.insert("name".into(), json!(profile.name));
    p.insert("description".into(), json!(profile.description));
    p.insert("tags".into(), json!(profile.tags));
    p.insert("settings".into(), profile.settings.clone());
    if let Some(tid) = &profile.template_id {
        if !tid.is_empty() {
            p.insert("templateId".into(), json!(tid));
        }
    }
    json!({
        "kind": "ccct-profile",
        "version": 1,
        "exportedAt": now_iso(),
        "profile": Value::Object(p),
    })
}

pub fn export_bundle(profiles: &[Profile]) -> Value {
    let list: Vec<Value> = profiles
        .iter()
        .map(|p| {
            let mut v = export_profile(p);
            v.get_mut("profile").cloned().unwrap_or(json!({}))
        })
        .collect();
    json!({
        "kind": "ccct-bundle",
        "version": 1,
        "exportedAt": now_iso(),
        "profiles": list,
    })
}

pub fn serialize_export(value: &Value) -> String {
    json_pretty(value)
}

fn slugify(s: &str) -> String {
    let lower = s.to_lowercase();
    let mut out = String::new();
    let mut last_dash = false;
    for ch in lower.chars() {
        let allowed = ch.is_ascii_lowercase() || ch.is_ascii_digit() || ('\u{4e00}'..='\u{9fff}').contains(&ch);
        if allowed {
            out.push(ch);
            last_dash = false;
        } else if !last_dash {
            out.push('-');
            last_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    let sliced: String = trimmed.chars().take(40).collect();
    if sliced.is_empty() { "profile".to_string() } else { sliced }
}

pub fn import_into_workspace(
    conn: &Connection,
    paths: &WorkspacePaths,
    catalog: &Catalog,
    text: &str,
    kind: Option<&str>,
    mode: Option<&str>,
    profile_id: Option<&str>,
    name: Option<&str>,
    mcp_scope: Option<&str>,
) -> AppResult<Value> {
    let detected = detect_import(text, catalog, kind)?;
    let data = detected.data;
    let k = detected.kind.as_str();
    let mode = mode.unwrap_or("new");
    let mcp_scope = mcp_scope.unwrap_or("project");

    if k == "mcp" {
        if !["new", "merge", "replace"].contains(&mode) {
            return Err(AppError::new(400, "INVALID_MODE", "导入模式必须是 new、merge 或 replace。"));
        }
        let effective_mode = if mode == "new" { "replace" } else { mode };
        let mut payload = data.clone();
        if effective_mode == "merge" {
            let existing = read_mcp(mcp_scope, paths, catalog)?;
            if existing.get("targetCorrupt").and_then(|v| v.as_bool()).unwrap_or(false) {
                return Err(AppError::new(409, "TARGET_CORRUPT", "目标文件不是合法 JSON，无法合并 MCP 配置。"));
            }
            let base = existing.get("config").cloned().unwrap_or_else(|| json!({ "mcpServers": {} }));
            let mut merged = base.as_object().cloned().unwrap_or_default();
            if let Some(inc_obj) = data.as_object() {
                for (kk, vv) in inc_obj {
                    if kk != "mcpServers" {
                        merged.insert(kk.clone(), vv.clone());
                    }
                }
            }
            let mut servers = base.get("mcpServers").and_then(|v| v.as_object()).cloned().unwrap_or_default();
            if let Some(inc_servers) = data.get("mcpServers").and_then(|v| v.as_object()) {
                for (kk, vv) in inc_servers {
                    servers.insert(kk.clone(), vv.clone());
                }
            }
            merged.insert("mcpServers".into(), Value::Object(servers));
            payload = Value::Object(merged);
        }
        let result = save_mcp(conn, paths, catalog, mcp_scope, &payload)?;
        let validation = result.get("validation").cloned().unwrap_or(Value::Null);
        return Ok(json!({
            "kind": "mcp",
            "mode": effective_mode,
            "result": result,
            "validation": validation,
        }));
    }

    if k == "keybindings" {
        if !["new", "merge", "replace"].contains(&mode) {
            return Err(AppError::new(400, "INVALID_MODE", "导入模式必须是 new、merge 或 replace。"));
        }
        let effective_mode = if mode == "new" { "replace" } else { mode };
        let mut payload = data.clone();
        if effective_mode == "merge" {
            let existing = read_keybindings(paths, catalog);
            let base_cfg = existing.get("config").cloned().unwrap_or_else(|| json!({ "bindings": [] }));
            payload = merge_keybindings(&base_cfg, &data);
        }
        let result = save_keybindings(conn, paths, catalog, &payload)?;
        let validation = result.get("validation").cloned().unwrap_or(Value::Null);
        return Ok(json!({
            "kind": "keybindings",
            "mode": effective_mode,
            "result": result,
            "validation": validation,
        }));
    }

    if k == "bundle" {
        if mode != "new" && mode != "merge" && mode != "replace" {
            return Err(AppError::new(400, "INVALID_MODE", "方案包只支持作为新方案导入。"));
        }
        let mut profiles_out: Vec<Value> = Vec::new();
        let entries = data.get("profiles").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        for entry in entries {
            let input = CreateProfileInput {
                name: entry.get("name").cloned(),
                description: entry.get("description").cloned(),
                tags: entry.get("tags").cloned(),
                settings: entry.get("settings").cloned(),
                template_id: entry.get("templateId").and_then(|v| v.as_str()).map(|s| s.to_string()),
            };
            let profile = create_profile(conn, catalog, input)?;
            let validation = validate_settings(&profile.settings, "user", catalog, true);
            let mut pv = serde_json::to_value(&profile).unwrap_or_else(|_| json!({}));
            if let Some(obj) = pv.as_object_mut() {
                obj.insert("validation".into(), serde_json::to_value(&validation).unwrap_or(Value::Null));
            }
            profiles_out.push(pv);
        }
        return Ok(json!({ "kind": "bundle", "mode": "new", "profiles": profiles_out }));
    }

    let (meta, payload_settings) = if k == "profile" {
        let m = data.get("profile").cloned().unwrap_or_else(|| json!({}));
        let s = m.get("settings").cloned().unwrap_or_else(|| json!({}));
        (Some(m), s)
    } else {
        (None, data.clone())
    };

    if mode == "new" {
        let stamp = chrono::Utc::now().format("%m-%d %H:%M").to_string();
        let final_name = match name {
            Some(n) if !n.trim().is_empty() => n.trim().to_string(),
            _ => meta
                .as_ref()
                .and_then(|m| m.get("name"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("导入方案 {stamp}")),
        };
        let description = match meta.as_ref().and_then(|m| m.get("description")) {
            Some(Value::String(s)) => s.clone(),
            _ => if k == "global" { "从全局配置 JSON 导入" } else { "从 settings JSON 导入" }.to_string(),
        };
        let tags: Vec<String> = match meta.as_ref().and_then(|m| m.get("tags")) {
            Some(Value::Array(arr)) => arr.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect(),
            _ => vec!["导入".to_string()],
        };
        let template_id = meta
            .as_ref()
            .and_then(|m| m.get("templateId"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let profile = create_profile(
            conn,
            catalog,
            CreateProfileInput {
                name: Some(json!(final_name)),
                description: Some(json!(description)),
                tags: Some(json!(tags)),
                settings: Some(payload_settings),
                template_id,
            },
        )?;
        let validation = validate_settings(
            &profile.settings,
            if k == "global" { "global" } else { "user" },
            catalog,
            true,
        );
        return Ok(json!({
            "kind": k,
            "mode": "new",
            "profile": profile,
            "validation": validation,
        }));
    }

    if mode == "merge" || mode == "replace" {
        let target_id: String = match profile_id {
            Some(id) if !id.is_empty() => id.to_string(),
            _ => {
                let profiles = list_profiles(conn)?;
                let active = crate::database::dao::profiles::get_active_profile_id(conn)?;
                active
                    .filter(|id| profiles.iter().any(|p| p.id == *id))
                    .or_else(|| profiles.first().map(|p| p.id.clone()))
                    .ok_or_else(|| AppError::new(404, "PROFILE_NOT_FOUND", "未找到配置方案"))?
            }
        };
        let existing = get_profile(conn, &target_id)?;
        let new_settings = if mode == "merge" {
            merge_settings(&existing.settings, &payload_settings)
        } else {
            payload_settings
        };
        let updated = update_profile(
            conn,
            &target_id,
            UpdateProfileInput { settings: Some(new_settings), ..Default::default() },
        )?;
        let validation = validate_settings(&updated.settings, "user", catalog, true);
        return Ok(json!({
            "kind": k,
            "mode": mode,
            "profile": updated,
            "validation": validation,
        }));
    }

    Err(AppError::new(400, "INVALID_MODE", "导入模式必须是 new、merge 或 replace。"))
}

pub fn export_from_workspace(
    conn: &Connection,
    paths: &WorkspacePaths,
    catalog: &Catalog,
    what: &str,
    profile_id: Option<&str>,
    scope: Option<&str>,
) -> AppResult<ExportContent> {
    let stamp = chrono::Utc::now().format("%Y-%m-%d").to_string();
    let scope = scope.unwrap_or("user");
    match what {
        "profile" => {
            let id = match profile_id {
                Some(id) if !id.is_empty() => id.to_string(),
                _ => {
                    let profiles = list_profiles(conn)?;
                    let active = crate::database::dao::profiles::get_active_profile_id(conn)?;
                    active
                        .filter(|id| profiles.iter().any(|p| p.id == *id))
                        .or_else(|| profiles.first().map(|p| p.id.clone()))
                        .ok_or_else(|| AppError::new(404, "PROFILE_NOT_FOUND", "未找到配置方案"))?
                }
            };
            let profile = get_profile(conn, &id)?;
            let data = export_profile(&profile);
            Ok(ExportContent {
                filename: format!("ccct-profile-{}.json", slugify(&profile.name)),
                data,
            })
        }
        "bundle" => {
            let profiles = list_profiles(conn)?;
            Ok(ExportContent {
                filename: format!("ccct-profiles-{stamp}.json"),
                data: export_bundle(&profiles),
            })
        }
        "effective" => {
            let eff = effective_config(paths, catalog, None, None)?;
            let tree = eff
                .get("effective")
                .and_then(|e| e.get("tree"))
                .cloned()
                .unwrap_or_else(|| json!({}));
            Ok(ExportContent {
                filename: format!("ccct-effective-{stamp}.json"),
                data: json!({
                    "kind": "ccct-effective",
                    "version": 1,
                    "exportedAt": now_iso(),
                    "settings": tree,
                }),
            })
        }
        "scope" => {
            if !["user", "project", "local", "global", "managed"].contains(&scope) {
                return Err(AppError::new(400, "INVALID_EXPORT", format!("不支持导出的作用域：{scope}")));
            }
            let scopes = read_scopes(paths, catalog);
            let s = scopes.get(scope).cloned();
            let (parse_error, settings) = match s {
                Some(sec) => (sec.parse_error, sec.settings),
                None => (None, None),
            };
            if parse_error.is_some() && settings.is_none() {
                return Err(AppError::new(
                    422,
                    "INVALID_JSON",
                    format!("作用域 {scope} 的文件不是合法 JSON，无法导出。"),
                ));
            }
            Ok(ExportContent {
                filename: format!("settings-{scope}.json"),
                data: settings.unwrap_or_else(|| json!({})),
            })
        }
        other => Err(AppError::new(400, "INVALID_EXPORT", format!("不支持的导出类型：{other}"))),
    }
}
