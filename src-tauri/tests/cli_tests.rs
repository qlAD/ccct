use ccct_lib::cli::{dispatch, CliOutput, SCOPE_TITLES};
use ccct_lib::locations::TARGETS;
use ccct_lib::VERSION;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use tempfile::tempdir;

fn run(args: &[&str]) -> CliOutput {
    let owned: Vec<String> = args.iter().map(|arg| arg.to_string()).collect();
    dispatch(&owned).expect("args should enter CLI mode")
}

fn path_str(path: &Path) -> String {
    path.to_str().unwrap().to_string()
}

fn workspace() -> (tempfile::TempDir, PathBuf, PathBuf) {
    let dir = tempdir().unwrap();
    let home = dir.path().join("home");
    let project = dir.path().join("project");
    fs::create_dir_all(&home).unwrap();
    fs::create_dir_all(&project).unwrap();
    (dir, home, project)
}

#[test]
fn desktop_launch_flags_do_not_enter_cli_mode() {
    let args = vec!["--home".to_string(), "/tmp/ccct".to_string()];
    assert!(dispatch(&args).is_none());
    let args = vec!["--devtools".to_string(), "--project".to_string(), "/tmp/p".to_string()];
    assert!(dispatch(&args).is_none());
    assert!(dispatch(&[]).is_none());
}

#[test]
fn version_and_help_outputs() {
    let out = run(&["--version"]);
    assert_eq!(out.code, 0);
    assert_eq!(out.stdout, format!("CCCT {VERSION}\n"));
    assert!(out.stderr.is_empty());

    let out = run(&["--version", "--json"]);
    assert_eq!(out.code, 0);
    let value: Value = serde_json::from_str(&out.stdout).unwrap();
    assert_eq!(value["name"], "CCCT");
    assert_eq!(value["version"], VERSION);

    let out = run(&["--help"]);
    assert_eq!(out.code, 0);
    for keyword in ["--version", "--list-scopes", "--check", "--doctor", "--json", "--home"] {
        assert!(out.stdout.contains(keyword), "help missing {keyword}");
    }
}

#[test]
fn scope_titles_cover_all_targets() {
    assert_eq!(SCOPE_TITLES.len(), TARGETS.len());
    for (target, (id, title)) in TARGETS.iter().zip(SCOPE_TITLES.iter()) {
        assert_eq!(target, id);
        assert!(!title.is_empty());
    }
}

#[test]
fn list_scopes_outputs_json_and_human_text_without_side_effects() {
    let (_dir, home, project) = workspace();
    let args = [
        "--list-scopes",
        "--json",
        "--home",
        &path_str(&home),
        "--project",
        &path_str(&project),
    ];
    let out = run(&args);
    assert_eq!(out.code, 0, "{}", out.stderr);
    let value: Value = serde_json::from_str(&out.stdout).unwrap();
    assert_eq!(value["version"], VERSION);
    assert_eq!(value["projectConflict"], false);
    let scopes = value["scopes"].as_array().unwrap();
    assert_eq!(scopes.len(), 15);
    let managed = scopes
        .iter()
        .find(|item| item["id"] == "managed")
        .unwrap();
    assert_eq!(managed["title"], "托管策略");
    assert_eq!(managed["readonly"], true);
    let user = scopes.iter().find(|item| item["id"] == "user").unwrap();
    assert_eq!(user["title"], "用户级配置");
    assert!(user["path"].as_str().unwrap().ends_with(".claude/settings.json"));
    assert_eq!(user["exists"], false);

    let out = run(&[
        "--list-scopes",
        "--home",
        &path_str(&home),
        "--project",
        &path_str(&project),
    ]);
    assert_eq!(out.code, 0);
    assert!(out.stdout.contains("user（用户级配置）"));
    assert!(out.stdout.contains("managed（托管策略）"));
    assert!(!home.join(".ccct").exists());
    assert!(!project.join(".claude").exists());
}

#[test]
fn check_valid_config_passes_and_invalid_config_fails() {
    let (_dir, home, project) = workspace();
    fs::create_dir_all(home.join(".claude")).unwrap();
    fs::write(home.join(".claude/settings.json"), "{}").unwrap();
    let out = run(&[
        "--check",
        "--json",
        "--home",
        &path_str(&home),
        "--project",
        &path_str(&project),
    ]);
    assert_eq!(out.code, 0, "{}", out.stdout);
    let value: Value = serde_json::from_str(&out.stdout).unwrap();
    assert_eq!(value["ok"], true);
    assert_eq!(value["errors"], 0);
    assert_eq!(value["issues"].as_array().unwrap().len(), 0);
    assert!(!home.join(".ccct").exists());

    fs::write(home.join(".claude/settings.json"), "{ not json").unwrap();
    let out = run(&[
        "--check",
        "--json",
        "--home",
        &path_str(&home),
        "--project",
        &path_str(&project),
    ]);
    assert_eq!(out.code, 1);
    let value: Value = serde_json::from_str(&out.stdout).unwrap();
    assert_eq!(value["ok"], false);
    assert_eq!(value["project"], path_str(&project));
    let issues = value["issues"].as_array().unwrap();
    assert!(issues
        .iter()
        .any(|issue| issue["scope"] == "user" && issue["level"] == "error"));

    let human = run(&[
        "--check",
        "--home",
        &path_str(&home),
        "--project",
        &path_str(&project),
    ]);
    assert_eq!(human.code, 1);
    assert!(human.stdout.contains("[error] user"));
    assert!(human.stdout.contains("个错误"));
}

#[test]
fn check_treats_unknown_settings_as_warnings() {
    let (_dir, home, project) = workspace();
    fs::create_dir_all(home.join(".claude")).unwrap();
    fs::write(
        home.join(".claude/settings.json"),
        r#"{"ccctUnknownExampleKey":true}"#,
    )
    .unwrap();
    let out = run(&[
        "--check",
        "--json",
        "--home",
        &path_str(&home),
        "--project",
        &path_str(&project),
    ]);
    assert_eq!(out.code, 0, "{}", out.stdout);
    let value: Value = serde_json::from_str(&out.stdout).unwrap();
    assert_eq!(value["ok"], true);
    assert_eq!(value["errors"], 0);
    assert!(value["warnings"].as_u64().unwrap() >= 1);
    assert!(value["issues"]
        .as_array()
        .unwrap()
        .iter()
        .any(|issue| issue["level"] == "warning"));
}

#[test]
fn check_reports_project_directory_conflict() {
    let dir = tempdir().unwrap();
    let home = dir.path().join("home");
    fs::create_dir_all(&home).unwrap();
    let out = run(&[
        "--check",
        "--json",
        "--home",
        &path_str(&home),
        "--project",
        &path_str(&home),
    ]);
    assert_eq!(out.code, 1);
    let value: Value = serde_json::from_str(&out.stdout).unwrap();
    assert_eq!(value["ok"], false);
    let issues = value["issues"].as_array().unwrap();
    let conflict = issues
        .iter()
        .find(|issue| issue["scope"] == "project")
        .unwrap();
    assert_eq!(conflict["level"], "error");
    assert!(conflict["message"].as_str().unwrap().contains("重合"));
}

#[test]
fn doctor_reports_environment_without_writing_files() {
    let (_dir, home, project) = workspace();
    let out = run(&[
        "--doctor",
        "--json",
        "--home",
        &path_str(&home),
        "--project",
        &path_str(&project),
    ]);
    assert_eq!(out.code, 0, "{}", out.stdout);
    let value: Value = serde_json::from_str(&out.stdout).unwrap();
    assert_eq!(value["healthy"], true);
    assert_eq!(value["projectConflict"], false);
    assert_eq!(value["configSource"], "home");
    assert_eq!(value["scopesTotal"], 15);
    assert_eq!(value["database"]["exists"], false);
    assert!(value["scopeErrors"].as_array().unwrap().is_empty());
    assert!(value["runtime"]["os"].as_str().unwrap().len() > 0);
    assert!(!home.join(".ccct").exists());
    assert!(!project.join(".claude").exists());

    let human = run(&[
        "--doctor",
        "--home",
        &path_str(&home),
        "--project",
        &path_str(&project),
    ]);
    assert_eq!(human.code, 0);
    assert!(human.stdout.contains("环境检查"));
    assert!(human.stdout.contains("结论：环境正常"));
}

#[test]
fn doctor_detects_project_conflict_and_reads_last_project_without_writing() {
    let (_dir, home, project) = workspace();
    fs::create_dir_all(home.join(".ccct")).unwrap();
    let settings = home.join(".ccct/device-settings.json");
    let content = format!(
        r#"{{"version":1,"lastProject":{},"closeBehavior":"quit"}}"#,
        serde_json::to_string(&path_str(&project)).unwrap()
    );
    fs::write(&settings, &content).unwrap();
    let out = run(&["--doctor", "--json", "--home", &path_str(&home)]);
    assert_eq!(out.code, 0, "{}", out.stdout);
    let value: Value = serde_json::from_str(&out.stdout).unwrap();
    assert!(value["project"]
        .as_str()
        .unwrap()
        .ends_with("project"));
    assert_eq!(fs::read_to_string(&settings).unwrap(), content);

    let conflict = run(&[
        "--doctor",
        "--json",
        "--home",
        &path_str(&home),
        "--project",
        &path_str(&home),
    ]);
    assert_eq!(conflict.code, 1);
    let value: Value = serde_json::from_str(&conflict.stdout).unwrap();
    assert_eq!(value["healthy"], false);
    assert_eq!(value["projectConflict"], true);
}

#[test]
fn invalid_cli_usage_returns_exit_code_2() {
    let out = run(&["--check", "--bogus"]);
    assert_eq!(out.code, 2);
    assert!(out.stderr.contains("未知选项"));
    let out = run(&["--check", "--version"]);
    assert_eq!(out.code, 2);
    assert!(out.stderr.contains("一次只能"));
    let out = run(&["--json"]);
    assert_eq!(out.code, 2);
    assert!(out.stderr.contains("需要指定命令选项"));
    let out = run(&["--check", "--home"]);
    assert_eq!(out.code, 2);
    assert!(out.stderr.contains("需要一个目录参数"));
    let out = run(&["--check", "--devtools"]);
    assert_eq!(out.code, 2);
    assert!(out.stderr.contains("仅用于启动桌面应用"));
}

#[test]
fn missing_or_invalid_project_returns_structured_error() {
    let (_dir, home, project) = workspace();
    let missing = project.join("does-not-exist");
    let out = run(&[
        "--check",
        "--json",
        "--home",
        &path_str(&home),
        "--project",
        &path_str(&missing),
    ]);
    assert_eq!(out.code, 1);
    let value: Value = serde_json::from_str(&out.stdout).unwrap();
    assert_eq!(value["ok"], false);
    assert!(value["error"].as_str().unwrap().contains("不存在"));
}
