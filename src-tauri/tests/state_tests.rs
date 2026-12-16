mod common;

use base64::Engine as _;
use ccct_lib::services::{profile_service, workspace};
use ccct_lib::state::{parse_cli_args, AppState, BaseOptions};
use common::{read_json, write_json};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

struct Layout {
    _tmp: tempfile::TempDir,
    home: PathBuf,
    project_a: PathBuf,
    project_b: PathBuf,
    managed: PathBuf,
}

impl Layout {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().to_path_buf();
        let home = root.join("home");
        let project_a = root.join("project-a");
        let project_b = root.join("project-b");
        let managed = root.join("managed");
        for d in [&home, &project_a, &project_b, &managed] {
            fs::create_dir_all(d).unwrap();
        }
        Self { _tmp: tmp, home, project_a, project_b, managed }
    }

    fn base(&self) -> BaseOptions {
        BaseOptions {
            home: self.home.clone(),
            config_dir: None,
            managed_dir: Some(self.managed.clone()),
            data_dir: None,
            global_config_file: None,
        }
    }

    fn device_file(&self) -> PathBuf {
        self.home.join(".claude/ccct/device-settings.json")
    }
}

#[test]
fn parse_cli_args_reads_known_flags_and_rejects_missing_values() {
    let argv: Vec<String> = ["--no-sandbox", "--home", "/tmp/h", "--project=/tmp/p", "--config-dir", "/tmp/c", "--managed-dir=/tmp/m", "--devtools", "--inspect=0"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let args = parse_cli_args(&argv).unwrap();
    assert_eq!(args.home, Some(PathBuf::from("/tmp/h")));
    assert_eq!(args.project, Some(PathBuf::from("/tmp/p")));
    assert_eq!(args.config_dir, Some(PathBuf::from("/tmp/c")));
    assert_eq!(args.managed_dir, Some(PathBuf::from("/tmp/m")));
    assert!(args.devtools);
    let err = parse_cli_args(&["--project".to_string()]).unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("INVALID_ARGS", 400));
    let err2 = parse_cli_args(&["--home=".to_string()]).unwrap_err();
    assert_eq!(err2.code, "INVALID_ARGS");
}

#[test]
fn project_precedence_switch_and_device_persistence() {
    let layout = Layout::new();
    let base = layout.base();
    let state = AppState::initialize(base.clone(), Some(layout.project_a.clone()), layout.home.clone()).unwrap();
    assert_eq!(state.paths().project, layout.project_a);
    let device = read_json(&layout.device_file());
    assert_eq!(device["version"], 1);
    assert_eq!(device["lastProject"], layout.project_a.to_string_lossy().as_ref());

    let switched = state.switch_project(&layout.project_b).unwrap();
    assert_eq!(switched, layout.project_b.to_string_lossy());
    assert_eq!(state.paths().project, layout.project_b);
    assert_eq!(read_json(&layout.device_file())["lastProject"], layout.project_b.to_string_lossy().as_ref());

    let err = state.switch_project(Path::new("/definitely/missing/ccct-dir")).unwrap_err();
    assert_eq!((err.code.as_str(), err.status), ("INVALID_PROJECT", 400));
    let file_target = layout.project_b.join("file.txt");
    fs::write(&file_target, "x").unwrap();
    let err = state.switch_project(&file_target).unwrap_err();
    assert_eq!(err.code, "INVALID_PROJECT");
    assert_eq!(state.paths().project, layout.project_b);

    drop(state);
    // cwd == home, no explicit project -> remembered project
    let reopened = AppState::initialize(base.clone(), None, layout.home.clone()).unwrap();
    assert_eq!(reopened.paths().project, layout.project_b);
    drop(reopened);

    // explicit project overrides saved state (and updates state file)
    let explicit = AppState::initialize(base.clone(), Some(layout.project_a.clone()), layout.home.clone()).unwrap();
    assert_eq!(explicit.paths().project, layout.project_a);
    assert_eq!(read_json(&layout.device_file())["lastProject"], layout.project_a.to_string_lossy().as_ref());
    drop(explicit);

    // plain cwd (not home) wins over saved project
    let from_cwd = AppState::initialize(base.clone(), None, layout.project_b.clone()).unwrap();
    assert_eq!(from_cwd.paths().project, layout.project_b);
}

#[test]
fn bootstrap_reads_isolated_workspace_paths() {
    let layout = Layout::new();
    let state = AppState::initialize(layout.base(), Some(layout.project_a.clone()), layout.home.clone()).unwrap();
    let paths = state.paths();
    let conn = state.db.lock().unwrap();
    let boot = workspace::bootstrap(&conn, &paths, &state.catalog).unwrap();
    assert_eq!(boot.profiles.len(), 5);
    assert_eq!(boot.workspace.home, layout.home.to_string_lossy());
    assert_eq!(boot.workspace.project, layout.project_a.to_string_lossy());
    assert_eq!(boot.workspace.config_dir, layout.home.join(".claude").to_string_lossy());
    assert_eq!(boot.workspace.data_dir, layout.home.join(".claude/ccct").to_string_lossy());
    assert_eq!(boot.workspace.global_config_file, layout.home.join(".claude.json").to_string_lossy());
    assert!(paths.db_file().exists());
    assert!(!boot.scopes["user"].exists);
}

#[test]
fn legacy_profiles_history_and_backups_migrate_into_sqlite() {
    let layout = Layout::new();
    let data_dir = layout.home.join(".claude/ccct");
    fs::create_dir_all(data_dir.join("backups/b_legacy")).unwrap();
    write_json(&layout.home.join(".claude/settings.json"), &json!({"model": "opus"}));
    let legacy_profile = json!({
        "id": "p_legacy",
        "name": "旧方案",
        "description": "legacy desc",
        "tags": ["old"],
        "settings": {"model": "sonnet"},
        "createdAt": "2026-01-01T00:00:00.000Z",
        "updatedAt": "2026-01-02T00:00:00.000Z",
        "applied": {},
        "templateId": "balanced"
    });
    write_json(&data_dir.join("profiles.json"), &json!({"version": 1, "activeProfileId": "p_legacy", "profiles": [legacy_profile]}));
    let backup_raw = "{\n  \"model\": \"haiku\"\n}\n";
    write_json(
        &data_dir.join("backups/b_legacy/meta.json"),
        &json!({
            "id": "b_legacy",
            "createdAt": "2026-01-01T00:00:00.000Z",
            "files": [{
                "target": layout.home.join(".claude/settings.json").to_string_lossy(),
                "existed": true,
                "contentBase64": base64::engine::general_purpose::STANDARD.encode(backup_raw.as_bytes()),
                "mode": 420
            }]
        }),
    );
    write_json(
        &data_dir.join("history.json"),
        &json!([{
            "id": "h_legacy",
            "at": "2026-01-01T00:00:00.000Z",
            "action": "apply",
            "scope": "user",
            "profileId": "p_legacy",
            "profileName": "旧方案",
            "target": layout.home.join(".claude/settings.json").to_string_lossy(),
            "backupId": "b_legacy",
            "summary": {"changes": 1}
        }]),
    );

    let state = AppState::initialize(layout.base(), Some(layout.project_a.clone()), layout.home.clone()).unwrap();
    let paths = state.paths();
    let conn = state.db.lock().unwrap();
    let boot = workspace::bootstrap(&conn, &paths, &state.catalog).unwrap();
    assert_eq!(boot.profiles.len(), 1);
    assert_eq!(boot.profiles[0].id, "p_legacy");
    assert_eq!(boot.profiles[0].name, "旧方案");
    assert_eq!(boot.profiles[0].settings["model"], "sonnet");
    assert_eq!(boot.profiles[0].template_id.as_deref(), Some("balanced"));
    assert_eq!(boot.active_profile_id.as_deref(), Some("p_legacy"));
    assert_eq!(boot.history.len(), 1);
    assert_eq!(boot.history[0]["id"], "h_legacy");

    let rolled = workspace::rollback(&conn, Some("h_legacy")).unwrap();
    assert_eq!(rolled["ok"], true);
    assert_eq!(fs::read_to_string(layout.home.join(".claude/settings.json")).unwrap(), backup_raw);
}

#[test]
fn corrupt_legacy_profiles_store_is_preserved_and_reseeded() {
    let layout = Layout::new();
    let data_dir = layout.home.join(".claude/ccct");
    fs::create_dir_all(&data_dir).unwrap();
    fs::write(data_dir.join("profiles.json"), "{ not valid json").unwrap();
    let state = AppState::initialize(layout.base(), Some(layout.project_a.clone()), layout.home.clone()).unwrap();
    let paths = state.paths();
    let conn = state.db.lock().unwrap();
    let boot = workspace::bootstrap(&conn, &paths, &state.catalog).unwrap();
    assert_eq!(boot.profiles.len(), 5);
    let corrupt_copies: Vec<_> = fs::read_dir(&data_dir)
        .unwrap()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("profiles.json.corrupt-"))
        .collect();
    assert_eq!(corrupt_copies.len(), 1);
    let _ = profile_service::list_profiles(&conn).unwrap();
    let _ = std::any::type_name::<Value>();
}
