use crate::catalog::Catalog;
use crate::database::dao::{backups as backup_dao, history as history_dao, profiles as profile_dao};
use crate::diff::{diff_objects, line_diff};
use crate::error::{AppError, AppResult};
use crate::fsutil::{
    atomic_write_file, is_writable_target, json_pretty, new_id, now_iso, read_text_file, ReadFileInfo,
};
use crate::models::*;
use crate::paths::WorkspacePaths;
use crate::resolver::{resolve_effective, resolve_global_entries, InputLayer};
use crate::services::profile_service::{
    get_profile, hash_settings, pick_global_keys, scope_label, with_dirty, WRITABLE_SCOPES,
};
use crate::validation::make_result;
use crate::validation::keybindings::validate_keybindings as validate_keybindings_core;
use crate::validation::mcp::validate_mcp_config as validate_mcp_core;
use crate::validation::settings::validate_settings;
use base64::Engine as _;
use rusqlite::Connection;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

fn is_obj(v: &Value) -> bool {
    v.is_object()
}

fn path_str(p: &Path) -> String {
    p.to_string_lossy().to_string()
}

fn dedupe_deep(items: Vec<Value>) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for item in items {
        if !out.iter().any(|x| crate::validation::schema::deep_equal(x, &item)) {
            out.push(item);
        }
    }
    out
}

/// Merge managed-settings sources in order (later file wins; lists union; special keys replace).
pub fn merge_managed(base: &Value, incoming: &Value, key_path: &str) -> Value {
    if let (Some(base_obj), Some(inc_obj)) = (base.as_object(), incoming.as_object()) {
        let mut out = base_obj.clone();
        for (k, v) in inc_obj {
            let child_path = if key_path.is_empty() { k.clone() } else { format!("{key_path}.{k}") };
            if matches!(child_path.as_str(), "extraKnownMarketplaces" | "managedMcpServers") && v.is_object() {
                let mut merged = out.get(k).and_then(|x| x.as_object()).cloned().unwrap_or_default();
                if let Some(vo) = v.as_object() {
                    for (ik, iv) in vo {
                        merged.insert(ik.clone(), iv.clone());
                    }
                }
                out.insert(k.clone(), Value::Object(merged));
            } else if matches!(child_path.as_str(), "fallbackModel" | "modelPicker") {
                out.insert(k.clone(), v.clone());
            } else if let Some(existing) = out.get(k).cloned() {
                out.insert(k.clone(), merge_managed(&existing, v, &child_path));
            } else {
                out.insert(k.clone(), v.clone());
            }
        }
        return Value::Object(out);
    }
    if let (Some(b), Some(i)) = (base.as_array(), incoming.as_array()) {
        let mut all = b.clone();
        all.extend(i.iter().cloned());
        return Value::Array(dedupe_deep(all));
    }
    incoming.clone()
}

/* ----------------------------- scopes ----------------------------- */

fn list_managed_files(paths: &WorkspacePaths) -> Vec<PathBuf> {
    let mut list = Vec::new();
    if paths.managed_dir.is_none() {
        return list;
    }
    if let Some(main) = &paths.managed.main {
        if main.exists() {
            list.push(main.clone());
        }
    }
    if let Some(dir) = &paths.managed.dir {
        if dir.exists() {
            let mut names: Vec<String> = Vec::new();
            if let Ok(rd) = fs::read_dir(dir) {
                for entry in rd.flatten() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if !name.starts_with('.') && name.ends_with(".json") {
                        names.push(name);
                    }
                }
            }
            names.sort();
            for n in names {
                list.push(dir.join(n));
            }
        }
    }
    list
}

fn read_managed(paths: &WorkspacePaths, catalog: &Catalog) -> ScopeInfo {
    let file_list = list_managed_files(paths);
    let file_path = paths.managed.main.as_ref().map(|p| path_str(p));
    if file_list.is_empty() {
        return ScopeInfo {
            scope: "managed".into(),
            label: "托管设置".into(),
            kind: Some("managed".into()),
            file_path,
            exists: false,
            is_symlink: false,
            parse_error: None,
            settings: None,
            validation: None,
            writable: false,
            size: 0,
            mtime_ms: None,
            files: Some(Vec::new()),
        };
    }
    let mut merged = Value::Object(Map::new());
    let mut files = Vec::new();
    let mut first_error: Option<String> = None;
    for file in &file_list {
        let info = read_text_file(file);
        if !info.exists {
            continue;
        }
        let err = info
            .parse_error
            .clone()
            .or(info.read_error.clone())
            .or_else(|| match &info.data {
                Some(d) if !is_obj(d) => Some("文件顶层不是 JSON 对象".to_string()),
                _ => None,
            });
        files.push(ManagedFileInfo {
            path: path_str(file),
            parse_error: err.clone(),
        });
        if let Some(e) = err {
            if first_error.is_none() {
                first_error = Some(format!("{}: {}", file.display(), e));
            }
            continue;
        }
        if let Some(data) = &info.data {
            merged = merge_managed(&merged, data, "");
        }
    }
    let validation = validate_settings(&merged, "managed", catalog, true);
    ScopeInfo {
        scope: "managed".into(),
        label: "托管设置".into(),
        kind: Some("managed".into()),
        file_path,
        exists: !files.is_empty(),
        is_symlink: false,
        parse_error: first_error,
        settings: Some(merged),
        validation: Some(validation),
        writable: false,
        size: 0,
        mtime_ms: None,
        files: Some(files),
    }
}

fn scope_parse_error(info: &ReadFileInfo) -> Option<String> {
    info.parse_error
        .clone()
        .or(info.read_error.clone())
        .or_else(|| {
            if info.exists
                && info.raw.is_some()
                && !info.data.as_ref().map(|d| d.is_object()).unwrap_or(false)
                && info.parse_error.is_none()
            {
                Some("文件顶层必须是 JSON 对象".to_string())
            } else {
                None
            }
        })
}

pub fn read_scopes(paths: &WorkspacePaths, catalog: &Catalog) -> BTreeMap<String, ScopeInfo> {
    let mut out = BTreeMap::new();
    for scope in ["user", "project", "local"] {
        let target = paths.target_for_scope(scope).unwrap_or_default();
        let info = read_text_file(&target);
        let usable = info.exists
            && info.parse_error.is_none()
            && info.read_error.is_none()
            && info.data.as_ref().map(|d| d.is_object()).unwrap_or(false);
        let settings = if usable { info.data.clone() } else { None };
        let validation = settings.as_ref().map(|s| validate_settings(s, scope, catalog, true));
        out.insert(
            scope.to_string(),
            ScopeInfo {
                scope: scope.to_string(),
                label: scope_label(scope).to_string(),
                kind: Some("settings".into()),
                file_path: Some(path_str(&target)),
                exists: info.exists,
                is_symlink: info.is_symlink,
                parse_error: info
                    .parse_error
                    .clone()
                    .or(info.read_error.clone())
                    .or_else(|| {
                        if info.exists
                            && info.raw.is_some()
                            && !info.data.as_ref().map(|d| d.is_object()).unwrap_or(false)
                            && info.parse_error.is_none()
                        {
                            Some("文件顶层必须是 JSON 对象".to_string())
                        } else {
                            None
                        }
                    }),
                settings,
                validation,
                writable: is_writable_target(&target),
                size: info.size,
                mtime_ms: info.mtime_ms,
                files: None,
            },
        );
    }

    let g_target = &paths.files.global_config;
    let g_info = read_text_file(g_target);
    let g_data = if g_info.exists
        && g_info.parse_error.is_none()
        && g_info.read_error.is_none()
        && g_info.data.as_ref().map(|d| d.is_object()).unwrap_or(false)
    {
        g_info.data.as_ref()
    } else {
        None
    };
    let global_keys = g_data.map(|d| pick_global_keys(catalog, d));
    let g_validation = global_keys.as_ref().map(|k| validate_settings(k, "global", catalog, true));
    out.insert(
        "global".to_string(),
        ScopeInfo {
            scope: "global".into(),
            label: "全局配置".into(),
            kind: Some("global".into()),
            file_path: Some(path_str(g_target)),
            exists: g_info.exists,
            is_symlink: g_info.is_symlink,
            parse_error: scope_parse_error(&g_info),
            settings: global_keys,
            validation: g_validation,
            writable: is_writable_target(g_target),
            size: g_info.size,
            mtime_ms: g_info.mtime_ms,
            files: None,
        },
    );
    out.insert("managed".to_string(), read_managed(paths, catalog));
    out
}

/* ----------------------------- MCP ----------------------------- */

fn require_mcp_scope(scope: &str) -> AppResult<()> {
    if !["project", "user", "local"].contains(&scope) {
        return Err(AppError::new(400, "INVALID_SCOPE", "MCP 作用域必须是 project、user 或 local。"));
    }
    Ok(())
}

pub fn read_mcp(scope: &str, paths: &WorkspacePaths, catalog: &Catalog) -> AppResult<Value> {
    require_mcp_scope(scope)?;
    if scope == "project" {
        let target = &paths.files.mcp_project;
        let info = read_text_file(target);
        let mut config = json!({ "mcpServers": {} });
        let mut parse_error = info.parse_error.clone().or(info.read_error.clone());
        if info.exists && parse_error.is_none() {
            match &info.data {
                Some(Value::Object(_)) => {
                    config = info.data.clone().unwrap();
                    let obj = config.as_object_mut().unwrap();
                    if !obj.get("mcpServers").map(is_obj).unwrap_or(false) {
                        obj.insert("mcpServers".into(), json!({}));
                    }
                }
                _ => parse_error = Some("文件顶层必须是 JSON 对象".to_string()),
            }
        }
        let validation = validate_mcp_core(&config, catalog);
        return Ok(json!({
            "scope": scope,
            "filePath": path_str(target),
            "exists": info.exists,
            "raw": info.raw,
            "parseError": parse_error,
            "config": config,
            "validation": validation,
            "writable": is_writable_target(target),
            "targetCorrupt": false,
        }));
    }

    let target = &paths.files.global_config;
    let info = read_text_file(target);
    let base_parse = info.parse_error.clone().or(info.read_error.clone());
    let corrupt = info.exists
        && (base_parse.is_some() || !info.data.as_ref().map(|d| d.is_object()).unwrap_or(false));
    let parse_error = base_parse.clone().or_else(|| {
        if info.exists
            && !corrupt
            && !info.data.as_ref().map(|d| d.is_object()).unwrap_or(false)
        {
            Some("文件顶层必须是 JSON 对象".to_string())
        } else {
            None
        }
    });
    let mut servers = json!({});
    if !corrupt {
        if let Some(data) = info.data.as_ref().and_then(|d| d.as_object()) {
            if scope == "user" {
                if let Some(m) = data.get("mcpServers").filter(|v| v.is_object()) {
                    servers = m.clone();
                }
            } else {
                let proj_key = path_str(&paths.project);
                if let Some(m) = data
                    .get("projects")
                    .and_then(|p| p.get(&proj_key))
                    .and_then(|p| p.get("mcpServers"))
                    .filter(|v| v.is_object())
                {
                    servers = m.clone();
                }
            }
        }
    }
    let config = json!({ "mcpServers": servers });
    let validation = validate_mcp_core(&config, catalog);
    let returned_parse = if corrupt {
        Some(parse_error.clone().unwrap_or_else(|| "目标文件不是合法的 JSON 对象".to_string()))
    } else {
        parse_error
    };
    let note = if scope == "local" {
        format!("存放在 projects[\"{}\"].mcpServers", paths.project.display())
    } else {
        "存放在 mcpServers 顶层字段".to_string()
    };
    Ok(json!({
        "scope": scope,
        "filePath": path_str(target),
        "exists": info.exists,
        "raw": info.raw,
        "parseError": returned_parse,
        "config": config,
        "validation": validation,
        "writable": !corrupt && is_writable_target(target),
        "targetCorrupt": corrupt,
        "note": note,
    }))
}

pub fn save_mcp(conn: &Connection, paths: &WorkspacePaths, catalog: &Catalog, scope: &str, config: &Value) -> AppResult<Value> {
    require_mcp_scope(scope)?;
    let validation = validate_mcp_core(config, catalog);
    if !validation.ok {
        return Err(AppError::new(422, "VALIDATION_FAILED", "MCP 配置校验失败，未写入文件。")
            .with_details(json!({ "issues": validation.errors, "validation": validation })));
    }
    let servers = config.get("mcpServers").cloned().unwrap_or_else(|| json!({}));
    let at = now_iso();
    let target: PathBuf;
    let next_data: Value;
    let next_config: Value;

    if scope == "project" {
        target = paths.files.mcp_project.clone();
        let mut nc = config.clone();
        if let Some(obj) = nc.as_object_mut() {
            obj.insert("mcpServers".into(), servers.clone());
        }
        next_config = nc.clone();
        next_data = nc;
    } else {
        target = paths.files.global_config.clone();
        let info = read_text_file(&target);
        if info.exists
            && (info.parse_error.is_some()
                || info.read_error.is_some()
                || !info.data.as_ref().map(|d| d.is_object()).unwrap_or(false))
        {
            return Err(AppError::new(
                409,
                "TARGET_CORRUPT",
                format!("目标文件 {} 不是合法的 JSON 对象，无法安全保存 MCP 配置。", target.display()),
            ));
        }
        let mut nd = if let Some(Value::Object(_)) = &info.data {
            info.data.clone().unwrap()
        } else {
            json!({})
        };
        if scope == "user" {
            nd.as_object_mut().unwrap().insert("mcpServers".into(), servers.clone());
        } else {
            let obj = nd.as_object_mut().unwrap();
            if !obj.get("projects").map(is_obj).unwrap_or(false) {
                obj.insert("projects".into(), json!({}));
            }
            let projects = obj.get_mut("projects").unwrap().as_object_mut().unwrap();
            let proj_key = path_str(&paths.project);
            if !projects.get(&proj_key).map(is_obj).unwrap_or(false) {
                projects.insert(proj_key.clone(), json!({}));
            }
            projects
                .get_mut(&proj_key)
                .unwrap()
                .as_object_mut()
                .unwrap()
                .insert("mcpServers".into(), servers.clone());
        }
        next_config = json!({ "mcpServers": servers });
        next_data = nd;
    }

    let backup_id = create_backup(conn, &[target.clone()])?;
    atomic_write_file(&target, json_pretty(&next_data).as_bytes(), Some(0o600))
        .map_err(|e| AppError::new(500, "WRITE_FAILED", format!("写入 {} 失败：{e}", target.display())))?;
    let history_id = new_id("h");
    let entry = json!({
        "id": history_id,
        "at": at,
        "action": "mcp",
        "scope": format!("mcp:{scope}"),
        "target": path_str(&target),
        "backupId": backup_id,
        "summary": { "servers": servers.as_object().map(|o| o.len()).unwrap_or(0) },
    });
    history_dao::push_history(conn, &entry)?;
    Ok(json!({
        "ok": true,
        "scope": scope,
        "target": path_str(&target),
        "config": next_config,
        "validation": validation,
        "backupId": backup_id,
        "historyId": history_id,
        "at": at,
    }))
}

/* ----------------------------- keybindings ----------------------------- */

pub fn read_keybindings(paths: &WorkspacePaths, catalog: &Catalog) -> Value {
    let target = &paths.files.keybindings;
    let info = read_text_file(target);
    let mut config = json!({ "bindings": [] });
    let mut parse_error = info.parse_error.clone().or(info.read_error.clone());
    if info.exists && parse_error.is_none() {
        if let Some(Value::Object(_)) = &info.data {
            config = info.data.clone().unwrap();
        } else {
            parse_error = Some("文件顶层必须是 JSON 对象".to_string());
        }
    }
    let validation = validate_keybindings_core(&config, catalog);
    json!({
        "filePath": path_str(target),
        "exists": info.exists,
        "raw": info.raw,
        "parseError": parse_error,
        "config": config,
        "validation": validation,
        "writable": is_writable_target(target),
    })
}

pub fn save_keybindings(conn: &Connection, paths: &WorkspacePaths, catalog: &Catalog, config: &Value) -> AppResult<Value> {
    let validation = validate_keybindings_core(config, catalog);
    if !validation.ok {
        return Err(AppError::new(422, "VALIDATION_FAILED", "键位配置校验失败，未写入文件。")
            .with_details(json!({ "issues": validation.errors, "validation": validation })));
    }
    let target = paths.files.keybindings.clone();
    let backup_id = create_backup(conn, &[target.clone()])?;
    let at = now_iso();
    atomic_write_file(&target, json_pretty(config).as_bytes(), Some(0o600))
        .map_err(|e| AppError::new(500, "WRITE_FAILED", format!("写入 {} 失败：{e}", target.display())))?;
    let history_id = new_id("h");
    let blocks = config.get("bindings").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0);
    let entry = json!({
        "id": history_id,
        "at": at,
        "action": "keybindings",
        "scope": "keybindings",
        "target": path_str(&target),
        "backupId": backup_id,
        "summary": { "blocks": blocks },
    });
    history_dao::push_history(conn, &entry)?;
    Ok(json!({
        "ok": true,
        "target": path_str(&target),
        "config": config,
        "validation": validation,
        "backupId": backup_id,
        "historyId": history_id,
        "at": at,
    }))
}

/* ----------------------------- backups / history / rollback ----------------------------- */

fn file_mode_of(meta: &fs::Metadata) -> Option<u32> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        Some(meta.permissions().mode() & 0o777)
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        None
    }
}

pub fn create_backup(conn: &Connection, targets: &[PathBuf]) -> AppResult<String> {
    let id = new_id("b");
    let mut files: Vec<Value> = Vec::new();
    for target in targets {
        match fs::symlink_metadata(target) {
            Err(err) if matches!(err.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory) => {
                files.push(json!({ "target": path_str(target), "existed": false }));
            }
            Err(err) => {
                return Err(AppError::new(500, "BACKUP_FAILED", format!("无法备份 {}：{err}", target.display())));
            }
            Ok(_) => {
                let bytes = match fs::read(target) {
                    Ok(b) => b,
                    Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                        // dangling symlink
                        files.push(json!({ "target": path_str(target), "existed": false }));
                        continue;
                    }
                    Err(err) => {
                        return Err(AppError::new(
                            500,
                            "BACKUP_FAILED",
                            format!("无法读取待备份文件 {}：{err}", target.display()),
                        ));
                    }
                };
                let mode = fs::metadata(target).ok().and_then(|m| file_mode_of(&m)).unwrap_or(0o600);
                files.push(json!({
                    "target": path_str(target),
                    "existed": true,
                    "contentBase64": base64::engine::general_purpose::STANDARD.encode(&bytes),
                    "mode": mode,
                }));
            }
        }
    }
    let created_at = now_iso();
    backup_dao::insert_backup(conn, &id, &created_at, &Value::Array(files))
        .map_err(|e| AppError::new(500, "BACKUP_FAILED", format!("无法保存备份：{}", e.message)))?;
    Ok(id)
}

fn read_backup(conn: &Connection, backup_id: &str) -> AppResult<Value> {
    match backup_dao::get_backup(conn, backup_id)? {
        Some(v) => Ok(v),
        None => Err(AppError::new(404, "BACKUP_NOT_FOUND", format!("未找到备份：{backup_id}"))),
    }
}

fn restore_files(meta: &Value) -> AppResult<Vec<Value>> {
    let files = meta.get("files").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let mut restored: Vec<Value> = Vec::new();
    for file in files {
        let target = file.get("target").and_then(|v| v.as_str()).unwrap_or("");
        let existed = file.get("existed").and_then(|v| v.as_bool()).unwrap_or(false);
        if existed {
            let encoded = file.get("contentBase64").and_then(|v| v.as_str()).unwrap_or("");
            let bytes = base64::engine::general_purpose::STANDARD.decode(encoded).unwrap_or_default();
            let mode = file.get("mode").and_then(|v| v.as_u64()).unwrap_or(0o600) as u32;
            atomic_write_file(Path::new(target), &bytes, Some(mode))
                .map_err(|e| AppError::new(500, "ROLLBACK_FAILED", format!("恢复 {target} 失败：{e}")))?;
            restored.push(json!({ "target": target, "action": "restored" }));
        } else {
            match fs::symlink_metadata(target) {
                Ok(_) => {
                    fs::remove_file(target)
                        .map_err(|e| AppError::new(500, "ROLLBACK_FAILED", format!("删除 {target} 失败：{e}")))?;
                    restored.push(json!({ "target": target, "action": "removed" }));
                }
                Err(err) if matches!(err.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory) => {
                    restored.push(json!({ "target": target, "action": "absent" }));
                }
                Err(err) => {
                    return Err(AppError::new(500, "ROLLBACK_FAILED", format!("检查 {target} 失败：{err}")));
                }
            }
        }
    }
    Ok(restored)
}

pub fn rollback(conn: &Connection, history_id: Option<&str>) -> AppResult<Value> {
    let list = history_dao::list_history(conn, None)?;
    let entry = if let Some(id) = history_id {
        list.iter().find(|h| h.get("id").and_then(|v| v.as_str()) == Some(id)).cloned()
    } else {
        list.iter()
            .find(|h| h.get("backupId").and_then(|v| v.as_str()).map(|s| !s.is_empty()).unwrap_or(false))
            .cloned()
    };
    let entry = match entry {
        Some(e) => e,
        None => {
            return Err(AppError::new(
                404,
                "HISTORY_NOT_FOUND",
                format!("未找到历史记录：{}", history_id.unwrap_or("(无)")),
            ));
        }
    };
    let backup_id = entry.get("backupId").and_then(|v| v.as_str()).unwrap_or("");
    let meta = read_backup(conn, backup_id)?;
    let files = meta.get("files").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let targets: Vec<PathBuf> = files
        .iter()
        .filter_map(|f| f.get("target").and_then(|v| v.as_str()).map(PathBuf::from))
        .collect();
    let pre_backup_id = create_backup(conn, &targets)?;
    let restored = restore_files(&meta)?;
    let new_history_id = new_id("h");
    let restored_count = restored
        .iter()
        .filter(|r| r.get("action").and_then(|v| v.as_str()) != Some("absent"))
        .count();
    let target_val = if files.len() == 1 {
        files[0].get("target").cloned().unwrap_or(Value::Null)
    } else {
        Value::Array(files.iter().filter_map(|f| f.get("target").cloned()).collect())
    };
    let non_empty_str = |key: &str| -> Value {
        match entry.get(key).and_then(|v| v.as_str()) {
            Some(s) if !s.is_empty() => Value::String(s.to_string()),
            _ => Value::Null,
        }
    };
    let rollback_entry = json!({
        "id": new_history_id,
        "at": now_iso(),
        "action": "rollback",
        "scope": non_empty_str("scope"),
        "profileId": non_empty_str("profileId"),
        "profileName": non_empty_str("profileName"),
        "target": target_val,
        "backupId": pre_backup_id,
        "rollbackOf": entry.get("id").cloned().unwrap_or(Value::Null),
        "summary": { "restored": restored_count },
    });
    history_dao::push_history(conn, &rollback_entry)?;

    if let (Some(profile_id), Some(action), Some(scope)) = (
        entry.get("profileId").and_then(|v| v.as_str()),
        entry.get("action").and_then(|v| v.as_str()),
        entry.get("scope").and_then(|v| v.as_str()),
    ) {
        if action == "apply" && !scope.is_empty() {
            if let Ok(Some(mut p)) = profile_dao::get_profile(conn, profile_id) {
                if p.applied.remove(scope).is_some() {
                    let _ = profile_dao::update_profile(conn, &p);
                }
            }
        }
    }
    Ok(json!({
        "ok": true,
        "rollbackOf": entry.get("id").cloned().unwrap_or(Value::Null),
        "backupId": pre_backup_id,
        "historyId": new_history_id,
        "restored": restored,
    }))
}

/* ----------------------------- preview / apply ----------------------------- */

fn resolve_payload(conn: &Connection, profile_id: Option<&str>, settings: Option<&Value>) -> AppResult<(Option<Profile>, Value)> {
    let profile = match profile_id {
        Some(id) if !id.is_empty() => Some(get_profile(conn, id)?),
        _ => None,
    };
    let payload = if let Some(s) = settings {
        if !is_obj(s) {
            return Err(AppError::new(400, "INVALID_SETTINGS", "配置必须是 JSON 对象。"));
        }
        s.clone()
    } else if let Some(p) = &profile {
        p.settings.clone()
    } else {
        return Err(AppError::new(400, "NO_SETTINGS", "缺少要处理的配置方案或配置内容。"));
    };
    Ok((profile, payload))
}

pub fn preview_apply(
    conn: &Connection,
    paths: &WorkspacePaths,
    catalog: &Catalog,
    profile_id: Option<&str>,
    settings: Option<&Value>,
    scope: &str,
) -> AppResult<Value> {
    if !WRITABLE_SCOPES.contains(&scope) {
        return Err(AppError::new(
            400,
            "SCOPE_NOT_WRITABLE",
            format!("作用域 \"{scope}\" 不可写入；可写作用域：user、project、local、global。"),
        ));
    }
    let (profile, payload) = resolve_payload(conn, profile_id, settings)?;
    let mut validation = validate_settings(&payload, scope, catalog, true);
    let target = paths
        .target_for_scope(scope)
        .ok_or_else(|| AppError::new(400, "SCOPE_NOT_WRITABLE", format!("作用域 \"{scope}\" 不可写入。")))?;
    let current = read_text_file(&target);
    let current_obj = if let Some(Value::Object(_)) = &current.data {
        current.data.clone().unwrap()
    } else {
        json!({})
    };
    let mut next_data;
    let mut ignored_keys: Vec<String> = Vec::new();
    let mut extra_issues: Vec<Issue> = Vec::new();

    if scope == "global" {
        let corrupt = current.exists
            && (current.parse_error.is_some()
                || current.read_error.is_some()
                || !current.data.as_ref().map(|d| d.is_object()).unwrap_or(false));
        if corrupt {
            next_data = current_obj.clone();
            extra_issues.push(Issue::new(
                "error",
                "TARGET_CORRUPT",
                "",
                format!("目标文件 {} 不是合法的 JSON 对象，无法安全合并全局配置。", target.display()),
            ).hint("请先修复或移走该文件，再应用全局配置；CCCT 不会覆盖包含账号与项目状态的 ~/.claude.json。"));
        } else {
            next_data = current_obj.clone();
            let mut applicable = 0usize;
            if let Some(obj) = payload.as_object() {
                for (k, v) in obj {
                    if catalog.is_global_key(k) {
                        next_data.as_object_mut().unwrap().insert(k.clone(), v.clone());
                        applicable += 1;
                    } else {
                        ignored_keys.push(k.clone());
                    }
                }
            }
            if applicable == 0 {
                extra_issues.push(Issue::new(
                    "error",
                    "NO_APPLICABLE_KEYS",
                    "",
                    "当前方案不包含任何全局配置键（仅存于 ~/.claude.json 的键），无法应用到全局作用域。",
                ).hint("请改用用户 / 项目 / 本地作用域，或向方案添加全局配置键。"));
            }
        }
    } else {
        next_data = payload.clone();
    }

    if !extra_issues.is_empty() {
        let mut all = validation.issues.clone();
        all.extend(extra_issues);
        validation = make_result(all, validation.stats.keys);
    }

    let next_raw = json_pretty(&next_data);
    let current_raw = current.raw.clone().unwrap_or_default();
    let changes = diff_objects(&current_obj, &next_data);
    let ld = line_diff(Some(current_raw.as_str()), Some(next_raw.as_str()), 3);
    let parse_error = if current.exists {
        current
            .parse_error
            .clone()
            .or(current.read_error.clone())
            .or_else(|| {
                if current.raw.is_some()
                    && !current.data.as_ref().map(|d| d.is_object()).unwrap_or(false)
                    && current.parse_error.is_none()
                {
                    Some("文件顶层必须是 JSON 对象".to_string())
                } else {
                    None
                }
            })
    } else {
        None
    };

    let mut diff_obj = Map::new();
    diff_obj.insert("changes".into(), Value::Array(changes));
    if let Some(ld_obj) = ld.as_object() {
        for (k, v) in ld_obj {
            diff_obj.insert(k.clone(), v.clone());
        }
    }
    let key_count = next_data.as_object().map(|o| o.len()).unwrap_or(0);
    let payload_key_count = payload.as_object().map(|o| o.len()).unwrap_or(0);

    Ok(json!({
        "scope": scope,
        "scopeLabel": scope_label(scope),
        "profileId": profile.as_ref().map(|p| p.id.clone()),
        "profileName": profile.as_ref().map(|p| p.name.clone()),
        "target": path_str(&target),
        "exists": current.exists,
        "isSymlink": current.is_symlink,
        "parseError": parse_error,
        "currentRaw": current_raw,
        "nextData": next_data,
        "nextRaw": next_raw,
        "diff": Value::Object(diff_obj),
        "validation": validation,
        "canApply": validation.ok,
        "ignoredKeys": ignored_keys,
        "keyCount": key_count,
        "payloadKeyCount": payload_key_count,
        "willBackup": current.exists,
    }))
}

pub fn apply_profile(
    conn: &Connection,
    paths: &WorkspacePaths,
    catalog: &Catalog,
    profile_id: Option<&str>,
    settings: Option<&Value>,
    scope: &str,
    note: Option<&str>,
) -> AppResult<Value> {
    let preview = preview_apply(conn, paths, catalog, profile_id, settings, scope)?;
    let target = preview.get("target").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let validation_ok = preview.get("validation").and_then(|v| v.get("ok")).and_then(|v| v.as_bool()).unwrap_or(false);
    let has_corrupt = preview
        .get("validation")
        .and_then(|v| v.get("errors"))
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().any(|e| e.get("code").and_then(|c| c.as_str()) == Some("TARGET_CORRUPT")))
        .unwrap_or(false);
    if scope == "global" && has_corrupt {
        return Err(AppError::new(
            409,
            "TARGET_CORRUPT",
            format!("目标文件 {target} 不是合法的 JSON 对象，无法安全合并全局配置。"),
        ));
    }
    if !validation_ok {
        let validation = preview.get("validation").cloned().unwrap_or(Value::Null);
        let errors = validation.get("errors").cloned().unwrap_or(json!([]));
        return Err(AppError::new(422, "VALIDATION_FAILED", "配置校验失败，未写入任何文件。")
            .with_details(json!({ "issues": errors, "validation": validation })));
    }

    let (profile, payload) = resolve_payload(conn, profile_id, settings)?;
    let target_path = PathBuf::from(&target);
    let backup_id = create_backup(conn, &[target_path.clone()])?;
    let next_raw = preview.get("nextRaw").and_then(|v| v.as_str()).unwrap_or("").to_string();
    atomic_write_file(&target_path, next_raw.as_bytes(), Some(0o600))
        .map_err(|e| AppError::new(500, "WRITE_FAILED", format!("写入 {target} 失败：{e}")))?;

    let at = now_iso();
    let history_id = new_id("h");
    let changes = preview.get("diff").and_then(|d| d.get("changes")).and_then(|c| c.as_array()).cloned().unwrap_or_default();
    let additions = preview.get("diff").and_then(|d| d.get("additions")).and_then(|v| v.as_u64()).unwrap_or(0);
    let deletions = preview.get("diff").and_then(|d| d.get("deletions")).and_then(|v| v.as_u64()).unwrap_or(0);
    let keys = preview.get("keyCount").and_then(|v| v.as_u64()).unwrap_or(0);
    let mut entry = Map::new();
    entry.insert("id".into(), json!(history_id));
    entry.insert("at".into(), json!(at));
    entry.insert("action".into(), json!("apply"));
    entry.insert("scope".into(), json!(scope));
    entry.insert("profileId".into(), json!(profile.as_ref().map(|p| p.id.clone())));
    entry.insert("profileName".into(), json!(profile.as_ref().map(|p| p.name.clone())));
    entry.insert("target".into(), json!(target));
    entry.insert("backupId".into(), json!(backup_id));
    entry.insert(
        "summary".into(),
        json!({ "changes": changes.len(), "additions": additions, "deletions": deletions, "keys": keys }),
    );
    if let Some(n) = note {
        if !n.is_empty() {
            entry.insert("note".into(), json!(n));
        }
    }
    history_dao::push_history(conn, &Value::Object(entry))?;

    if let Some(p) = &profile {
        if let Ok(Some(mut stored)) = profile_dao::get_profile(conn, &p.id) {
            stored.applied.insert(
                scope.to_string(),
                AppliedInfo {
                    at: at.clone(),
                    backup_id: backup_id.clone(),
                    history_id: history_id.clone(),
                    hash: hash_settings(&payload),
                },
            );
            let _ = profile_dao::update_profile(conn, &stored);
        }
    }

    let validation = preview.get("validation").cloned().unwrap_or(Value::Null);
    let diff = preview.get("diff").cloned().unwrap_or(Value::Null);
    let ignored_keys = preview.get("ignoredKeys").cloned().unwrap_or(json!([]));
    Ok(json!({
        "ok": true,
        "scope": scope,
        "target": target,
        "backupId": backup_id,
        "historyId": history_id,
        "at": at,
        "validation": validation,
        "diff": diff,
        "ignoredKeys": ignored_keys,
        "nextRaw": next_raw,
    }))
}

/* ----------------------------- effective ----------------------------- */

pub fn effective_config(
    paths: &WorkspacePaths,
    catalog: &Catalog,
    scope: Option<&str>,
    settings: Option<&Value>,
) -> AppResult<Value> {
    let scopes = read_scopes(paths, catalog);
    let live = |id: &str| -> Option<Value> { scopes.get(id).and_then(|s| s.settings.clone()) };
    let file_for = |id: &str| -> Option<String> { scopes.get(id).and_then(|s| s.file_path.clone()) };

    struct LayerDef {
        id: String,
        label: String,
        role: Option<String>,
        settings: Option<Value>,
    }
    let mut defs = vec![
        LayerDef { id: "user".into(), label: "用户设置".into(), role: None, settings: live("user") },
        LayerDef { id: "project".into(), label: "共享项目".into(), role: None, settings: live("project") },
        LayerDef { id: "local".into(), label: "项目本地".into(), role: None, settings: live("local") },
        LayerDef { id: "managed".into(), label: "托管策略".into(), role: None, settings: live("managed") },
    ];
    let mut draft_used = false;
    if let Some(settings_val) = settings {
        if !is_obj(settings_val) {
            return Err(AppError::new(400, "INVALID_SETTINGS", "配置必须是 JSON 对象。"));
        }
        let scope_str = match scope {
            Some(s) if ["user", "project", "local"].contains(&s) => s,
            _ => {
                return Err(AppError::new(400, "INVALID_SCOPE", "模拟草稿只支持 user、project、local 作用域。"));
            }
        };
        draft_used = true;
        for d in defs.iter_mut() {
            if d.id == scope_str {
                d.id = "draft".into();
                d.label = "当前方案（应用后）".into();
                d.role = Some(scope_str.to_string());
                d.settings = Some(settings_val.clone());
            }
        }
    }

    let input_layers: Vec<InputLayer> = defs
        .iter()
        .map(|d| InputLayer {
            id: d.id.clone(),
            label: Some(d.label.clone()),
            role: d.role.clone(),
            settings: d.settings.clone().unwrap_or(Value::Null),
        })
        .collect();
    let effective = resolve_effective(&input_layers);

    let g_info = read_text_file(&paths.files.global_config);
    let g_data = if g_info.exists && g_info.parse_error.is_none() && g_info.read_error.is_none() {
        g_info.data.as_ref().filter(|d| d.is_object())
    } else {
        None
    };
    let global_entries = resolve_global_entries(&g_data.cloned().unwrap_or(json!({})), catalog);

    let layers_json: Vec<Value> = defs
        .iter()
        .map(|d| {
            let role = d.role.clone().unwrap_or_else(|| d.id.clone());
            let file_path = if d.id == "draft" { file_for(&role) } else { file_for(&d.id) };
            let exists = if d.id == "draft" { true } else { d.settings.is_some() };
            let key_count = d.settings.as_ref().and_then(|s| s.as_object()).map(|o| o.len()).unwrap_or(0);
            json!({
                "id": d.id,
                "label": d.label,
                "role": role,
                "filePath": file_path,
                "exists": exists,
                "keyCount": key_count,
            })
        })
        .collect();

    Ok(json!({
        "effective": effective,
        "draftUsed": draft_used,
        "layers": layers_json,
        "global": {
            "entries": global_entries,
            "filePath": path_str(&paths.files.global_config),
            "exists": g_info.exists,
            "parseError": g_info.parse_error,
        },
    }))
}

/* ----------------------------- bootstrap ----------------------------- */

pub fn bootstrap(conn: &Connection, paths: &WorkspacePaths, catalog: &Catalog) -> AppResult<BootstrapResponse> {
    let scopes = read_scopes(paths, catalog);
    let profiles: Vec<Profile> = profile_dao::list_profiles(conn)?.into_iter().map(with_dirty).collect();
    let active_profile_id = match profile_dao::get_active_profile_id(conn)? {
        Some(id) if profiles.iter().any(|p| p.id == id) => Some(id),
        _ => profiles.first().map(|p| p.id.clone()),
    };
    let hist = history_dao::list_history(conn, Some(40))?;

    let mut mcp = BTreeMap::new();
    for scope in ["project", "user", "local"] {
        match read_mcp(scope, paths, catalog) {
            Ok(m) => {
                let count = m
                    .get("config")
                    .and_then(|c| c.get("mcpServers"))
                    .and_then(|s| s.as_object())
                    .map(|o| o.len())
                    .unwrap_or(0);
                let val = m.get("validation");
                let summary = SummaryValidation {
                    ok: val.and_then(|v| v.get("ok")).and_then(|v| v.as_bool()).unwrap_or(false),
                    errors: val.and_then(|v| v.get("errors")).and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0),
                    warnings: val.and_then(|v| v.get("warnings")).and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0),
                };
                mcp.insert(
                    scope.to_string(),
                    McpSummary {
                        scope: scope.to_string(),
                        file_path: m.get("filePath").and_then(|v| v.as_str()).map(|s| s.to_string()),
                        exists: m.get("exists").and_then(|v| v.as_bool()),
                        parse_error: m.get("parseError").and_then(|v| v.as_str()).map(|s| s.to_string()),
                        count: Some(count),
                        validation: Some(summary),
                        error: None,
                    },
                );
            }
            Err(e) => {
                mcp.insert(
                    scope.to_string(),
                    McpSummary {
                        scope: scope.to_string(),
                        file_path: None,
                        exists: None,
                        parse_error: None,
                        count: None,
                        validation: None,
                        error: Some(e.message),
                    },
                );
            }
        }
    }

    let kb = read_keybindings(paths, catalog);
    let kb_val = kb.get("validation");
    let keybindings = KeybindingsSummary {
        file_path: kb.get("filePath").and_then(|v| v.as_str()).map(|s| s.to_string()),
        exists: kb.get("exists").and_then(|v| v.as_bool()).unwrap_or(false),
        parse_error: kb.get("parseError").and_then(|v| v.as_str()).map(|s| s.to_string()),
        block_count: kb
            .get("config")
            .and_then(|c| c.get("bindings"))
            .and_then(|b| b.as_array())
            .map(|a| a.len())
            .unwrap_or(0),
        validation: SummaryValidation {
            ok: kb_val.and_then(|v| v.get("ok")).and_then(|v| v.as_bool()).unwrap_or(false),
            errors: kb_val.and_then(|v| v.get("errors")).and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0),
            warnings: kb_val.and_then(|v| v.get("warnings")).and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0),
        },
    };

    let workspace = WorkspaceInfo {
        home: path_str(&paths.home),
        project: path_str(&paths.project),
        config_dir: path_str(&paths.config_dir),
        data_dir: path_str(&paths.data_dir),
        managed_dir: paths.managed_dir.as_ref().map(|p| path_str(p)),
        global_config_file: path_str(&paths.files.global_config),
        paths: paths.files_json(),
    };

    Ok(BootstrapResponse {
        version: 1,
        workspace,
        scopes,
        profiles,
        active_profile_id,
        history: hist,
        mcp,
        keybindings,
    })
}

pub fn history_list(conn: &Connection) -> AppResult<Vec<Value>> {
    history_dao::list_history(conn, None)
}
