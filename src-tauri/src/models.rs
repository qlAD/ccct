use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Issue {
    pub level: String,
    pub path: String,
    pub message: String,
}

impl Issue {
    pub fn new(level: &str, path: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            level: level.to_string(),
            path: path.into(),
            message: message.into(),
        }
    }
    pub fn error(path: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new("error", path, message)
    }
    pub fn warning(path: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new("warning", path, message)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub scope: String,
    pub name: String,
    pub value: Value,
    pub updated_at: String,
    #[serde(skip_serializing)]
    pub created_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupMeta {
    pub id: String,
    pub scope: String,
    pub created_at: String,
    pub existed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScopeState {
    pub path: String,
    pub readonly: bool,
    pub exists: bool,
    pub revision: String,
    pub value: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub raw: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sources: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathInfo {
    pub path: String,
    pub exists: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentInfo {
    pub config_dir: PathInfo,
    pub config_source: String,
    pub project: PathInfo,
    pub project_conflict: bool,
    pub policy_dir: PathInfo,
    pub data_dir: PathInfo,
}

#[derive(Debug, Clone)]
pub struct StateResponse {
    pub project: String,
    pub scopes: Map<String, Value>,
    pub profiles: Vec<Profile>,
    pub backups: Vec<BackupMeta>,
    pub warnings: Vec<String>,
    pub environment: EnvironmentInfo,
}

impl Serialize for StateResponse {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        use serde::ser::SerializeStruct;
        let mut st = serializer.serialize_struct("StateResponse", 6)?;
        st.serialize_field("project", &self.project)?;
        st.serialize_field("scopes", &self.scopes)?;
        st.serialize_field("profiles", &self.profiles)?;
        st.serialize_field("backups", &self.backups)?;
        st.serialize_field("warnings", &self.warnings)?;
        st.serialize_field("environment", &self.environment)?;
        st.end()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CloseBehavior {
    MinimizeToTray,
    Quit,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DeviceSettings {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub last_project: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub close_behavior: Option<CloseBehavior>,
}
