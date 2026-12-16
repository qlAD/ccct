use crate::catalog::Catalog;
use crate::database::dao::profiles as dao;
use crate::database::legacy::migrate_legacy;
use crate::error::{AppError, AppResult};
use crate::fsutil::{new_id, now_iso, read_text_file};
use crate::models::{CreateProfileInput, Profile, UpdateProfileInput};
use crate::paths::WorkspacePaths;
use rusqlite::Connection;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const WRITABLE_SCOPES: [&str; 4] = ["user", "project", "local", "global"];

pub fn scope_label(scope: &str) -> &'static str {
    match scope {
        "user" => "用户设置",
        "project" => "共享项目设置",
        "local" => "项目本地设置",
        "managed" => "托管设置",
        "global" => "全局配置",
        _ => "未知作用域",
    }
}

fn scope_name_zh(scope: &str) -> &'static str {
    match scope {
        "user" => "用户",
        "project" => "项目",
        "local" => "本地",
        "global" => "全局",
        "managed" => "托管",
        _ => "未知",
    }
}

pub fn hash_settings(settings: &Value) -> String {
    let text = serde_json::to_string(settings).unwrap_or_else(|_| "{}".to_string());
    let mut hasher = Sha256::new();
    hasher.update(text.as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub fn with_dirty(mut profile: Profile) -> Profile {
    let h = hash_settings(&profile.settings);
    let applied = profile.applied.values().any(|a| a.hash == h);
    profile.dirty = !applied;
    profile
}

pub fn pick_global_keys(catalog: &Catalog, data: &Value) -> Value {
    let mut out = Map::new();
    if let Some(obj) = data.as_object() {
        for (k, v) in obj {
            if catalog.is_global_key(k) {
                out.insert(k.clone(), v.clone());
            }
        }
    }
    Value::Object(out)
}

fn js_string_value(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        Value::Array(arr) => arr
            .iter()
            .map(|x| if x.is_null() { String::new() } else { js_string_value(x) })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".to_string(),
    }
}

/// Seed templates and existing user configuration when the profile store is empty.
pub fn initialize_store(conn: &Connection, paths: &WorkspacePaths, catalog: &Catalog) -> AppResult<()> {
    if dao::count_profiles(conn)? == 0 {
        let migrated = migrate_legacy(conn, paths)?;
        if !migrated {
            seed_store(conn, paths, catalog)?;
        }
    }
    ensure_active(conn)?;
    Ok(())
}

fn ensure_active(conn: &Connection) -> AppResult<()> {
    let profiles = dao::list_profiles(conn)?;
    if profiles.is_empty() {
        return Ok(());
    }
    let active = dao::get_active_profile_id(conn)?;
    let valid = active.as_deref().map(|id| profiles.iter().any(|p| p.id == id)).unwrap_or(false);
    if !valid {
        dao::set_active_profile_id(conn, &profiles[0].id)?;
    }
    Ok(())
}

fn seed_store(conn: &Connection, paths: &WorkspacePaths, catalog: &Catalog) -> AppResult<()> {
    let at = now_iso();
    let mut profiles: Vec<Profile> = Vec::new();
    for t in &catalog.template_list {
        let id = t.get("id").and_then(|v| v.as_str()).unwrap_or("");
        let name = t.get("name").and_then(|v| v.as_str()).unwrap_or("未命名方案");
        let description = t.get("description").and_then(|v| v.as_str()).unwrap_or("");
        let tags: Vec<String> = t
            .get("tags")
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
            .unwrap_or_default();
        let settings = t.get("settings").cloned().unwrap_or_else(|| json!({}));
        profiles.push(Profile {
            id: format!("tpl_{id}"),
            name: name.to_string(),
            description: description.to_string(),
            tags,
            settings,
            created_at: at.clone(),
            updated_at: at.clone(),
            applied: BTreeMap::new(),
            template_id: if id.is_empty() { None } else { Some(id.to_string()) },
            dirty: true,
        });
    }
    let mut active_id = profiles.first().map(|p| p.id.clone());

    let user_file = read_text_file(&paths.files.user);
    if user_file.exists && user_file.parse_error.is_none() && user_file.read_error.is_none() {
        if let Some(Value::Object(obj)) = &user_file.data {
            if !obj.is_empty() {
                let live = Profile {
                    id: new_id("p"),
                    name: "当前用户配置".to_string(),
                    description: format!("首次启动时从 {} 导入，可在此基础上继续调整。", paths.files.user.display()),
                    tags: vec!["当前配置".to_string()],
                    settings: Value::Object(obj.clone()),
                    created_at: at.clone(),
                    updated_at: at.clone(),
                    applied: BTreeMap::new(),
                    template_id: None,
                    dirty: true,
                };
                active_id = Some(live.id.clone());
                profiles.push(live);
            }
        }
    }

    for p in &profiles {
        dao::insert_profile(conn, &with_dirty(p.clone()))?;
    }
    if let Some(id) = active_id {
        dao::set_active_profile_id(conn, &id)?;
    }
    Ok(())
}

fn find_profile(conn: &Connection, id: &str) -> AppResult<Profile> {
    match dao::get_profile(conn, id)? {
        Some(p) => Ok(p),
        None => Err(AppError::new(404, "PROFILE_NOT_FOUND", format!("未找到配置方案：{id}"))),
    }
}

pub fn list_profiles(conn: &Connection) -> AppResult<Vec<Profile>> {
    Ok(dao::list_profiles(conn)?.into_iter().map(with_dirty).collect())
}

pub fn get_profile(conn: &Connection, id: &str) -> AppResult<Profile> {
    Ok(with_dirty(find_profile(conn, id)?))
}

pub fn create_profile(conn: &Connection, catalog: &Catalog, input: CreateProfileInput) -> AppResult<Profile> {
    let tpl = match input.template_id.as_deref().filter(|s| !s.is_empty()) {
        Some(tid) => match catalog.template(tid) {
            Some(t) => Some(t),
            None => {
                return Err(AppError::new(400, "TEMPLATE_NOT_FOUND", format!("未找到内置模板：{tid}")));
            }
        },
        None => None,
    };
    let trimmed = input.name.as_ref().and_then(|v| v.as_str()).map(|s| s.trim().to_string()).unwrap_or_default();
    if trimmed.is_empty() {
        return Err(AppError::new(400, "NAME_REQUIRED", "方案名称不能为空。"));
    }
    let final_settings = match &input.settings {
        Some(v) if v.is_object() => v.clone(),
        Some(_) => return Err(AppError::new(400, "INVALID_SETTINGS", "方案配置必须是 JSON 对象。")),
        None => match tpl {
            Some(t) => t.get("settings").cloned().unwrap_or_else(|| json!({})),
            None => json!({}),
        },
    };
    let description = match &input.description {
        Some(Value::String(s)) => s.clone(),
        _ => tpl.and_then(|t| t.get("description")).and_then(|v| v.as_str()).unwrap_or("").to_string(),
    };
    let tags: Vec<String> = match &input.tags {
        Some(Value::Array(arr)) => arr.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect(),
        Some(_) => Vec::new(),
        None => tpl
            .and_then(|t| t.get("tags"))
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
            .unwrap_or_default(),
    };
    let now = now_iso();
    let profile = Profile {
        id: new_id("p"),
        name: trimmed,
        description,
        tags,
        settings: final_settings,
        created_at: now.clone(),
        updated_at: now,
        applied: BTreeMap::new(),
        template_id: tpl.and_then(|t| t.get("id")).and_then(|v| v.as_str()).map(|s| s.to_string()),
        dirty: true,
    };
    dao::insert_profile(conn, &profile)?;
    if dao::get_active_profile_id(conn)?.map(|s| s.is_empty()).unwrap_or(true) {
        dao::set_active_profile_id(conn, &profile.id)?;
    }
    Ok(with_dirty(profile))
}

pub fn update_profile(conn: &Connection, id: &str, patch: UpdateProfileInput) -> AppResult<Profile> {
    let mut p = find_profile(conn, id)?;
    if let Some(name_val) = &patch.name {
        let trimmed = name_val.as_str().map(|s| s.trim().to_string()).unwrap_or_default();
        if trimmed.is_empty() {
            return Err(AppError::new(400, "NAME_REQUIRED", "方案名称不能为空。"));
        }
        p.name = trimmed;
    }
    if let Some(desc) = &patch.description {
        p.description = js_string_value(desc);
    }
    if let Some(tags_val) = &patch.tags {
        let arr = tags_val
            .as_array()
            .ok_or_else(|| AppError::new(400, "INVALID_TAGS", "标签必须是字符串数组。"))?;
        p.tags = arr
            .iter()
            .filter_map(|t| t.as_str().map(|s| s.trim().to_string()))
            .filter(|s| !s.is_empty())
            .collect();
    }
    if let Some(settings_val) = &patch.settings {
        if !settings_val.is_object() {
            return Err(AppError::new(400, "INVALID_SETTINGS", "方案配置必须是 JSON 对象。"));
        }
        p.settings = settings_val.clone();
    }
    p.updated_at = now_iso();
    dao::update_profile(conn, &p)?;
    Ok(with_dirty(p))
}

pub fn delete_profile(conn: &Connection, id: &str) -> AppResult<Value> {
    let profiles = dao::list_profiles(conn)?;
    if !profiles.iter().any(|p| p.id == id) {
        return Err(AppError::new(404, "PROFILE_NOT_FOUND", format!("未找到配置方案：{id}")));
    }
    if profiles.len() <= 1 {
        return Err(AppError::new(400, "LAST_PROFILE", "至少保留一套配置方案，无法删除最后一套。"));
    }
    dao::delete_profile(conn, id)?;
    let active = dao::get_active_profile_id(conn)?;
    let mut new_active = active;
    if new_active.as_deref() == Some(id) || new_active.as_deref().map(|a| !profiles.iter().any(|p| p.id == a)).unwrap_or(true) {
        let remaining = dao::list_profiles(conn)?;
        if let Some(first) = remaining.first() {
            dao::set_active_profile_id(conn, &first.id)?;
            new_active = Some(first.id.clone());
        }
    }
    Ok(json!({ "ok": true, "activeProfileId": new_active }))
}

pub fn activate_profile(conn: &Connection, id: &str) -> AppResult<Profile> {
    let p = find_profile(conn, id)?;
    dao::set_active_profile_id(conn, id)?;
    Ok(with_dirty(p))
}

pub fn duplicate_profile(conn: &Connection, id: &str, name: Option<String>) -> AppResult<Profile> {
    let src = find_profile(conn, id)?;
    let copy_name = match name {
        Some(n) if !n.trim().is_empty() => n.trim().to_string(),
        _ => format!("{} 副本", src.name),
    };
    let now = now_iso();
    let copy = Profile {
        id: new_id("p"),
        name: copy_name,
        description: src.description,
        tags: src.tags,
        settings: src.settings,
        created_at: now.clone(),
        updated_at: now,
        applied: BTreeMap::new(),
        template_id: None,
        dirty: true,
    };
    dao::insert_profile(conn, &copy)?;
    Ok(with_dirty(copy))
}

pub fn profile_from_scope(
    conn: &Connection,
    catalog: &Catalog,
    paths: &WorkspacePaths,
    scope: &str,
    name: Option<String>,
) -> AppResult<Profile> {
    if !WRITABLE_SCOPES.contains(&scope) {
        return Err(AppError::new(400, "INVALID_SCOPE", format!("不支持的作用域：{scope}")));
    }
    let target = paths
        .target_for_scope(scope)
        .ok_or_else(|| AppError::new(400, "INVALID_SCOPE", format!("不支持的作用域：{scope}")))?;
    let info = read_text_file(&target);
    if !info.exists {
        return Err(AppError::new(
            422,
            "NO_SOURCE_FILE",
            format!("没有找到 {} 文件：{}", scope_label(scope), target.display()),
        ));
    }
    if let Some(err) = info.parse_error.as_ref().or(info.read_error.as_ref()) {
        return Err(AppError::new(
            422,
            "INVALID_JSON",
            format!("{} 不是合法的 JSON：{err}", target.display()),
        ));
    }
    let data = match &info.data {
        Some(Value::Object(_)) => info.data.as_ref().unwrap(),
        _ => {
            return Err(AppError::new(
                422,
                "INVALID_SETTINGS",
                format!("{} 的顶层必须是 JSON 对象。", target.display()),
            ));
        }
    };
    let settings = if scope == "global" {
        pick_global_keys(catalog, data)
    } else {
        data.clone()
    };
    let stamp = chrono::Local::now().format("%m-%d %H:%M").to_string();
    let final_name = match name {
        Some(n) if !n.trim().is_empty() => n.trim().to_string(),
        _ => format!("{}配置 · {}", scope_name_zh(scope), stamp),
    };
    let input = CreateProfileInput {
        name: Some(json!(final_name)),
        description: Some(json!(format!("从 {} 读取", target.display()))),
        tags: Some(json!(["导入"])),
        settings: Some(settings),
        template_id: None,
    };
    create_profile(conn, catalog, input)
}
