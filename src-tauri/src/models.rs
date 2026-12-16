use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub severity: String,
    pub code: String,
    pub path: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub doc_url: Option<String>,
}

impl Issue {
    pub fn new(severity: &str, code: &str, path: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            severity: severity.to_string(),
            code: code.to_string(),
            path: path.into(),
            message: message.into(),
            key: None,
            hint: None,
            doc_url: None,
        }
    }

    pub fn key(mut self, key: impl Into<String>) -> Self {
        self.key = Some(key.into());
        self
    }

    pub fn hint(mut self, hint: impl Into<String>) -> Self {
        let h = hint.into();
        if !h.is_empty() {
            self.hint = Some(h);
        }
        self
    }

    pub fn hint_opt(mut self, hint: Option<String>) -> Self {
        if let Some(h) = hint {
            if !h.is_empty() {
                self.hint = Some(h);
            }
        }
        self
    }

    pub fn doc_url(mut self, url: impl Into<String>) -> Self {
        let u = url.into();
        if !u.is_empty() {
            self.doc_url = Some(u);
        }
        self
    }

    pub fn doc_url_opt(mut self, url: Option<String>) -> Self {
        if let Some(u) = url {
            if !u.is_empty() {
                self.doc_url = Some(u);
            }
        }
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ValidationStats {
    pub errors: usize,
    pub warnings: usize,
    pub infos: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub keys: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidationResult {
    pub ok: bool,
    pub issues: Vec<Issue>,
    pub errors: Vec<Issue>,
    pub warnings: Vec<Issue>,
    pub infos: Vec<Issue>,
    pub by_path: BTreeMap<String, Vec<Issue>>,
    pub stats: ValidationStats,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppliedInfo {
    pub at: String,
    pub backup_id: String,
    pub history_id: String,
    pub hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub description: String,
    pub tags: Vec<String>,
    pub settings: Value,
    pub created_at: String,
    pub updated_at: String,
    pub applied: BTreeMap<String, AppliedInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub template_id: Option<String>,
    #[serde(default)]
    pub dirty: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateProfileInput {
    pub name: Option<Value>,
    pub description: Option<Value>,
    pub tags: Option<Value>,
    pub settings: Option<Value>,
    pub template_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProfileInput {
    pub name: Option<Value>,
    pub description: Option<Value>,
    pub tags: Option<Value>,
    pub settings: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedFileInfo {
    pub path: String,
    pub parse_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScopeInfo {
    pub scope: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    pub file_path: Option<String>,
    pub exists: bool,
    #[serde(default)]
    pub is_symlink: bool,
    pub parse_error: Option<String>,
    pub settings: Option<Value>,
    pub validation: Option<ValidationResult>,
    pub writable: bool,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub mtime_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files: Option<Vec<ManagedFileInfo>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SummaryValidation {
    pub ok: bool,
    pub errors: usize,
    pub warnings: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpSummary {
    pub scope: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exists: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parse_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub validation: Option<SummaryValidation>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeybindingsSummary {
    pub file_path: Option<String>,
    pub exists: bool,
    pub parse_error: Option<String>,
    pub block_count: usize,
    pub validation: SummaryValidation,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    pub home: String,
    pub project: String,
    pub config_dir: String,
    pub data_dir: String,
    pub managed_dir: Option<String>,
    pub global_config_file: String,
    pub paths: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapResponse {
    pub version: u32,
    pub workspace: WorkspaceInfo,
    pub scopes: BTreeMap<String, ScopeInfo>,
    pub profiles: Vec<Profile>,
    pub active_profile_id: Option<String>,
    pub history: Vec<Value>,
    pub mcp: BTreeMap<String, McpSummary>,
    pub keybindings: KeybindingsSummary,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportFile {
    pub filename: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportContent {
    pub filename: String,
    pub data: Value,
}
