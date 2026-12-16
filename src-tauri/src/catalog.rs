use serde::Deserialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

const ENTRIES_JSON: &str = include_str!("../../data/entries.json");
const ENV_VARS_JSON: &str = include_str!("../../data/envVars.json");
const SCHEMA_JSON: &str = include_str!("../../data/schema.json");
const REFERENCE_JSON: &str = include_str!("../../src/reference.json");

#[derive(Debug, Clone, Deserialize)]
pub struct EntryMeta {
    pub key: String,
    pub category: String,
    pub scopes: Vec<String>,
    #[serde(default)]
    pub deprecated: bool,
}

#[derive(Debug, Clone)]
pub struct Catalog {
    pub schema: Value,
    pub entries: Vec<EntryMeta>,
    pub entry_index: HashMap<String, usize>,
    pub global_keys: Vec<String>,
    pub env_deprecated: HashSet<String>,
    pub contexts: Vec<String>,
    pub actions: HashSet<String>,
    empty: Value,
}

impl Catalog {
    pub fn load() -> Self {
        let schema: Value = serde_json::from_str(SCHEMA_JSON).expect("data/schema.json must be valid JSON");
        let entries: Vec<EntryMeta> =
            serde_json::from_str(ENTRIES_JSON).expect("data/entries.json must be valid JSON");
        let env_vars: Value =
            serde_json::from_str(ENV_VARS_JSON).expect("data/envVars.json must be valid JSON");
        let reference: Value =
            serde_json::from_str(REFERENCE_JSON).expect("src/reference.json must be valid JSON");

        let mut entry_index = HashMap::new();
        for (i, e) in entries.iter().enumerate() {
            entry_index.insert(e.key.clone(), i);
        }
        let global_keys: Vec<String> = entries
            .iter()
            .filter(|e| e.category == "global")
            .map(|e| e.key.clone())
            .collect();
        let env_deprecated: HashSet<String> = env_vars
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter(|v| v.get("deprecated").and_then(|d| d.as_bool()).unwrap_or(false))
                    .filter_map(|v| v.get("key").and_then(|k| k.as_str()).map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        let contexts: Vec<String> = reference
            .get("contexts")
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
            .unwrap_or_default();
        let actions: HashSet<String> = reference
            .get("actions")
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
            .unwrap_or_default();

        Self {
            schema,
            entries,
            entry_index,
            global_keys,
            env_deprecated,
            contexts,
            actions,
            empty: Value::Object(serde_json::Map::new()),
        }
    }

    pub fn resolve_schema<'a>(&'a self, node: &'a Value) -> &'a Value {
        if let Some(r) = node.get("$ref").and_then(|v| v.as_str()) {
            let key = r.rsplit('/').next().unwrap_or("");
            return self
                .schema
                .get("$defs")
                .and_then(|defs| defs.get(key))
                .unwrap_or(&self.empty);
        }
        node
    }

    pub fn global_key_set(&self) -> HashSet<&str> {
        self.global_keys.iter().map(|s| s.as_str()).collect()
    }

    pub fn is_deprecated_env(&self, key: &str) -> bool {
        self.env_deprecated.contains(key)
    }
}
