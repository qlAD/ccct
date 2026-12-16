use crate::catalog::Catalog;
use crate::database;
use crate::error::{AppError, AppResult};
use crate::fsutil::{atomic_write_file, is_dir, json_pretty, read_text_file};
use crate::paths::{normalize_path, resolve_paths, ResolveOptions, WorkspacePaths};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, RwLock};

#[derive(Debug, Clone, Default)]
pub struct BaseOptions {
    pub home: PathBuf,
    pub config_dir: Option<PathBuf>,
    pub managed_dir: Option<PathBuf>,
    pub data_dir: Option<PathBuf>,
    pub global_config_file: Option<PathBuf>,
}

impl BaseOptions {
    fn resolve_opts(&self, project: PathBuf) -> ResolveOptions {
        ResolveOptions {
            home: Some(self.home.clone()),
            project: Some(project),
            config_dir: self.config_dir.clone(),
            managed_dir: self.managed_dir.clone(),
            data_dir: self.data_dir.clone(),
            global_config_file: self.global_config_file.clone(),
        }
    }

    pub fn device_settings_path(&self) -> PathBuf {
        let paths = resolve_paths(&self.resolve_opts(self.home.clone()));
        paths.device_settings_file()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DeviceSettings {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub last_project: Option<String>,
}

pub fn read_device_settings(base: &BaseOptions) -> DeviceSettings {
    let info = read_text_file(&base.device_settings_path());
    if info.parse_error.is_some() || info.read_error.is_some() {
        return DeviceSettings { version: 1, last_project: None };
    }
    match info.data {
        Some(Value::Object(_)) => serde_json::from_value(info.data.unwrap()).unwrap_or(DeviceSettings { version: 1, last_project: None }),
        _ => DeviceSettings { version: 1, last_project: None },
    }
}

use serde_json::Value;

pub fn write_device_settings(base: &BaseOptions, settings: &DeviceSettings) -> AppResult<()> {
    let value = serde_json::to_value(settings).unwrap_or_else(|_| serde_json::json!({}));
    atomic_write_file(&base.device_settings_path(), json_pretty(&value).as_bytes(), Some(0o600))
        .map_err(|e| AppError::new(500, "DEVICE_SETTINGS_FAILED", format!("无法保存设备设置：{e}")))?;
    Ok(())
}

fn pick_initial_project(arg_project: Option<PathBuf>, device: &DeviceSettings, cwd: &Path, home: &Path) -> PathBuf {
    if let Some(p) = arg_project {
        return normalize_path(&p);
    }
    let resolved_cwd = normalize_path(cwd);
    let resolved_home = normalize_path(home);
    let is_root = resolved_cwd.parent().is_none();
    if resolved_cwd != resolved_home && !is_root {
        return resolved_cwd;
    }
    if let Some(last) = &device.last_project {
        let p = PathBuf::from(last);
        if is_dir(&p) {
            return normalize_path(&p);
        }
    }
    if !is_root {
        resolved_cwd
    } else {
        resolved_home
    }
}

#[derive(Debug, Clone, Default)]
pub struct CliArgs {
    pub home: Option<PathBuf>,
    pub project: Option<PathBuf>,
    pub config_dir: Option<PathBuf>,
    pub managed_dir: Option<PathBuf>,
    pub devtools: bool,
}

/// Parse CCCT-specific flags; unknown switches (including Tauri/GTK switches) are ignored.
pub fn parse_cli_args(argv: &[String]) -> AppResult<CliArgs> {
    let mut out = CliArgs::default();
    let value_flags = ["--home", "--project", "--config-dir", "--managed-dir"];
    let mut i = 0usize;
    while i < argv.len() {
        let a = argv[i].as_str();
        if a == "--devtools" {
            out.devtools = true;
            i += 1;
            continue;
        }
        if value_flags.contains(&a) {
            let val = argv.get(i + 1).cloned();
            if val.is_none() || val.as_deref().map(|v| v.is_empty() || v.starts_with("--")).unwrap_or(false) {
                return Err(AppError::new(400, "INVALID_ARGS", format!("选项 {a} 需要一个目录参数。")));
            }
            set_arg(&mut out, a, val.unwrap());
            i += 2;
            continue;
        }
        if let Some(eq) = a.find('=') {
            let flag = &a[..eq];
            let val = &a[eq + 1..];
            if value_flags.contains(&flag) {
                if val.is_empty() {
                    return Err(AppError::new(400, "INVALID_ARGS", format!("选项 {flag} 需要一个目录参数。")));
                }
                set_arg(&mut out, flag, val.to_string());
            }
        }
        i += 1;
    }
    Ok(out)
}

fn set_arg(out: &mut CliArgs, flag: &str, val: String) {
    match flag {
        "--home" => out.home = Some(PathBuf::from(val)),
        "--project" => out.project = Some(PathBuf::from(val)),
        "--config-dir" => out.config_dir = Some(PathBuf::from(val)),
        "--managed-dir" => out.managed_dir = Some(PathBuf::from(val)),
        _ => {}
    }
}

pub struct Inner {
    pub base: BaseOptions,
    pub paths: WorkspacePaths,
}

pub struct AppState {
    pub inner: RwLock<Inner>,
    pub db: Mutex<Connection>,
    pub catalog: Catalog,
}

impl AppState {
    pub fn initialize(base: BaseOptions, arg_project: Option<PathBuf>, cwd: PathBuf) -> AppResult<Self> {
        let card = Catalog::load();
        let provisional = resolve_paths(&base.resolve_opts(base.home.clone()));
        let _ = provisional;
        let device = read_device_settings(&base);
        let project = pick_initial_project(arg_project, &device, &cwd, &base.home);
        let paths = resolve_paths(&base.resolve_opts(project));
        let conn = database::open(&paths.db_file())?;
        crate::services::profile_service::initialize_store(&conn, &paths, &card)?;
        let mut next_device = device;
        next_device.version = 1;
        next_device.last_project = Some(paths.project.to_string_lossy().to_string());
        write_device_settings(&base, &next_device)?;
        Ok(Self {
            inner: RwLock::new(Inner { base, paths }),
            db: Mutex::new(conn),
            catalog: card,
        })
    }

    pub fn paths(&self) -> WorkspacePaths {
        self.inner.read().unwrap().paths.clone()
    }

    pub fn base(&self) -> BaseOptions {
        self.inner.read().unwrap().base.clone()
    }

    /// Switch the active project directory; persists `lastProject` in device settings.
    pub fn switch_project(&self, dir: &Path) -> AppResult<String> {
        let resolved = normalize_path(dir);
        if !is_dir(&resolved) {
            return Err(AppError::new(
                400,
                "INVALID_PROJECT",
                format!("项目目录不存在或不是目录：{}", resolved.to_string_lossy()),
            ));
        }
        let inner = self.inner.read().unwrap();
        let new_paths = resolve_paths(&inner.base.resolve_opts(resolved));
        // Validate the new workspace paths before committing the switch.
        let _ = crate::services::workspace::read_scopes(&new_paths, &self.catalog);
        let mut device = read_device_settings(&inner.base);
        device.version = 1;
        device.last_project = Some(new_paths.project.to_string_lossy().to_string());
        write_device_settings(&inner.base, &device)?;
        let project_str = new_paths.project.to_string_lossy().to_string();
        drop(inner);
        let mut inner = self.inner.write().unwrap();
        inner.paths = new_paths;
        Ok(project_str)
    }

    pub fn get_open_targets(&self) -> Value {
        let p = self.paths();
        serde_json::json!({
            "configDir": p.config_dir.to_string_lossy(),
            "dataDir": p.data_dir.to_string_lossy(),
            "project": p.project.to_string_lossy(),
        })
    }
}
