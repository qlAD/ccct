//! 无界面命令行模式：--version、--list-scopes、--check、--doctor。
//!
//! 这些命令为只读操作：使用内存数据库读取状态，不创建 `ccct.db`、不写入
//! `device-settings.json`，也不读取或修改真实用户配置之外的文件（除非显式
//! 通过 `--home` / `--project` 指定）。

use crate::catalog::Catalog;
use crate::database;
use crate::error::ApiError;
use crate::fsutil::path_string;
use crate::locations::{is_project_scope, Locations, PROJECT_CONFLICT, TARGETS};
use crate::models::{Issue, ScopeState, StateResponse};
use crate::state::resolve_project_dir;
use crate::store::{self, Store};
use crate::validation::validate_scope;
use crate::VERSION;
use serde::Serialize;
use serde_json::{json, Value};
use std::path::PathBuf;

pub const SCOPE_TITLES: [(&str, &str); 15] = [
    ("user", "用户级配置"),
    ("project", "项目级配置"),
    ("local", "项目本地配置"),
    ("managed", "托管策略"),
    ("global", "全局偏好"),
    ("mcp", "项目 MCP"),
    ("userMcp", "用户 MCP"),
    ("localMcp", "本地 MCP"),
    ("managedMcp", "托管 MCP"),
    ("keybindings", "键盘快捷键"),
    ("userMd", "用户指令"),
    ("projectMd", "项目指令"),
    ("dotMd", "目录指令"),
    ("localMd", "本地指令"),
    ("managedMd", "托管指令"),
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CliOutput {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

#[derive(Debug, Default)]
struct ParsedArgs {
    help: bool,
    version: bool,
    list_scopes: bool,
    check: bool,
    doctor: bool,
    json: bool,
    home: Option<PathBuf>,
    project: Option<PathBuf>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ScopeEntry {
    id: &'static str,
    title: &'static str,
    path: String,
    readonly: bool,
    exists: bool,
    error: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CheckIssue {
    scope: String,
    level: String,
    path: String,
    message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ScopeError {
    scope: String,
    path: String,
    message: String,
}

fn scope_title(scope: &str) -> &str {
    SCOPE_TITLES
        .iter()
        .find(|(id, _)| *id == scope)
        .map(|(_, title)| *title)
        .unwrap_or(scope)
}

fn help_text() -> String {
    format!(
        "CCCT — Claude Code Configure Tool（{VERSION}）

用法：
  ccct [选项]                启动桌面应用
  ccct --version             显示版本
  ccct --help                显示帮助
  ccct --list-scopes         列出 15 个配置作用域与路径
  ccct --check               只读校验当前配置（发现错误时退出码 1）
  ccct --doctor              检查环境、目录与配置读取状态

通用选项：
  --home <目录>              使用模拟用户目录（不读写真实配置）
  --project <目录>           指定项目根目录
  --json                     以 JSON 输出（--version / --list-scopes / --check / --doctor）
  --devtools                 启动桌面应用时打开开发者工具

说明：
  --list-scopes、--check 与 --doctor 不会写入配置、数据库或设备设置。
  --check 仅警告时退出码为 0，发现错误时为 1。
"
    )
}

fn is_cli_invocation(args: &[String]) -> bool {
    args.iter().any(|arg| {
        let flag = arg.split_once('=').map(|(name, _)| name).unwrap_or(arg.as_str());
        matches!(
            flag,
            "-h" | "--help"
                | "-V"
                | "--version"
                | "--list-scopes"
                | "--check"
                | "--doctor"
                | "--json"
        )
    })
}

fn parse_args(args: &[String]) -> Result<ParsedArgs, String> {
    let mut out = ParsedArgs::default();
    let mut index = 0;
    while index < args.len() {
        let arg = &args[index];
        let (flag, inline) = match arg.split_once('=') {
            Some((name, value)) => (name, Some(value.to_string())),
            None => (arg.as_str(), None),
        };
        match flag {
            "-h" | "--help" => out.help = true,
            "-V" | "--version" => out.version = true,
            "--list-scopes" => out.list_scopes = true,
            "--check" => out.check = true,
            "--doctor" => out.doctor = true,
            "--json" => out.json = true,
            "--home" | "--project" => {
                let value = match inline {
                    Some(value) => value,
                    None => {
                        index += 1;
                        let Some(value) = args.get(index) else {
                            return Err(format!("选项 {flag} 需要一个目录参数。"));
                        };
                        if value.starts_with("--") {
                            return Err(format!("选项 {flag} 需要一个目录参数。"));
                        }
                        value.clone()
                    }
                };
                if value.is_empty() {
                    return Err(format!("选项 {flag} 需要一个目录参数。"));
                }
                if flag == "--home" {
                    out.home = Some(PathBuf::from(value));
                } else {
                    out.project = Some(PathBuf::from(value));
                }
            }
            "--devtools" => return Err("选项 --devtools 仅用于启动桌面应用。".to_string()),
            _ => return Err(format!("未知选项：{arg}")),
        }
        index += 1;
    }
    Ok(out)
}

fn usage_error(message: &str) -> CliOutput {
    CliOutput {
        code: 2,
        stdout: String::new(),
        stderr: format!("错误：{message}\n使用 ccct --help 查看用法。\n"),
    }
}

fn ok_json(value: &Value) -> CliOutput {
    CliOutput {
        code: 0,
        stdout: format!(
            "{}\n",
            serde_json::to_string_pretty(value).unwrap_or_else(|_| value.to_string())
        ),
        stderr: String::new(),
    }
}

fn app_error(json_mode: bool, message: &str) -> CliOutput {
    if json_mode {
        let value = json!({ "ok": false, "error": message });
        let mut out = ok_json(&value);
        out.code = 1;
        out
    } else {
        CliOutput {
            code: 1,
            stdout: String::new(),
            stderr: format!("错误：{message}\n"),
        }
    }
}

fn load_state(locations: &Locations, catalog: &Catalog) -> Result<StateResponse, ApiError> {
    let conn = database::open_in_memory()?;
    let store = Store::new(&conn, locations, catalog);
    store.initialize()?;
    store.state()
}

fn scope_state(state: &StateResponse, scope: &str) -> Result<ScopeState, ApiError> {
    let value = state
        .scopes
        .get(scope)
        .cloned()
        .ok_or_else(|| ApiError::new(500, format!("状态缺少作用域：{scope}")))?;
    serde_json::from_value(value)
        .map_err(|err| ApiError::new(500, format!("无法解析作用域状态：{err}")))
}

fn render_list_scopes(state: &StateResponse) -> Result<(Vec<ScopeEntry>, String), ApiError> {
    let mut entries = Vec::new();
    let mut lines = format!(
        "CCCT {VERSION} 配置作用域（项目：{}）\n",
        state.project
    );
    if state.environment.project_conflict {
        lines.push_str(&format!("注意：{PROJECT_CONFLICT}\n"));
    }
    for scope in TARGETS {
        let st = scope_state(state, scope)?;
        let title = scope_title(scope);
        let flags = format!(
            "{}{}",
            if st.readonly { "只读" } else { "读写" },
            if st.exists {
                " · 存在"
            } else {
                " · 未创建"
            }
        );
        lines.push_str(&format!(
            "- {scope}（{title}）  {flags}  {}\n",
            st.path
        ));
        if let Some(error) = &st.error {
            lines.push_str(&format!("  错误：{error}\n"));
        }
        entries.push(ScopeEntry {
            id: scope,
            title,
            path: st.path,
            readonly: st.readonly,
            exists: st.exists,
            error: st.error,
        });
    }
    Ok((entries, lines))
}

fn render_check(
    state: &StateResponse,
    catalog: &Catalog,
) -> Result<(Vec<CheckIssue>, i32), ApiError> {
    let mut issues: Vec<CheckIssue> = Vec::new();
    if state.environment.project_conflict {
        issues.push(CheckIssue {
            scope: "project".to_string(),
            level: "error".to_string(),
            path: state.environment.project.path.clone(),
            message: PROJECT_CONFLICT.to_string(),
        });
    }
    for warning in &state.warnings {
        issues.push(CheckIssue {
            scope: "data".to_string(),
            level: "warning".to_string(),
            path: String::new(),
            message: warning.clone(),
        });
    }
    for scope in TARGETS {
        let st = scope_state(state, scope)?;
        if state.environment.project_conflict && is_project_scope(scope) {
            continue;
        }
        if let Some(error) = st.error {
            issues.push(CheckIssue {
                scope: scope.to_string(),
                level: "error".to_string(),
                path: st.path,
                message: error,
            });
            continue;
        }
        if !st.exists {
            continue;
        }
        let mut scope_issues: Vec<Issue> = validate_scope(&st.value, scope, catalog);
        if let Err(err) = store::check_value(scope, &st.value, true, catalog) {
            if err.issues.is_none() {
                scope_issues.push(Issue::error("", err.message));
            }
        }
        for issue in scope_issues {
            issues.push(CheckIssue {
                scope: scope.to_string(),
                level: issue.level,
                path: issue.path,
                message: issue.message,
            });
        }
    }
    issues.sort_by_key(|issue| issue.level != "error");
    let errors = issues.iter().filter(|issue| issue.level == "error").count();
    let code = if errors > 0 { 1 } else { 0 };
    Ok((issues, code))
}

fn render_doctor(
    state: &StateResponse,
) -> Result<(Vec<ScopeError>, usize, usize, bool), ApiError> {
    let mut scope_errors = Vec::new();
    let mut existing = 0usize;
    let mut readonly = 0usize;
    for scope in TARGETS {
        let st = scope_state(state, scope)?;
        if st.exists {
            existing += 1;
        }
        if st.readonly {
            readonly += 1;
        }
        if state.environment.project_conflict && is_project_scope(scope) {
            continue;
        }
        if let Some(error) = st.error {
            scope_errors.push(ScopeError {
                scope: scope.to_string(),
                path: st.path,
                message: error,
            });
        }
    }
    let healthy = !state.environment.project_conflict && scope_errors.is_empty();
    Ok((scope_errors, existing, readonly, healthy))
}

fn run_cli(args: &[String]) -> CliOutput {
    let parsed = match parse_args(args) {
        Ok(parsed) => parsed,
        Err(message) => return usage_error(&message),
    };
    if parsed.help {
        return CliOutput {
            code: 0,
            stdout: help_text(),
            stderr: String::new(),
        };
    }
    let command_count = [
        parsed.version,
        parsed.list_scopes,
        parsed.check,
        parsed.doctor,
    ]
    .iter()
    .filter(|selected| **selected)
    .count();
    if command_count > 1 {
        return usage_error(
            "一次只能指定一个命令选项（--version / --list-scopes / --check / --doctor）。",
        );
    }
    if parsed.version {
        if parsed.json {
            return ok_json(&json!({ "name": "CCCT", "version": VERSION }));
        }
        return CliOutput {
            code: 0,
            stdout: format!("CCCT {VERSION}\n"),
            stderr: String::new(),
        };
    }
    if !parsed.list_scopes && !parsed.check && !parsed.doctor {
        return usage_error("需要指定命令选项（--list-scopes、--check 或 --doctor）。");
    }

    let catalog = Catalog::load();
    let project = match resolve_project_dir(parsed.project.clone(), parsed.home.as_deref()) {
        Ok(project) => project,
        Err(err) => return app_error(parsed.json, &err.message),
    };
    let locations = Locations::new(&project, parsed.home.as_deref());
    let state = match load_state(&locations, &catalog) {
        Ok(state) => state,
        Err(err) => return app_error(parsed.json, &err.message),
    };

    if parsed.list_scopes {
        let (entries, lines) = match render_list_scopes(&state) {
            Ok(result) => result,
            Err(err) => return app_error(parsed.json, &err.message),
        };
        if parsed.json {
            return ok_json(&json!({
                "version": VERSION,
                "project": state.project,
                "projectConflict": state.environment.project_conflict,
                "scopes": entries,
            }));
        }
        return CliOutput {
            code: 0,
            stdout: lines,
            stderr: String::new(),
        };
    }

    if parsed.check {
        let (issues, code) = match render_check(&state, &catalog) {
            Ok(result) => result,
            Err(err) => return app_error(parsed.json, &err.message),
        };
        let errors = issues.iter().filter(|issue| issue.level == "error").count();
        let warnings = issues.iter().filter(|issue| issue.level == "warning").count();
        if parsed.json {
            let value = json!({
                "version": VERSION,
                "project": state.project,
                "ok": errors == 0,
                "errors": errors,
                "warnings": warnings,
                "issues": issues,
            });
            let mut out = ok_json(&value);
            out.code = code;
            return out;
        }
        let mut lines = format!("CCCT {VERSION} 配置检查\n项目：{}\n", state.project);
        if issues.is_empty() {
            lines.push_str("未发现校验问题。\n");
        } else {
            for issue in &issues {
                let location = if issue.path.is_empty() {
                    issue.scope.clone()
                } else {
                    format!("{}: {}", issue.scope, issue.path)
                };
                lines.push_str(&format!(
                    "[{}] {} — {}\n",
                    issue.level, location, issue.message
                ));
            }
            lines.push_str(&format!("共 {errors} 个错误，{warnings} 个警告。\n"));
        }
        return CliOutput {
            code,
            stdout: lines,
            stderr: String::new(),
        };
    }

    let (scope_errors, existing, readonly, healthy) = match render_doctor(&state) {
        Ok(result) => result,
        Err(err) => return app_error(parsed.json, &err.message),
    };
    let db_path = locations.private_dir.join("ccct.db");
    let db_exists = std::fs::symlink_metadata(&db_path)
        .map(|meta| meta.is_file() && !meta.file_type().is_symlink())
        .unwrap_or(false);
    let db_path = path_string(&db_path);
    let code = if healthy { 0 } else { 1 };
    if parsed.json {
        let value = json!({
            "version": VERSION,
            "runtime": { "os": std::env::consts::OS, "arch": std::env::consts::ARCH },
            "healthy": healthy,
            "project": state.project,
            "projectExists": state.environment.project.exists,
            "projectConflict": state.environment.project_conflict,
            "configDir": state.environment.config_dir,
            "configSource": state.environment.config_source,
            "policyDir": state.environment.policy_dir,
            "dataDir": state.environment.data_dir,
            "database": { "path": db_path, "exists": db_exists },
            "scopesTotal": TARGETS.len(),
            "scopesExisting": existing,
            "scopesReadonly": readonly,
            "scopeErrors": scope_errors,
            "warnings": state.warnings,
        });
        let mut out = ok_json(&value);
        out.code = code;
        return out;
    }
    let source_label = match state.environment.config_source.as_str() {
        "home" => "--home",
        "env" => "CLAUDE_CONFIG_DIR",
        "default" => "默认",
        other => other,
    };
    let exist = |value: bool| if value { "存在" } else { "不存在" };
    let mut lines = String::new();
    lines.push_str(&format!("CCCT {VERSION} 环境检查\n"));
    lines.push_str(&format!(
        "运行环境：{} {}\n",
        std::env::consts::OS,
        std::env::consts::ARCH
    ));
    lines.push_str(&format!(
        "项目目录：{}（{}）\n",
        state.environment.project.path,
        exist(state.environment.project.exists)
    ));
    lines.push_str(&format!(
        "项目目录冲突：{}\n",
        if state.environment.project_conflict {
            format!("是 — {PROJECT_CONFLICT}")
        } else {
            "否".to_string()
        }
    ));
    lines.push_str(&format!(
        "配置目录：{}（来源：{source_label}，{}）\n",
        state.environment.config_dir.path,
        exist(state.environment.config_dir.exists)
    ));
    lines.push_str(&format!(
        "策略目录：{}（{}）\n",
        state.environment.policy_dir.path,
        exist(state.environment.policy_dir.exists)
    ));
    lines.push_str(&format!(
        "数据目录：{}（{}）\n",
        state.environment.data_dir.path,
        exist(state.environment.data_dir.exists)
    ));
    lines.push_str(&format!("数据库：{db_path}（{}）\n", exist(db_exists)));
    lines.push_str(&format!(
        "作用域：共 {} 个，已存在 {existing} 个，只读 {readonly} 个\n",
        TARGETS.len()
    ));
    if scope_errors.is_empty() {
        lines.push_str("作用域错误：无\n");
    } else {
        lines.push_str("作用域错误：\n");
        for error in &scope_errors {
            lines.push_str(&format!(
                "  - {}（{}）：{}\n",
                error.scope, error.path, error.message
            ));
        }
    }
    if state.warnings.is_empty() {
        lines.push_str("警告：无\n");
    } else {
        lines.push_str("警告：\n");
        for warning in &state.warnings {
            lines.push_str(&format!("  - {warning}\n"));
        }
    }
    lines.push_str(&format!(
        "结论：{}\n",
        if healthy {
            "环境正常".to_string()
        } else {
            format!(
                "发现 {} 个问题（项目冲突或作用域错误）",
                scope_errors.len() + usize::from(state.environment.project_conflict)
            )
        }
    ));
    CliOutput {
        code,
        stdout: lines,
        stderr: String::new(),
    }
}

/// 解析参数并在命令行模式下执行；返回 `None` 表示按桌面应用方式启动。
pub fn dispatch(args: &[String]) -> Option<CliOutput> {
    if !is_cli_invocation(args) {
        return None;
    }
    Some(run_cli(args))
}

#[cfg(target_os = "windows")]
fn attach_parent_console() {
    #[link(name = "kernel32")]
    extern "system" {
        fn AttachConsole(dw_process_id: u32) -> i32;
    }
    unsafe {
        AttachConsole(u32::MAX);
    }
}

pub fn maybe_run() -> Option<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if !is_cli_invocation(&args) {
        return None;
    }
    #[cfg(target_os = "windows")]
    attach_parent_console();
    let out = run_cli(&args);
    print!("{}", out.stdout);
    eprint!("{}", out.stderr);
    use std::io::Write;
    let _ = std::io::stdout().flush();
    let _ = std::io::stderr().flush();
    Some(out.code)
}
