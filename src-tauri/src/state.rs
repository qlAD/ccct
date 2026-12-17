use crate::catalog::Catalog;
use crate::database;
use crate::error::{ApiError, AppResult};
use crate::fsutil::{directory, home_dir, normalize_path, path_string};
use crate::locations::Locations;
use crate::models::{CloseBehavior, DeviceSettings};
use crate::store::{read_device_settings, write_device_settings, Store};
use crate::usage::{self, UsageStats};
use rusqlite::Connection;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Debug, Clone, Default)]
pub struct BaseOptions {
    pub home: Option<PathBuf>,
}

pub struct Inner {
    pub base: BaseOptions,
    pub locations: Locations,
    pub conn: Connection,
}

pub struct AppState {
    inner: Mutex<Inner>,
    catalog: Catalog,
}

fn valid_project_dir(path: &Path) -> AppResult<PathBuf> {
    let normalized = normalize_path(path);
    match directory(&normalized, false) {
        Ok(true) => Ok(normalized),
        Ok(false) => Err(ApiError::new(400, "指定项目目录不存在。")),
        Err(e) => Err(e),
    }
}

fn pick_initial_project(arg_project: Option<PathBuf>, device: &DeviceSettings, home: Option<&Path>) -> AppResult<PathBuf> {
    if let Some(p) = arg_project {
        return valid_project_dir(&p);
    }
    if let Some(last) = &device.last_project {
        let p = PathBuf::from(last);
        if directory(&p, false).unwrap_or(false) {
            return valid_project_dir(&p);
        }
    }
    let cwd = normalize_path(&std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let root = normalize_path(&home.map(|p| p.to_path_buf()).unwrap_or_else(home_dir));
    let is_root = cwd.parent().is_none();
    if cwd != root && !is_root {
        return valid_project_dir(&cwd);
    }
    if directory(&root, false).unwrap_or(false) {
        return valid_project_dir(&root);
    }
    if !is_root {
        return valid_project_dir(&cwd);
    }
    Err(ApiError::new(400, "指定项目目录不存在。"))
}

/// Resolve the effective project directory without creating or updating any
/// files (unlike [`AppState::initialize`], which creates the database and
/// writes `device-settings.json`).
pub fn resolve_project_dir(arg_project: Option<PathBuf>, home: Option<&Path>) -> AppResult<PathBuf> {
    let provisional = Locations::new(
        &home.map(|p| p.to_path_buf()).unwrap_or_else(home_dir),
        home,
    );
    let device = read_device_settings(&provisional.private_dir);
    pick_initial_project(arg_project, &device, home)
}

impl AppState {
    pub fn initialize(base: BaseOptions, arg_project: Option<PathBuf>, catalog: Catalog) -> AppResult<Self> {
        let provisional = Locations::new(
            &base.home.clone().unwrap_or_else(home_dir),
            base.home.as_deref(),
        );
        let device = read_device_settings(&provisional.private_dir);
        let project = pick_initial_project(arg_project, &device, base.home.as_deref())?;
        let locations = Locations::new(&project, base.home.as_deref());
        let conn = database::open(&locations.private_dir)?;
        {
            let store = Store::new(&conn, &locations, &catalog);
            store.initialize()?;
        }
        let settings = DeviceSettings {
            version: 1,
            last_project: Some(locations.project_str()),
            close_behavior: device.close_behavior,
        };
        let _ = write_device_settings(&locations.private_dir, &settings);
        Ok(Self {
            inner: Mutex::new(Inner {
                base,
                locations,
                conn,
            }),
            catalog,
        })
    }

    pub fn with_store<T>(&self, f: impl FnOnce(&Store<'_>) -> AppResult<T>) -> AppResult<T> {
        let guard = self.inner.lock().map_err(|_| ApiError::new(500, "内部状态锁失败。"))?;
        let store = Store::new(&guard.conn, &guard.locations, &self.catalog);
        f(&store)
    }

    pub fn usage_stats(&self, days: Option<u32>) -> AppResult<UsageStats> {
        let guard = self.inner.lock().map_err(|_| ApiError::new(500, "内部状态锁失败。"))?;
        usage::load_stats(&guard.conn, &guard.locations.user_dir, days)
    }

    pub fn current_project(&self) -> AppResult<String> {
        let guard = self.inner.lock().map_err(|_| ApiError::new(500, "内部状态锁失败。"))?;
        Ok(path_string(&guard.locations.project))
    }

    pub fn switch_project(&self, dir: &Path) -> AppResult<String> {
        let resolved = valid_project_dir(dir)?;
        let mut guard = self.inner.lock().map_err(|_| ApiError::new(500, "内部状态锁失败。"))?;
        let locations = Locations::new(&resolved, guard.base.home.as_deref());
        if locations.project_conflicts_with_user() {
            return Err(ApiError::new(
                400,
                "项目目录不能是用户主目录或与用户配置目录重合，请选择独立项目目录。",
            ));
        }
        // Validate the target workspace paths before committing the switch.
        let store = Store::new(&guard.conn, &locations, &self.catalog);
        let _ = store.state()?;
        let existing = read_device_settings(&locations.private_dir);
        let settings = DeviceSettings {
            version: 1,
            last_project: Some(locations.project_str()),
            close_behavior: existing.close_behavior,
        };
        write_device_settings(&locations.private_dir, &settings)?;
        let project = locations.project_str();
        guard.locations = locations;
        Ok(project)
    }

    pub fn close_behavior(&self) -> Option<CloseBehavior> {
        let guard = self.inner.lock().ok()?;
        read_device_settings(&guard.locations.private_dir).close_behavior
    }

    pub fn set_close_behavior(&self, behavior: CloseBehavior) -> AppResult<()> {
        let guard = self.inner.lock().map_err(|_| ApiError::new(500, "内部状态锁失败。"))?;
        let private_dir = guard.locations.private_dir.clone();
        let mut settings = read_device_settings(&private_dir);
        settings.version = 1;
        if settings.last_project.is_none() {
            settings.last_project = Some(guard.locations.project_str());
        }
        settings.close_behavior = Some(behavior);
        write_device_settings(&private_dir, &settings)
    }
}
