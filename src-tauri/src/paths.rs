use serde::Serialize;
use std::path::{Component, Path, PathBuf};

/// Lexically normalize a path like Node's `path.resolve` (no filesystem access).
pub fn normalize_path(path: &Path) -> PathBuf {
    let abs = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/")).join(path)
    };
    let mut out = PathBuf::new();
    for comp in abs.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    if out.as_os_str().is_empty() {
        PathBuf::from("/")
    } else {
        out
    }
}

pub fn default_managed_dir() -> PathBuf {
    if cfg!(target_os = "macos") {
        PathBuf::from("/Library/Application Support/ClaudeCode")
    } else if cfg!(target_os = "windows") {
        PathBuf::from("C:\\Program Files\\ClaudeCode")
    } else {
        PathBuf::from("/etc/claude-code")
    }
}

pub fn default_home() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/"))
}

#[derive(Debug, Clone, Default)]
pub struct ResolveOptions {
    pub home: Option<PathBuf>,
    pub project: Option<PathBuf>,
    pub config_dir: Option<PathBuf>,
    pub global_config_file: Option<PathBuf>,
    pub managed_dir: Option<PathBuf>,
    pub data_dir: Option<PathBuf>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FilePaths {
    pub user: PathBuf,
    pub project: PathBuf,
    pub local: PathBuf,
    pub global_config: PathBuf,
    pub mcp_project: PathBuf,
    pub keybindings: PathBuf,
}

#[derive(Debug, Clone, Serialize)]
pub struct ManagedPaths {
    pub main: Option<PathBuf>,
    pub dir: Option<PathBuf>,
    pub mcp: Option<PathBuf>,
}

#[derive(Debug, Clone)]
pub struct WorkspacePaths {
    pub home: PathBuf,
    pub project: PathBuf,
    pub config_dir: PathBuf,
    pub data_dir: PathBuf,
    pub managed_dir: Option<PathBuf>,
    pub project_config_dir: PathBuf,
    pub files: FilePaths,
    pub managed: ManagedPaths,
}

impl WorkspacePaths {
    pub fn target_for_scope(&self, scope: &str) -> Option<PathBuf> {
        match scope {
            "user" => Some(self.files.user.clone()),
            "project" => Some(self.files.project.clone()),
            "local" => Some(self.files.local.clone()),
            "global" => Some(self.files.global_config.clone()),
            _ => None,
        }
    }

    pub fn db_file(&self) -> PathBuf {
        self.data_dir.join("ccct.db")
    }

    pub fn device_settings_file(&self) -> PathBuf {
        self.data_dir.join("device-settings.json")
    }

    pub fn files_json(&self) -> serde_json::Value {
        serde_json::json!({
            "user": self.files.user.to_string_lossy(),
            "project": self.files.project.to_string_lossy(),
            "local": self.files.local.to_string_lossy(),
            "globalConfig": self.files.global_config.to_string_lossy(),
            "mcpProject": self.files.mcp_project.to_string_lossy(),
            "keybindings": self.files.keybindings.to_string_lossy(),
        })
    }
}

pub fn resolve_paths(opts: &ResolveOptions) -> WorkspacePaths {
    let home = normalize_path(&opts.home.clone().unwrap_or_else(default_home));
    let project = normalize_path(&opts.project.clone().unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| home.clone())));
    let default_config_dir = home.join(".claude");
    let config_dir = normalize_path(&opts.config_dir.clone().unwrap_or_else(|| default_config_dir.clone()));
    let is_default_config_dir = config_dir == default_config_dir;
    let global_config = normalize_path(
        &opts
            .global_config_file
            .clone()
            .unwrap_or_else(|| {
                if is_default_config_dir {
                    home.join(".claude.json")
                } else {
                    config_dir.join(".claude.json")
                }
            }),
    );
    let managed_dir = Some(normalize_path(&opts.managed_dir.clone().unwrap_or_else(default_managed_dir)));
    let data_dir = normalize_path(&opts.data_dir.clone().unwrap_or_else(|| config_dir.join("ccct")));
    let project_config_dir = project.join(".claude");

    WorkspacePaths {
        files: FilePaths {
            user: config_dir.join("settings.json"),
            project: project_config_dir.join("settings.json"),
            local: project_config_dir.join("settings.local.json"),
            global_config,
            mcp_project: project.join(".mcp.json"),
            keybindings: config_dir.join("keybindings.json"),
        },
        managed: ManagedPaths {
            main: managed_dir.as_ref().map(|d| d.join("managed-settings.json")),
            dir: managed_dir.as_ref().map(|d| d.join("managed-settings.d")),
            mcp: managed_dir.as_ref().map(|d| d.join("managed-mcp.json")),
        },
        home,
        project,
        config_dir,
        data_dir,
        managed_dir,
        project_config_dir,
    }
}
