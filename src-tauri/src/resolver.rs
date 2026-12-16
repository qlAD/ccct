use crate::catalog::Catalog;
use crate::validation::schema::{deep_equal, is_plain_object};
use serde::Serialize;
use serde_json::{Map, Value};
use std::collections::HashMap;

#[derive(Debug, Clone)]
pub struct InputLayer {
    pub id: String,
    pub label: Option<String>,
    pub role: Option<String>,
    pub settings: Value,
}

impl InputLayer {
    pub fn new(id: &str, label: &str, role: Option<&str>, settings: Value) -> Self {
        Self {
            id: id.to_string(),
            label: Some(label.to_string()),
            role: role.map(|s| s.to_string()),
            settings,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectiveSource {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectiveEntry {
    pub path: String,
    pub value: Value,
    pub source: String,
    pub source_label: String,
    pub sources: Vec<EffectiveSource>,
    pub merged: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rule: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectiveLayerInfo {
    pub id: String,
    pub label: String,
    pub role: String,
    pub key_count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct EffectiveResult {
    pub tree: Value,
    pub entries: Vec<EffectiveEntry>,
    pub layers: Vec<EffectiveLayerInfo>,
}

struct Layer {
    id: String,
    label: String,
    role: String,
    settings: Value,
}

impl Layer {
    fn key_count(&self) -> usize {
        self.settings.as_object().map(|o| o.len()).unwrap_or(0)
    }
}

fn effort_rank(v: &Value) -> Option<u8> {
    match v.as_str()? {
        "low" => Some(1),
        "medium" => Some(2),
        "high" => Some(3),
        "xhigh" => Some(4),
        "max" => Some(5),
        _ => None,
    }
}

fn inbound_rank(v: &Value) -> Option<u8> {
    match v.as_str()? {
        "accept" => Some(0),
        "hold" => Some(1),
        "refuse" => Some(2),
        _ => None,
    }
}

struct Resolver {
    layers: Vec<Layer>,
    entries: HashMap<String, EffectiveEntry>,
}

type Present = Vec<(usize, Value)>;

impl Resolver {
    fn record(
        &mut self,
        path: &str,
        value: Value,
        layer_idx: usize,
        sources: Option<Vec<usize>>,
        merged: bool,
        rule: Option<&str>,
    ) {
        let layer = &self.layers[layer_idx];
        let src_idx: Vec<usize> = match sources {
            Some(s) if !s.is_empty() => s,
            _ => vec![layer_idx],
        };
        let entry = EffectiveEntry {
            path: path.to_string(),
            value,
            source: layer.id.clone(),
            source_label: layer.label.clone(),
            sources: src_idx
                .into_iter()
                .map(|i| EffectiveSource {
                    id: self.layers[i].id.clone(),
                    label: self.layers[i].label.clone(),
                })
                .collect(),
            merged,
            rule: rule.map(|r| r.to_string()),
        };
        self.entries.insert(path.to_string(), entry);
    }

    fn pick_layer(&mut self, path: &str, chosen: &(usize, Value), rule: Option<&str>, merged: bool, sources: Option<Vec<usize>>) -> Option<Value> {
        self.record(path, chosen.1.clone(), chosen.0, sources, merged, rule);
        Some(chosen.1.clone())
    }

    fn union_arrays(&mut self, path: &str, present: &Present) -> Option<Value> {
        let mut out: Vec<Value> = Vec::new();
        let mut contributors: Vec<usize> = Vec::new();
        for (layer_idx, value) in present.iter().rev() {
            let arr = match value.as_array() {
                Some(a) => a,
                None => continue,
            };
            let mut added = 0;
            for item in arr {
                if !out.iter().any(|x| deep_equal(x, item)) {
                    out.push(item.clone());
                    added += 1;
                }
            }
            if added > 0 {
                contributors.push(*layer_idx);
            }
        }
        let top = present.last().unwrap().0;
        let merged = present.len() > 1 || contributors.len() > 1;
        let sources = if contributors.is_empty() { None } else { Some(contributors) };
        self.record(path, Value::Array(out.clone()), top, sources, merged, None);
        Some(Value::Array(out))
    }

    fn strict_true(&mut self, path: &str, present: &Present) -> Option<Value> {
        let top = present.last().unwrap();
        if top.1 != Value::Bool(true) {
            let setter: Vec<&(usize, Value)> = present.iter().filter(|p| p.1 == Value::Bool(true)).collect();
            if let Some(chosen) = setter.last() {
                return self.pick_layer(path, chosen, Some("strict"), false, None);
            }
        }
        self.pick_layer(path, top, None, false, None)
    }

    fn strict_false(&mut self, path: &str, present: &Present) -> Option<Value> {
        let top = present.last().unwrap();
        if top.1 != Value::Bool(false) {
            let setter: Vec<&(usize, Value)> = present.iter().filter(|p| p.1 == Value::Bool(false)).collect();
            if let Some(chosen) = setter.last() {
                return self.pick_layer(path, chosen, Some("strict"), false, None);
            }
        }
        self.pick_layer(path, top, None, false, None)
    }

    fn override_from_roles(&mut self, path: &str, present: &Present, roles: &[&str], target: bool) -> Option<Value> {
        let top = present.last().unwrap();
        if top.1 != Value::Bool(target) {
            let setter: Vec<&(usize, Value)> = present
                .iter()
                .filter(|p| roles.contains(&self.layers[p.0].role.as_str()) && p.1 == Value::Bool(target))
                .collect();
            if let Some(chosen) = setter.last() {
                return self.pick_layer(path, chosen, Some("strict"), false, None);
            }
        }
        self.pick_layer(path, top, None, false, None)
    }

    fn resolve_special(&mut self, path: &str, present: &Present) -> Option<Option<Value>> {
        let top = present.last().unwrap();
        match path {
            "fallbackModel" => Some(self.pick_layer(path, top, Some("replace"), false, None)),
            "modelPicker" => {
                let allowed: Vec<&(usize, Value)> = present
                    .iter()
                    .filter(|p| matches!(self.layers[p.0].role.as_str(), "user" | "managed"))
                    .collect();
                if allowed.is_empty() {
                    return Some(None);
                }
                let chosen = *allowed.last().unwrap();
                Some(self.pick_layer(path, chosen, Some("replace"), false, None))
            }
            "availableModels" => {
                let managed: Vec<&(usize, Value)> = present.iter().filter(|p| self.layers[p.0].role == "managed").collect();
                if let Some(chosen) = managed.last() {
                    return Some(self.pick_layer(path, chosen, Some("managed"), false, None));
                }
                if present.iter().all(|p| p.1.is_array()) {
                    return Some(self.union_arrays(path, present));
                }
                Some(self.pick_layer(path, top, None, false, None))
            }
            "maxEffortLevel" => {
                if present.iter().any(|p| effort_rank(&p.1).is_none()) {
                    return Some(self.pick_layer(path, top, None, false, None));
                }
                let min_rank = present.iter().filter_map(|p| effort_rank(&p.1)).min().unwrap_or(0);
                let candidates: Vec<&(usize, Value)> = present.iter().filter(|p| effort_rank(&p.1) == Some(min_rank)).collect();
                let chosen: &(usize, Value) = *candidates.last().unwrap();
                let stricter = effort_rank(&chosen.1) < effort_rank(&top.1);
                Some(self.pick_layer(path, chosen, if stricter { Some("strict") } else { None }, false, None))
            }
            "remoteControlAtStartup" => {
                if top.1 != Value::Bool(false) {
                    let setter: Vec<&(usize, Value)> = present
                        .iter()
                        .filter(|p| matches!(self.layers[p.0].role.as_str(), "project" | "local") && p.1 == Value::Bool(false))
                        .collect();
                    if let Some(chosen) = setter.last() {
                        return Some(self.pick_layer(path, chosen, Some("strict"), false, None));
                    }
                }
                Some(self.pick_layer(path, top, None, false, None))
            }
            "crossSessionInbound" => {
                if present.iter().any(|p| inbound_rank(&p.1).is_none()) {
                    return Some(self.pick_layer(path, top, None, false, None));
                }
                let pl: Vec<&(usize, Value)> = present
                    .iter()
                    .filter(|p| matches!(self.layers[p.0].role.as_str(), "project" | "local"))
                    .collect();
                let non_pl: Vec<&(usize, Value)> = present
                    .iter()
                    .filter(|p| !matches!(self.layers[p.0].role.as_str(), "project" | "local"))
                    .collect();
                let high: (usize, Value) = if let Some(last) = non_pl.last() {
                    (*last).clone()
                } else {
                    top.clone()
                };
                if !pl.is_empty() {
                    let strict_rank = pl.iter().filter_map(|p| inbound_rank(&p.1)).max().unwrap_or(0);
                    if strict_rank > inbound_rank(&high.1).unwrap_or(0) {
                        let chosen: &(usize, Value) = *pl.iter().filter(|p| inbound_rank(&p.1) == Some(strict_rank)).last().unwrap();
                        return Some(self.pick_layer(path, chosen, Some("strict"), false, None));
                    }
                }
                Some(self.pick_layer(path, &high, None, false, None))
            }
            "disableClaudeAiConnectors" | "disableRemoteControl" | "isolatePeerMachines" | "disableArtifact"
            | "permissions.blockReadsOutsideWorkingDirectories" | "permissions.blockWritesOutsideWorkingDirectories" => {
                Some(self.strict_true(path, present))
            }
            "enableArtifact" => Some(self.strict_false(path, present)),
            "permissions.denyInsteadOfPrompting" | "autoMode.classifyAllShell" => {
                Some(self.override_from_roles(path, present, &["user", "managed"], true))
            }
            "useAutoModeDuringPlan" | "syncClaudeAiSkills" | "syncClaudeAiPlugins" => {
                Some(self.override_from_roles(path, present, &["managed", "user", "local"], false))
            }
            _ => None,
        }
    }

    fn resolve_at(&mut self, path: &str, present: &Present) -> Option<Value> {
        if present.is_empty() {
            return None;
        }
        if !path.is_empty() {
            if let Some(result) = self.resolve_special(path, present) {
                return result;
            }
        }

        if present.iter().all(|p| p.1.is_object()) {
            let mut keys: Vec<String> = Vec::new();
            for (_, value) in present {
                if let Some(obj) = value.as_object() {
                    for k in obj.keys() {
                        if !keys.contains(k) {
                            keys.push(k.clone());
                        }
                    }
                }
            }
            if path.is_empty() {
                let mut root = Map::new();
                for key in keys {
                    let child_present: Present = present
                        .iter()
                        .filter_map(|(idx, value)| {
                            value.as_object().and_then(|o| o.get(&key)).map(|v| (*idx, v.clone()))
                        })
                        .collect();
                    if let Some(child) = self.resolve_at(&key, &child_present) {
                        root.insert(key, child);
                    }
                }
                return Some(Value::Object(root));
            }
            let mut obj = Map::new();
            for key in &keys {
                let child_path = format!("{path}.{key}");
                let child_present: Present = present
                    .iter()
                    .filter_map(|(idx, value)| {
                        value.as_object().and_then(|o| o.get(key)).map(|v| (*idx, v.clone()))
                    })
                    .collect();
                if let Some(child) = self.resolve_at(&child_path, &child_present) {
                    obj.insert(key.clone(), child);
                }
            }
            if keys.is_empty() {
                let top = present.last().unwrap().0;
                let merged = present.len() > 1;
                self.record(path, Value::Object(Map::new()), top, None, merged, None);
            }
            return Some(Value::Object(obj));
        }

        if present.iter().all(|p| p.1.is_array()) {
            return self.union_arrays(path, present);
        }

        let top = present.last().unwrap();
        self.pick_layer(path, top, None, false, None)
    }
}

/// Resolve effective Claude Code settings from ordered layers (low precedence → high precedence).
pub fn resolve_effective(input_layers: &[InputLayer]) -> EffectiveResult {
    let layers: Vec<Layer> = input_layers
        .iter()
        .filter(|l| is_plain_object(&l.settings) && l.settings.as_object().map(|o| !o.is_empty()).unwrap_or(false))
        .map(|l| Layer {
            id: l.id.clone(),
            label: l.label.clone().unwrap_or_else(|| l.id.clone()),
            role: l.role.clone().unwrap_or_else(|| l.id.clone()),
            settings: l.settings.clone(),
        })
        .collect();

    let mut resolver = Resolver { layers, entries: HashMap::new() };
    let mut tree = Value::Object(Map::new());
    if !resolver.layers.is_empty() {
        let present: Present = resolver
            .layers
            .iter()
            .enumerate()
            .map(|(i, l)| (i, l.settings.clone()))
            .collect();
        if let Some(resolved) = resolver.resolve_at("", &present) {
            tree = resolved;
        }
    }

    let mut entries: Vec<EffectiveEntry> = resolver.entries.into_values().collect();
    entries.sort_by(|a, b| a.path.cmp(&b.path));
    let layers_info: Vec<EffectiveLayerInfo> = resolver
        .layers
        .iter()
        .map(|l| EffectiveLayerInfo {
            id: l.id.clone(),
            label: l.label.clone(),
            role: l.role.clone(),
            key_count: l.key_count(),
        })
        .collect();

    EffectiveResult { tree, entries, layers: layers_info }
}

/// Extract global-config keys (from ~/.claude.json) as effective entries.
pub fn resolve_global_entries(settings: &Value, catalog: &Catalog) -> Vec<EffectiveEntry> {
    let obj = match settings.as_object() {
        Some(o) => o,
        None => return Vec::new(),
    };
    let mut out = Vec::new();
    for (key, value) in obj {
        if catalog.is_global_key(key) {
            out.push(EffectiveEntry {
                path: key.clone(),
                value: value.clone(),
                source: "global".to_string(),
                source_label: "~/.claude.json".to_string(),
                sources: vec![EffectiveSource { id: "global".to_string(), label: "~/.claude.json".to_string() }],
                merged: false,
                rule: None,
            });
        }
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    out
}
