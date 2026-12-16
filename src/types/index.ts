export type Severity = 'error' | 'warning' | 'info';

export interface Issue {
  severity: Severity;
  code: string;
  path: string;
  message: string;
  key?: string;
  hint?: string;
  docUrl?: string;
}

export interface ValidationStats {
  errors: number;
  warnings: number;
  infos: number;
  keys?: number;
}

export interface ValidationResult {
  ok: boolean;
  issues: Issue[];
  errors: Issue[];
  warnings: Issue[];
  infos: Issue[];
  byPath: Record<string, Issue[]>;
  stats: ValidationStats;
}

export interface AppliedInfo {
  at: string;
  backupId: string;
  historyId: string;
  hash: string;
}

export interface Profile {
  id: string;
  name: string;
  description: string;
  tags: string[];
  settings: JsonObject;
  createdAt: string;
  updatedAt: string;
  applied: Record<string, AppliedInfo>;
  templateId?: string;
  dirty: boolean;
}

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export interface SettingEntry {
  key: string;
  root?: string;
  parent?: string | null;
  depth: number;
  topic: string;
  topicName?: string;
  topicLabel: string;
  summary: string;
  detail?: string;
  scopes: string[];
  scopeLabel?: string;
  typeText?: string;
  kind?: string;
  control: string;
  allowedTypes?: string[];
  allowFalse?: boolean;
  allowCustom?: boolean;
  enum?: string[];
  suggestions?: string[];
  itemEnum?: string[];
  itemSuggestions?: string[];
  valueControl?: string;
  valueEnum?: string[];
  fields?: string;
  integer?: boolean;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  defaultText?: string;
  defaultValue?: JsonValue;
  hasDefaultValue?: boolean;
  placeholder?: string;
  example?: Record<string, JsonValue>;
  docUrl?: string;
  deprecated?: boolean;
  virtual?: boolean;
  editorLink?: string;
  editorLinkLabel?: string;
}

export interface CompositeField {
  name: string;
  label?: string;
  control: string;
  enum?: string[];
  required?: boolean;
  default?: JsonValue;
  help?: string;
  placeholder?: string;
  integer?: boolean;
  minimum?: number;
  maximum?: number;
}

export interface Topic {
  id: string;
  name: string;
  label: string;
  blurb?: string;
  description?: string;
  count: number;
}

export interface SettingsCatalog {
  meta: Record<string, JsonValue>;
  topics: Topic[];
  order: string[];
  keys: Record<string, SettingEntry>;
  composite: Record<string, CompositeField[]>;
}

export interface EnvVarMeta {
  name: string;
  group: string;
  description: string;
  control?: string;
  kind?: string;
  sensitive?: boolean;
  integer?: boolean;
  presenceOnly?: boolean;
  projectLocalIgnored?: boolean;
  anyFileIgnored?: boolean;
  suggestions?: string[];
  supplement?: string;
  docUrl?: string;
}

export interface EnvCatalog {
  groups: { id: string; label: string; blurb?: string; count: number }[];
  variables: EnvVarMeta[];
}

export interface HookEventMeta {
  name: string;
  group: string;
  summary: string;
  description?: string;
  matcherSupported: boolean;
  matcherFilters?: string;
  matcherExamples?: string;
  matcherValues?: string[];
  handlerTypes: string[];
  docUrl?: string;
}

export interface HooksCatalog {
  groups?: { id: string; label?: string }[];
  handlerTypes?: string[];
  events: HookEventMeta[];
}

export interface ToolMeta {
  name: string;
  description?: string;
  permissionRequired?: string;
}

export interface ToolsCatalog {
  tools: ToolMeta[];
  ruleFormats?: { tools: string[]; syntax: string; hint: string }[];
}

export interface KeybindingCatalog {
  schemaUrl?: string;
  contexts: { name: string; description?: string }[];
  actions: { id: string; category?: string; default?: string; description?: string }[];
  modifiers: string[];
  specialKeys: string[];
}

export interface McpFieldsCatalog {
  docsUrl: string;
  namePattern: string;
  scopes: { id: string; label: string; fileLabel: string; description: string; precedence: number }[];
  transports: { id: string; label: string; description: string; fields: McpFieldDef[]; common?: string[] }[];
  commonFields: McpFieldDef[];
  oauthFields: McpFieldDef[];
}

export interface McpFieldDef {
  name: string;
  label?: string;
  control?: string;
  required?: boolean;
  placeholder?: string;
  help?: string;
}

export interface TemplateMeta {
  id: string;
  name: string;
  description: string;
  tags: string[];
  settings: JsonObject;
}

export interface CatalogData {
  settings: SettingsCatalog;
  envVars: EnvCatalog;
  hooks: HooksCatalog;
  tools: ToolsCatalog;
  keybindings: KeybindingCatalog;
  mcpFields: McpFieldsCatalog;
  templates: TemplateMeta[];
  meta: { fetched?: string; generatedAt?: string; docsSha256?: string; counts?: Record<string, number> };
  app: { name: string; version: string };
}

export interface WorkspaceInfo {
  home: string;
  project: string;
  configDir: string;
  dataDir: string;
  managedDir: string | null;
  globalConfigFile: string;
  paths: {
    user: string;
    project: string;
    local: string;
    globalConfig: string;
    mcpProject: string;
    keybindings: string;
  };
}

export interface ScopeInfo {
  scope: string;
  label: string;
  kind?: string;
  filePath: string | null;
  exists: boolean;
  isSymlink?: boolean;
  parseError: string | null;
  settings: JsonObject | null;
  validation: ValidationResult | null;
  writable: boolean;
  size?: number;
  mtimeMs?: number | null;
  files?: { path: string; parseError?: string | null }[];
}

export interface SummaryValidation {
  ok: boolean;
  errors: number;
  warnings: number;
}

export interface McpSummary {
  scope: string;
  filePath?: string;
  exists?: boolean;
  parseError?: string | null;
  count?: number;
  validation?: SummaryValidation;
  error?: string;
}

export interface KeybindingsSummary {
  filePath: string | null;
  exists: boolean;
  parseError: string | null;
  blockCount: number;
  validation: SummaryValidation;
}

export interface HistoryEntry {
  id: string;
  at: string;
  action: 'apply' | 'rollback' | 'mcp' | 'keybindings' | string;
  scope?: string | null;
  profileId?: string | null;
  profileName?: string | null;
  target?: string | string[];
  backupId?: string;
  rollbackOf?: string;
  note?: string;
  summary?: Record<string, number | string | undefined>;
}

export interface BootstrapResponse {
  version: number;
  workspace: WorkspaceInfo;
  scopes: Record<string, ScopeInfo>;
  profiles: Profile[];
  activeProfileId: string | null;
  history: HistoryEntry[];
  mcp: Record<string, McpSummary>;
  keybindings: KeybindingsSummary;
}

export interface DiffLine {
  type: 'context' | 'add' | 'del' | 'hunk';
  text: string;
  oldNo?: number;
  newNo?: number;
}

export interface ObjectChange {
  type: 'added' | 'removed' | 'changed';
  path: string;
  before?: JsonValue;
  after?: JsonValue;
}

export interface DiffResult {
  changes: ObjectChange[];
  lines: DiffLine[];
  additions: number;
  deletions: number;
  hunks: number;
  changed: boolean;
}

export interface PreviewResponse {
  scope: string;
  scopeLabel: string;
  profileId: string | null;
  profileName: string | null;
  target: string;
  exists: boolean;
  isSymlink: boolean;
  parseError: string | null;
  currentRaw: string;
  nextData: JsonObject;
  nextRaw: string;
  diff: DiffResult;
  validation: ValidationResult;
  canApply: boolean;
  ignoredKeys: string[];
  keyCount: number;
  payloadKeyCount: number;
  willBackup: boolean;
}

export interface ApplyResponse {
  ok: boolean;
  scope: string;
  target: string;
  backupId: string;
  historyId: string;
  at: string;
  validation: ValidationResult;
  diff: DiffResult;
  ignoredKeys: string[];
  nextRaw: string;
}

export interface RollbackResponse {
  ok: boolean;
  rollbackOf: string;
  backupId: string;
  historyId: string;
  restored: { target: string; action: 'restored' | 'removed' | 'absent' }[];
}

export type Scope = 'user' | 'project' | 'local' | 'global';
export type McpScope = 'project' | 'user' | 'local';

export interface EffectiveEntry {
  path: string;
  value: JsonValue;
  source: string;
  sourceLabel: string;
  sources: { id: string; label: string }[];
  merged: boolean;
  rule?: string;
}

export interface EffectiveLayerInfo {
  id: string;
  label: string;
  role: string;
  filePath: string | null;
  exists: boolean;
  keyCount: number;
}

export interface EffectiveResponse {
  effective: {
    tree: JsonObject;
    entries: EffectiveEntry[];
    layers: { id: string; label: string; role: string; keyCount: number }[];
  };
  draftUsed: boolean;
  layers: EffectiveLayerInfo[];
  global: {
    entries: EffectiveEntry[];
    filePath: string;
    exists: boolean;
    parseError: string | null;
  };
}

export interface McpReadResponse {
  scope: McpScope;
  filePath: string;
  exists: boolean;
  raw: string | null;
  parseError: string | null;
  config: { mcpServers: Record<string, JsonObject> };
  validation: ValidationResult;
  writable: boolean;
  targetCorrupt: boolean;
  note?: string;
}

export interface KeybindingsReadResponse {
  filePath: string;
  exists: boolean;
  raw: string | null;
  parseError: string | null;
  config: { bindings?: { context?: string; bindings?: Record<string, string | null> }[]; [key: string]: JsonValue | unknown };
  validation: ValidationResult;
  writable: boolean;
}

export interface ImportFile {
  filename: string;
  text: string;
}

export interface ExportContent {
  filename: string;
  data: JsonValue;
}

export interface DesktopInfo {
  version: string;
  platform: string;
  paths: {
    home: string;
    project: string;
    configDir: string;
    dataDir: string;
    managedDir: string | null;
    globalConfigFile: string;
  };
  files: WorkspaceInfo['paths'];
  dbFile: string;
  deviceSettingsFile: string;
}

export interface ImportResult {
  kind: 'settings' | 'global' | 'profile' | 'bundle' | 'mcp' | 'keybindings';
  mode?: string;
  profile?: Profile;
  profiles?: (Profile & { validation?: ValidationResult })[];
  result?: Record<string, unknown>;
  validation?: ValidationResult;
}
