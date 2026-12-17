use crate::fsutil::{compact_json, hash_hex, normalize_path, path_string};
use crate::models::{EnvironmentInfo, PathInfo};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub const TARGETS: [&str; 15] = [
    "user",
    "project",
    "local",
    "managed",
    "global",
    "mcp",
    "userMcp",
    "localMcp",
    "managedMcp",
    "keybindings",
    "userMd",
    "projectMd",
    "dotMd",
    "localMd",
    "managedMd",
];

pub const GLOBAL_SCOPES: [&str; 3] = ["global", "userMcp", "localMcp"];
pub const PROJECT_SCOPES: [&str; 7] = [
    "project",
    "local",
    "mcp",
    "localMcp",
    "projectMd",
    "dotMd",
    "localMd",
];
pub const PROJECT_CONFLICT: &str = "项目目录与用户配置目录重合，请切换项目目录后再编辑项目级配置。";
pub const MCP_SCOPES: [&str; 4] = ["mcp", "userMcp", "localMcp", "managedMcp"];
pub const READONLY_SCOPES: [&str; 3] = ["managed", "managedMcp", "managedMd"];
pub const INSTRUCTION_SCOPES: [&str; 5] = ["userMd", "projectMd", "dotMd", "localMd", "managedMd"];

pub fn is_global_scope(scope: &str) -> bool {
    GLOBAL_SCOPES.contains(&scope)
}
pub fn is_project_scope(scope: &str) -> bool {
    PROJECT_SCOPES.contains(&scope)
}
pub fn is_mcp_scope(scope: &str) -> bool {
    MCP_SCOPES.contains(&scope)
}
pub fn is_readonly_scope(scope: &str) -> bool {
    READONLY_SCOPES.contains(&scope)
}
pub fn is_instruction_scope(scope: &str) -> bool {
    INSTRUCTION_SCOPES.contains(&scope)
}

#[derive(Debug, Clone)]
pub struct Locations {
    pub project: PathBuf,
    pub home_root: PathBuf,
    pub private_dir: PathBuf,
    pub policy_dir: PathBuf,
    pub user_dir: PathBuf,
    pub config_source: &'static str,
    pub targets: HashMap<String, PathBuf>,
}

fn resolve_config(
    home_override: Option<&Path>,
    env_value: Option<String>,
) -> (Option<PathBuf>, &'static str) {
    if home_override.is_some() {
        return (None, "home");
    }
    match env_value.filter(|v| !v.is_empty()) {
        Some(v) => (Some(normalize_path(Path::new(&v))), "env"),
        None => (None, "default"),
    }
}

fn system_policy_dir() -> PathBuf {
    if cfg!(target_os = "windows") {
        PathBuf::from("C:\\Program Files\\ClaudeCode")
    } else if cfg!(target_os = "macos") {
        PathBuf::from("/Library/Application Support/ClaudeCode")
    } else {
        PathBuf::from("/etc/claude-code")
    }
}

impl Locations {
    pub fn new(project: &Path, home_override: Option<&Path>) -> Self {
        let root = normalize_path(
            &home_override
                .map(|p| p.to_path_buf())
                .unwrap_or_else(crate::fsutil::home_dir),
        );
        let (custom, config_source) =
            resolve_config(home_override, std::env::var("CLAUDE_CONFIG_DIR").ok());
        let user_dir = custom.clone().unwrap_or_else(|| root.join(".claude"));
        let global_file = if custom.is_some() {
            user_dir.join(".claude.json")
        } else {
            root.join(".claude.json")
        };
        let policy_dir = if home_override.is_some() {
            root.join("ClaudeCode")
        } else {
            system_policy_dir()
        };
        let private_dir = root.join(".ccct");
        let project = normalize_path(project);
        let mut targets = HashMap::new();
        targets.insert("user".into(), user_dir.join("settings.json"));
        targets.insert("project".into(), project.join(".claude").join("settings.json"));
        targets.insert("local".into(), project.join(".claude").join("settings.local.json"));
        targets.insert("managed".into(), policy_dir.join("managed-settings.json"));
        targets.insert("global".into(), global_file.clone());
        targets.insert("mcp".into(), project.join(".mcp.json"));
        targets.insert("userMcp".into(), global_file.clone());
        targets.insert("localMcp".into(), global_file);
        targets.insert("managedMcp".into(), policy_dir.join("managed-mcp.json"));
        targets.insert("keybindings".into(), user_dir.join("keybindings.json"));
        targets.insert("userMd".into(), user_dir.join("CLAUDE.md"));
        targets.insert("projectMd".into(), project.join("CLAUDE.md"));
        targets.insert("dotMd".into(), project.join(".claude").join("CLAUDE.md"));
        targets.insert("localMd".into(), project.join("CLAUDE.local.md"));
        targets.insert("managedMd".into(), policy_dir.join("CLAUDE.md"));
        Self {
            project,
            home_root: root,
            private_dir,
            policy_dir,
            user_dir,
            config_source,
            targets,
        }
    }

    pub fn environment(&self) -> EnvironmentInfo {
        let info = |path: &Path| PathInfo {
            path: path_string(path),
            exists: std::fs::symlink_metadata(path)
                .map(|m| m.is_dir() && !m.file_type().is_symlink())
                .unwrap_or(false),
        };
        EnvironmentInfo {
            config_dir: info(&self.user_dir),
            config_source: self.config_source.to_string(),
            project: info(&self.project),
            project_conflict: self.project_conflicts_with_user(),
            policy_dir: info(&self.policy_dir),
            data_dir: info(&self.private_dir),
        }
    }

    /// The project is the home directory itself, or its `.claude` folder is the
    /// user configuration directory (for example with CLAUDE_CONFIG_DIR). In
    /// that case project scopes would overwrite or duplicate user files.
    pub fn project_conflicts_with_user(&self) -> bool {
        self.project == self.home_root || self.project.join(".claude") == self.user_dir
    }

    pub fn target(&self, scope: &str) -> Option<&PathBuf> {
        self.targets.get(scope)
    }

    pub fn project_str(&self) -> String {
        path_string(&self.project)
    }
}

pub fn target_id(path: &Path, scope: &str, project: &str) -> String {
    let arr = serde_json::json!([
        path_string(path),
        scope,
        if scope == "localMcp" { project } else { "" }
    ]);
    hash_hex(&compact_json(&arr))
}

pub fn revision(path: &Path, scope: &str, project: &str, raw: Option<&str>) -> String {
    let mut input = target_id(path, scope, project);
    match raw {
        None => input.push_str("missing"),
        Some(text) => {
            input.push_str("present:");
            input.push_str(text);
        }
    }
    hash_hex(&input)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn resolve_config_classifies_default_env_and_home() {
        let (custom, source) = resolve_config(None, None);
        assert_eq!(source, "default");
        assert!(custom.is_none());
        let (custom, source) = resolve_config(None, Some(String::new()));
        assert_eq!(source, "default");
        assert!(custom.is_none());
        let (custom, source) = resolve_config(None, Some("/tmp/custom-claude/".into()));
        assert_eq!(source, "env");
        assert_eq!(custom.unwrap(), normalize_path(Path::new("/tmp/custom-claude/")));
        let (custom, source) =
            resolve_config(Some(Path::new("/tmp/home")), Some("/tmp/ignored".into()));
        assert_eq!(source, "home");
        assert!(custom.is_none());
    }

    #[test]
    fn environment_reports_paths_existence_and_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        let project = dir.path().join("work");
        fs::create_dir_all(&home).unwrap();
        fs::create_dir_all(&project).unwrap();
        let loc = Locations::new(&project, Some(&home));
        let env = loc.environment();
        assert_eq!(env.config_source, "home");
        assert_eq!(PathBuf::from(&env.config_dir.path), home.join(".claude"));
        assert!(!env.config_dir.exists);
        assert_eq!(PathBuf::from(&env.project.path), project);
        assert!(env.project.exists);
        assert!(!env.project_conflict);
        assert_eq!(PathBuf::from(&env.policy_dir.path), home.join("ClaudeCode"));
        assert_eq!(PathBuf::from(&env.data_dir.path), home.join(".ccct"));
        fs::create_dir(home.join(".claude")).unwrap();
        assert!(loc.environment().config_dir.exists);
        assert!(Locations::new(&home, Some(&home)).environment().project_conflict);
    }
}
