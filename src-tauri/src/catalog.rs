use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

const SETTINGS_JSON: &str = include_str!("../../catalog/settings.json");
const ENV_VARS_JSON: &str = include_str!("../../catalog/env-vars.json");
const HOOKS_JSON: &str = include_str!("../../catalog/hooks.json");
const TOOLS_JSON: &str = include_str!("../../catalog/tools.json");
const KEYBINDINGS_JSON: &str = include_str!("../../catalog/keybindings.json");
const MCP_FIELDS_JSON: &str = include_str!("../../catalog/mcp-fields.json");
const META_JSON: &str = include_str!("../../catalog/meta.json");
const TEMPLATES_JSON: &str = include_str!("../../catalog/templates.json");
const SCHEMA_JSON: &str = include_str!("../../catalog/schemas/claude-code-settings.schema.json");

#[derive(Clone)]
pub struct Catalog {
    pub settings: Value,
    pub env_vars: Value,
    pub hooks: Value,
    pub tools: Value,
    pub keybindings: Value,
    pub mcp_fields: Value,
    pub meta: Value,
    pub template_list: Vec<Value>,
    pub settings_schema: Value,
    pub order: Vec<String>,
    pub keys: Map<String, Value>,
    pub composite: Map<String, Value>,
    pub env_index: HashMap<String, Value>,
    pub hook_index: HashMap<String, Value>,
    pub tool_names: HashSet<String>,
    pub action_ids: HashSet<String>,
    pub context_names: HashSet<String>,
}

impl Catalog {
    pub fn load() -> Self {
        let settings: Value = serde_json::from_str(SETTINGS_JSON).expect("catalog/settings.json must be valid JSON");
        let env_vars: Value = serde_json::from_str(ENV_VARS_JSON).expect("catalog/env-vars.json must be valid JSON");
        let hooks: Value = serde_json::from_str(HOOKS_JSON).expect("catalog/hooks.json must be valid JSON");
        let tools: Value = serde_json::from_str(TOOLS_JSON).expect("catalog/tools.json must be valid JSON");
        let keybindings: Value = serde_json::from_str(KEYBINDINGS_JSON).expect("catalog/keybindings.json must be valid JSON");
        let mcp_fields: Value = serde_json::from_str(MCP_FIELDS_JSON).expect("catalog/mcp-fields.json must be valid JSON");
        let meta: Value = serde_json::from_str(META_JSON).expect("catalog/meta.json must be valid JSON");
        let templates_raw: Value = serde_json::from_str(TEMPLATES_JSON).expect("catalog/templates.json must be valid JSON");
        let settings_schema: Value =
            serde_json::from_str(SCHEMA_JSON).expect("catalog settings schema must be valid JSON");

        let order: Vec<String> = settings
            .get("order")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect())
            .unwrap_or_default();
        let keys = settings
            .get("keys")
            .and_then(|v| v.as_object())
            .cloned()
            .unwrap_or_default();
        let composite = settings
            .get("composite")
            .and_then(|v| v.as_object())
            .cloned()
            .unwrap_or_default();
        let template_list = templates_raw
            .get("templates")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        let mut env_index = HashMap::new();
        if let Some(arr) = env_vars.get("variables").and_then(|v| v.as_array()) {
            for v in arr {
                if let Some(name) = v.get("name").and_then(|n| n.as_str()) {
                    env_index.insert(name.to_string(), v.clone());
                }
            }
        }

        let mut hook_index = HashMap::new();
        if let Some(arr) = hooks.get("events").and_then(|v| v.as_array()) {
            for v in arr {
                if let Some(name) = v.get("name").and_then(|n| n.as_str()) {
                    hook_index.insert(name.to_string(), v.clone());
                }
            }
        }

        let mut tool_names = HashSet::new();
        if let Some(arr) = tools.get("tools").and_then(|v| v.as_array()) {
            for v in arr {
                if let Some(name) = v.get("name").and_then(|n| n.as_str()) {
                    tool_names.insert(name.to_string());
                }
            }
        }

        let mut action_ids = HashSet::new();
        if let Some(arr) = keybindings.get("actions").and_then(|v| v.as_array()) {
            for v in arr {
                if let Some(id) = v.get("id").and_then(|n| n.as_str()) {
                    action_ids.insert(id.to_string());
                }
            }
        }

        let mut context_names = HashSet::new();
        if let Some(arr) = keybindings.get("contexts").and_then(|v| v.as_array()) {
            for v in arr {
                if let Some(name) = v.get("name").and_then(|n| n.as_str()) {
                    context_names.insert(name.to_string());
                }
            }
        }

        Self {
            settings,
            env_vars,
            hooks,
            tools,
            keybindings,
            mcp_fields,
            meta,
            template_list,
            settings_schema,
            order,
            keys,
            composite,
            env_index,
            hook_index,
            tool_names,
            action_ids,
            context_names,
        }
    }

    pub fn setting(&self, key: &str) -> Option<&Value> {
        self.keys.get(key)
    }

    pub fn entry_scopes(&self, entry: &Value) -> Vec<String> {
        entry
            .get("scopes")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(|s| s.as_str().map(|x| x.to_string())).collect())
            .unwrap_or_default()
    }

    pub fn is_global_key(&self, key: &str) -> bool {
        match self.setting(key) {
            Some(entry) => {
                let scopes = self.entry_scopes(entry);
                scopes.len() == 1 && scopes[0] == "global"
            }
            None => false,
        }
    }

    pub fn env_meta(&self, name: &str) -> Option<&Value> {
        self.env_index.get(name)
    }

    pub fn hook_meta(&self, name: &str) -> Option<&Value> {
        self.hook_index.get(name)
    }

    pub fn composite_fields(&self, name: &str) -> Option<&Vec<Value>> {
        self.composite.get(name).and_then(|v| v.as_array())
    }

    pub fn template(&self, id: &str) -> Option<&Value> {
        self.template_list.iter().find(|t| t.get("id").and_then(|v| v.as_str()) == Some(id))
    }

    pub fn catalog_response(&self) -> Value {
        json!({
            "settings": self.settings,
            "envVars": self.env_vars,
            "hooks": self.hooks,
            "tools": self.tools,
            "keybindings": self.keybindings,
            "mcpFields": self.mcp_fields,
            "templates": self.template_list,
            "meta": self.meta,
            "app": { "name": "claude-code-configure-tool", "version": crate::VERSION },
        })
    }
}
