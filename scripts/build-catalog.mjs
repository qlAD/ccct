#!/usr/bin/env node
/**
 * Build CCCT catalogs from the official Claude Code documentation dump.
 *
 * Usage:
 *   node scripts/build-catalog.mjs /path/to/llms-full.txt
 *   CCCT_DOCS_FILE=/path/to/llms-full.txt node scripts/build-catalog.mjs
 *
 * Source of truth: https://code.claude.com/docs/llms-full.txt (fetched 2026-12-16)
 * plus the published JSON Schemas from schemastore.org.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CATALOG_DIR = path.join(ROOT, 'catalog');
const SCHEMA_DIR = path.join(CATALOG_DIR, 'schemas');

const docsFile = process.argv[2] || process.env.CCCT_DOCS_FILE;
if (!docsFile || !fs.existsSync(docsFile)) {
  console.error('Usage: node scripts/build-catalog.mjs <path-to-llms-full.txt>');
  process.exit(1);
}

const rawDocs = fs.readFileSync(docsFile, 'utf8');
const lines = rawDocs.split('\n');
const docsHash = crypto.createHash('sha256').update(rawDocs).digest('hex');

const settingsSchema = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, 'claude-code-settings.schema.json'), 'utf8'));
const keybindingsSchema = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, 'claude-code-keybindings.schema.json'), 'utf8'));

const DOCS_BASE = 'https://code.claude.com/docs/en/';
const DOCS_REF_BASE = `${DOCS_BASE}settings-reference`;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function cleanMd(input = '') {
  return String(input)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\\</g, '<')
    .replace(/\\>/g, '>')
    .replace(/\\\|/g, '|')
    .replace(/\\_/g, '_')
    .replace(/\\\*/g, '*')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$)/g, '$1$2')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}

function slugify(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function findSourceLine(urlSuffix) {
  const idx = lines.findIndex((l) => l === `Source: ${DOCS_BASE}${urlSuffix}`);
  if (idx === -1) throw new Error(`Page not found in docs dump: ${urlSuffix}`);
  return idx;
}

function pageBounds(urlSuffix) {
  const start = findSourceLine(urlSuffix);
  // find next "# Title" followed by "Source: " header row after start
  let end = lines.length;
  for (let i = start + 1; i < lines.length - 1; i++) {
    if (lines[i].startsWith('# ') && lines[i + 1].startsWith('Source: ')) {
      end = i;
      break;
    }
  }
  return { start, end, region: lines.slice(start, end) };
}

function unique(arr) {
  return [...new Set(arr)];
}

function unquote(s) {
  return String(s).replace(/^`|`$/g, '').trim();
}

/* ------------------------------------------------------------------ */
/* Schema helpers                                                      */
/* ------------------------------------------------------------------ */

function schemaTypes(node) {
  if (!node || typeof node !== 'object') return [];
  let out = [];
  if (typeof node.type === 'string') out.push(node.type);
  else if (Array.isArray(node.type)) out.push(...node.type);
  for (const key of ['anyOf', 'oneOf']) {
    if (Array.isArray(node[key])) {
      for (const sub of node[key]) out.push(...schemaTypes(sub));
    }
  }
  if (node.const !== undefined) {
    const v = node.const;
    if (v === null) out.push('null');
    else if (Array.isArray(v)) out.push('array');
    else if (typeof v === 'number') out.push(Number.isInteger(v) ? 'integer' : 'number');
    else if (typeof v === 'boolean') out.push('boolean');
    else if (typeof v === 'string') out.push('string');
    else if (typeof v === 'object') out.push('object');
  }
  if (out.length === 0 && node.properties) out.push('object');
  return unique(out);
}

function schemaEnum(node) {
  if (!node) return [];
  let out = [];
  if (Array.isArray(node.enum)) out.push(...node.enum);
  if (node.const !== undefined) out.push(node.const);
  for (const key of ['anyOf', 'oneOf']) {
    if (Array.isArray(node[key])) {
      for (const sub of node[key]) out.push(...schemaEnum(sub));
    }
  }
  return unique(out.filter((v) => v !== null));
}

function resolveSchemaPath(schema, keyPath) {
  let node = { type: 'object', properties: schema.properties };
  for (const segment of keyPath.split('.')) {
    if (!node) return null;
    if (node.properties && Object.prototype.hasOwnProperty.call(node.properties, segment)) {
      node = node.properties[segment];
    } else if (node.additionalProperties && typeof node.additionalProperties === 'object') {
      node = node.additionalProperties;
    } else {
      return null;
    }
  }
  return node;
}

function schemaBounds(node) {
  // Find numeric bounds across anyOf branches as well. Only defined values are returned
  // so they never overwrite bounds parsed from the documentation.
  const out = {};
  const visit = (n) => {
    if (!n || typeof n !== 'object') return;
    if (typeof n.minimum === 'number' && out.minimum === undefined) out.minimum = n.minimum;
    if (typeof n.maximum === 'number' && out.maximum === undefined) out.maximum = n.maximum;
    if (typeof n.exclusiveMinimum === 'number' && out.exclusiveMinimum === undefined) out.exclusiveMinimum = n.exclusiveMinimum;
    if (typeof n.exclusiveMaximum === 'number' && out.exclusiveMaximum === undefined) out.exclusiveMaximum = n.exclusiveMaximum;
    for (const key of ['anyOf', 'oneOf']) {
      if (Array.isArray(n[key])) for (const sub of n[key]) visit(sub);
    }
  };
  visit(node);
  return out;
}

/* ------------------------------------------------------------------ */
/* Settings reference                                                  */
/* ------------------------------------------------------------------ */

const TOPIC_META = {
  'Model and responses': { id: 'model', label: '模型与响应', blurb: '选择模型、推理强度、上下文窗口与响应方式。' },
  'Permission settings': { id: 'permissions', label: '权限', blurb: '决定 Claude 可以不经询问执行哪些操作，以及默认的审批模式。' },
  'Sandbox settings': { id: 'sandbox', label: '沙箱', blurb: '隔离 Bash 命令的文件系统与网络访问，保护凭据。' },
  'Memory and context': { id: 'memory', label: '记忆与上下文', blurb: '管理 CLAUDE.md、自动记忆、压缩与上下文输出上限。' },
  'Interface and terminal': { id: 'interface', label: '界面与终端', blurb: '主题、编辑器模式、状态栏、提示与终端呈现。' },
  'Git and attribution': { id: 'git', label: 'Git 与署名', blurb: '提交与 PR 署名、Git 指令与链接模板。' },
  'Hooks and automation': { id: 'hooks', label: 'Hooks 与自动化', blurb: '在生命周期事件上运行命令、HTTP 端点或代理。' },
  'Plugins and skills': { id: 'plugins', label: '插件与技能', blurb: '插件市场、启用状态、技能可见性与组织管控。' },
  'MCP': { id: 'mcp', label: 'MCP', blurb: 'Model Context Protocol 服务器的审批、白名单与托管配置。' },
  'Agents, sessions, and worktrees': { id: 'agents', label: '智能体、会话与 Worktree', blurb: '子代理、跨会话消息、团队与隔离工作树。' },
  'Remote, desktop, and notifications': { id: 'remote', label: '远程、桌面与通知', blurb: 'Remote Control、桌面端、SSH 与通知渠道。' },
  'Authentication and providers': { id: 'auth', label: '认证与提供商', blurb: '登录方式、API 提供商、凭据助手与组织限制。' },
  'Updates and versioning': { id: 'updates', label: '更新与版本', blurb: '发布通道与版本下限 / 上限。' },
  'Tools': { id: 'tools', label: '工具', blurb: '桌面浏览器与模拟器等内置工具的管控。' },
  'Privacy and telemetry': { id: 'privacy', label: '隐私与遥测', blurb: '数据保留、反馈草稿与调查频率。' },
  'Enterprise and managed settings': { id: 'enterprise', label: '企业与托管设置', blurb: '策略计算、托管来源合并与 Windows / WSL 策略继承。' },
  'Global config settings': { id: 'global', label: '全局配置 (~/.claude.json)', blurb: '仅存于 ~/.claude.json 的界面与 IDE 偏好，不写入 settings.json。' },
};

const SCOPE_MAP = {
  'Any file': { scopes: ['user', 'project', 'local', 'managed'], label: '任意文件' },
  'Managed': { scopes: ['managed'], label: '仅托管' },
  'User or managed': { scopes: ['user', 'managed'], label: '用户或托管' },
  'User, local, or managed': { scopes: ['user', 'local', 'managed'], label: '用户、本地或托管' },
  'User': { scopes: ['user'], label: '仅用户' },
  'Global config': { scopes: ['global'], label: '全局配置' },
};

function parseSettingsReference() {
  const { region } = pageBounds('settings-reference');
  const topicDescriptions = {};
  const indexRows = [];
  const entries = [];
  let currentTopic = null;
  let currentEntry = null;

  for (let i = 0; i < region.length; i++) {
    const line = region[i];
    let m = line.match(/^## (.+)$/);
    if (m) {
      if (currentEntry) { entries.push(currentEntry); currentEntry = null; }
      currentTopic = m[1].trim();
      // topic description: first prose paragraph before next heading / table / bullet
      if (TOPIC_META[currentTopic] && !topicDescriptions[currentTopic]) {
        const paras = [];
        for (let j = i + 1; j < region.length; j++) {
          const l = region[j];
          if (l.startsWith('## ') || l.startsWith('### ')) break;
          if (!l.trim()) { if (paras.length) break; else continue; }
          if (l.startsWith('|') || l.startsWith('* ') || l.startsWith('```') || l.startsWith('>')) break;
          paras.push(cleanMd(l));
        }
        topicDescriptions[currentTopic] = paras.join(' ').slice(0, 320);
      }
      continue;
    }
    m = line.match(/^### `([^`]+)`$/);
    if (m) {
      if (currentEntry) entries.push(currentEntry);
      currentEntry = { key: m[1], topic: currentTopic, body: [] };
      continue;
    }
    if (currentEntry) currentEntry.body.push(line);

    const row = line.match(/^\|\s*\[`([^`]+)`\]\(#([^)]+)\)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*$/);
    if (row && !currentEntry && currentTopic === 'Settings index') {
      indexRows.push({ key: row[1], anchor: row[2], summary: cleanMd(row[3]), topicName: row[4], scopeRaw: row[5] });
    }
  }
  if (currentEntry) entries.push(currentEntry);

  const rowByKey = new Map(indexRows.map((r) => [r.key, r]));

  // Parse fields from entry body.
  function parseFields(body) {
    const fields = {};
    let current = null;
    for (const line of body) {
      const m = line.match(/^\* \*\*(Scope|Type|Default|Per-session overrides)\*\*:\s*(.*)$/);
      if (m) {
        current = m[1].toLowerCase().replace(/[^a-z]+/g, '');
        fields[current] = m[2].trim();
        continue;
      }
      if (current && /^\s{2,}\S/.test(line)) {
        fields[current] += '\n' + line;
        continue;
      }
      if (line.trim() === '' || /^\* /.test(line) || /^#/.test(line)) {
        current = null;
      }
    }
    return fields;
  }

  function extractDetail(body, summary) {
    const paras = [];
    let cur = [];
    let inCode = false;
    let inQuote = false;
    const flush = () => {
      if (cur.length) {
        const t = cur.join(' ');
        if (t.trim()) paras.push(t);
        cur = [];
      }
    };
    for (const line of body) {
      if (line.trim().startsWith('```')) { inCode = !inCode; flush(); continue; }
      if (inCode) continue;
      if (line.startsWith('>')) { flush(); inQuote = true; continue; }
      if (inQuote) {
        if (!line.trim()) inQuote = false;
        flush();
        continue;
      }
      if (/^\* \*\*(Scope|Type|Default|Per-session overrides)\*\*/.test(line) || /^\s{2,}\S/.test(line) || line.startsWith('* ') || line.startsWith('|') || line.startsWith('#') || /^\[\^/.test(line)) {
        flush();
        continue;
      }
      if (!line.trim()) { flush(); continue; }
      cur.push(line.trim());
    }
    flush();
    const cleaned = paras.map(cleanMd).filter(Boolean);
    // Drop a paragraph that is just the summary repeated.
    const filtered = cleaned.filter((p, idx) => !(idx === 0 && (p === cleanMd(summary) || cleanMd(summary).startsWith(p.slice(0, 40)))));
    const text = filtered.join('\n\n');
    return text.length > 1500 ? text.slice(0, 1497).replace(/\s+\S*$/, '') + '…' : text;
  }

  function extractExample(body) {
    let inJson = false;
    let buf = [];
    for (const line of body) {
      if (!inJson) {
        if (/^```json\b/.test(line.trim())) { inJson = true; buf = []; }
        continue;
      }
      if (/^```/.test(line.trim())) {
        const raw = buf.join('\n').trim();
        if (!raw) { inJson = false; continue; }
        try {
          return { example: JSON.parse(raw), exampleRaw: raw };
        } catch {
          // try next block
          inJson = false;
          continue;
        }
      }
      buf.push(line);
    }
    return { example: null, exampleRaw: null };
  }

  function extractDocEnums(typeText) {
    const text = typeText || '';
    if (/one of:/i.test(text) || /one of\s*$/i.test(text)) {
      const lines = text.split('\n').slice(1);
      const vals = [];
      for (const l of lines) {
        const m = l.match(/^\s*\*\s*`?"([^"]+)"`?/);
        if (m) vals.push(m[1]);
      }
      if (vals.length) return vals;
    }
    // inline: ... one of `"a"`, `"b"`, or `"c"`
    const idx = text.search(/\bone of\b[^\n]*`"/i);
    if (idx !== -1) {
      const tail = text.slice(idx);
      // stop at first sentence end outside quotes/backticks (roughly: period followed by space and capital/backtick? keep all inline quoted tokens before ". A" / ". Claude")
      const stop = tail.search(/\.\s+(?:A|An|The|Claude|When|If|Defaults?|Requires?)\b/);
      const slice = stop === -1 ? tail : tail.slice(0, stop);
      const vals = [...slice.matchAll(/`?"([^"\n]+)"`?/g)].map((m) => m[1]);
      if (vals.length) return unique(vals);
    }
    // "string, `"classic"` or `"readline"`"
    const m2 = text.match(/^string,\s*(?:one of\s+)?((?:`?"[^"\n]+"`?(?:,\s*|\s+or\s+)+)+)/i);
    if (m2 && /one of|\bor\b/i.test(m2[0])) {
      const vals = [...m2[1].matchAll(/"([^"\n]+)"/g)].map((m) => m[1]);
      if (vals.length >= 2) return unique(vals);
    }
    if (/the string `"[^"]+"`/.test(text) && !/or array|or `null`/i.test(text)) {
      const all = [...text.matchAll(/`"([^"]+)"`/g)].map((m) => m[1]);
      if (all.length === 1) return all;
    }
    return [];
  }

  function parseBounds(typeText) {
    const t = typeText || '';
    const res = {};
    let m;
    if ((m = t.match(/(?:minimum|at least|minimum of)\s*`?(\d+(?:\.\d+)?)`?/i))) res.minimum = Number(m[1]);
    if ((m = t.match(/(?:maximum|at most|maximum of)\s*`?(\d+(?:\.\d+)?)`?/i))) res.maximum = Number(m[1]);
    if ((m = t.match(/between\s*`?(\d+(?:\.\d+)?)`?\s*and\s*`?(\d+(?:\.\d+)?)`?/i))) {
      res.minimum = Number(m[1]);
      res.maximum = Number(m[2]);
    }
    if ((m = t.match(/greater than\s*`?(\d+(?:\.\d+)?)`?/i))) {
      res.minimum = Number(m[1]);
      res.exclusiveMinimum = Number(m[1]);
    }
    if ((m = t.match(/less than\s*`?(\d+(?:\.\d+)?)`?/i))) {
      res.maximum = Number(m[1]);
      res.exclusiveMaximum = Number(m[1]);
    }
    if ((m = t.match(/fraction greater than\s*`?(\d+(?:\.\d+)?)`?\s*and at most\s*`?(\d+(?:\.\d+)?)`?/i))) {
      res.minimum = Number(m[1]);
      res.exclusiveMinimum = Number(m[1]);
      res.maximum = Number(m[2]);
    }
    return res;
  }

  // Manual metadata for keys where docs prose or stale schema is not precise enough.
  let COMPOSITE_FIELDS = null; // defined below
  const KEY_OVERRIDES = {
    effortLevel: { enum: ['low', 'medium', 'high', 'xhigh'], control: 'select', kind: 'select' },
    maxEffortLevel: { enum: ['low', 'medium', 'high', 'xhigh', 'max'], control: 'select', kind: 'select' },
    outputStyle: { control: 'combobox', kind: 'text', suggestions: ['Default', 'Proactive', 'Concise', 'Explanatory', 'Learning'], allowCustom: true, placeholder: 'Default / Proactive / Concise / Explanatory / Learning 或自定义样式名' },
    theme: { control: 'combobox', kind: 'text', suggestions: ['auto', 'dark', 'light', 'dark-daltonized', 'light-daltonized', 'dark-ansi', 'light-ansi'], allowCustom: true, placeholder: 'auto、dark、light 或 custom:<slug>' },
    advisorModel: { control: 'combobox', kind: 'text', suggestions: ['opus', 'sonnet', 'fable', 'claude-opus-5-5', 'claude-sonnet-5', 'claude-fable-5-2'], allowCustom: true },
    model: { control: 'combobox', kind: 'text', suggestions: ['default', 'opus', 'sonnet', 'haiku', 'fable', 'opusplan', 'best', 'claude-opus-5-5', 'claude-sonnet-5', 'claude-haiku-5-5', 'claude-fable-5-2'], allowCustom: true },
    availableModels: { control: 'list', kind: 'list', itemSuggestions: ['opus', 'sonnet', 'haiku', 'fable', 'claude-opus-5', 'claude-sonnet-5', 'claude-opus-5-5'] },
    deniedModels: { control: 'list', kind: 'list', itemSuggestions: ['opus', 'sonnet', 'haiku', 'fable', 'claude-opus-5-5'] },
    fallbackModel: { control: 'list', kind: 'list', itemSuggestions: ['default', 'opus', 'sonnet', 'haiku', 'claude-sonnet-5', 'claude-haiku-5-5', 'claude-opus-5-5'] },
    keybindingFlavor: { enum: ['classic', 'readline'], control: 'select', kind: 'select', deprecatedKey: true },
    promptCacheTtl: { enum: ['5m', '1h'], control: 'select', kind: 'select' },
    subagentPromptCacheTtl: { enum: ['5m', '1h'], control: 'select', kind: 'select' },
    crossSessionInbound: { enum: ['accept', 'hold', 'refuse'], control: 'select', kind: 'select' },
    timeFormat: { enum: ['auto', '12-hour', '24-hour', '24-hour-utc'], control: 'combobox', kind: 'text', allowCustom: true, suggestions: ['auto', '12-hour', '24-hour', '24-hour-utc', '%H:%M', '%Y-%m-%d %H:%M'] },
    feedbackDrafts: { enum: ['notify', 'quiet', 'off'], control: 'select', kind: 'select' },
    managedSourcesBehavior: { enum: ['first-wins', 'merge'], control: 'select', kind: 'select' },
    parentSettingsBehavior: { enum: ['first-wins', 'merge'], control: 'select', kind: 'select' },
    autoUpdatesChannel: { enum: ['stable', 'latest'], control: 'select', kind: 'select' },
    preferredNotifChannel: { enum: ['auto', 'terminal_bell', 'iterm2', 'iterm2_with_bell', 'kitty', 'ghostty', 'notifications_disabled'], control: 'select', kind: 'select' },
    defaultShell: { enum: ['bash', 'powershell'], control: 'select', kind: 'select' },
    editorMode: { enum: ['normal', 'vim'], control: 'select', kind: 'select' },
    tui: { enum: ['fullscreen', 'default'], control: 'select', kind: 'select' },
    viewMode: { enum: ['default', 'verbose', 'focus'], control: 'select', kind: 'select' },
    diffTool: { enum: ['auto', 'terminal'], control: 'select', kind: 'select' },
    teammateMode: { enum: ['auto', 'in-process', 'tmux', 'iterm2'], control: 'select', kind: 'select' },
    forceLoginMethod: { enum: ['claudeai', 'console', 'gateway'], control: 'select', kind: 'select' },
    workflowSizeGuideline: { enum: ['unrestricted', 'small', 'medium', 'large'], control: 'select', kind: 'select' },
    askUserQuestionTimeout: { enum: ['60s', '5m', '10m', 'never'], control: 'select', kind: 'select' },
    dialogExpiry: { enum: ['60s', '5m', '10m', 'never'], control: 'select', kind: 'select' },
    worktree: { control: 'object', kind: 'object', allowedTypes: ['object'], fields: 'worktree' },
    'worktree.baseRef': { enum: ['fresh', 'head'], control: 'select', kind: 'select' },
    'worktree.bgIsolation': { enum: ['worktree', 'none'], control: 'select', kind: 'select' },
    statusLine: { control: 'object', kind: 'object', allowedTypes: ['object'], fields: 'statusLine' },
    spinnerVerbs: { control: 'object', kind: 'object', allowedTypes: ['object'], fields: 'spinnerVerbs' },
    spinnerTipsOverride: { control: 'object', kind: 'object', allowedTypes: ['object'], fields: 'spinnerTipsOverride' },
    voice: { control: 'object', kind: 'object', allowedTypes: ['object'], fields: 'voice' },
    fileSuggestion: { control: 'object', kind: 'object', allowedTypes: ['object'], fields: 'fileSuggestion' },
    autoMode: { control: 'object', kind: 'object', allowedTypes: ['object'], fields: 'autoMode' },
    attribution: { control: 'json', kind: 'json', allowedTypes: ['object', 'boolean'], allowFalse: true, placeholder: '{ "commit": "...", "pr": "...", "sessionUrl": true } 或 false' },
    strictPluginOnlyCustomization: { control: 'json', kind: 'json', allowedTypes: ['boolean', 'array'], enumItems: ['skills', 'agents', 'hooks', 'mcp'], placeholder: 'true 或 ["skills", "hooks", "mcp"]' },
    disableAutoMode: { enum: ['disable'], control: 'select', kind: 'select' },
    'permissions.disableBypassPermissionsMode': { enum: ['disable'], control: 'select', kind: 'select' },
    disableDeepLinkRegistration: { enum: ['disable'], control: 'select', kind: 'select' },
    browserExternalPageTools: { enum: ['disabled', 'disable'], control: 'select', kind: 'select' },
    permissions: { control: 'json', kind: 'object', allowedTypes: ['object'], editorLink: '#/permissions', editorLinkLabel: '在权限面板中编辑' },
    'permissions.allow': { control: 'json', kind: 'list', allowedTypes: ['array'], editorLink: '#/permissions', editorLinkLabel: '在权限面板中编辑' },
    'permissions.ask': { control: 'json', kind: 'list', allowedTypes: ['array'], editorLink: '#/permissions', editorLinkLabel: '在权限面板中编辑' },
    'permissions.deny': { control: 'json', kind: 'list', allowedTypes: ['array'], editorLink: '#/permissions', editorLinkLabel: '在权限面板中编辑' },
    'permissions.additionalDirectories': { control: 'list', kind: 'list', allowedTypes: ['array'], itemType: 'string', editorLink: '#/permissions', editorLinkLabel: '在权限面板中编辑' },
    'permissions.defaultMode': { control: 'select', kind: 'select', enum: ['default', 'manual', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions'], editorLink: '#/permissions', editorLinkLabel: '在权限面板中编辑' },
    hooks: { control: 'json', kind: 'object', allowedTypes: ['object'], editorLink: '#/hooks', editorLinkLabel: '在 Hooks 面板中编辑' },
    env: { control: 'json', kind: 'object', allowedTypes: ['object'], editorLink: '#/env', editorLinkLabel: '在环境变量面板中编辑', placeholder: '{ "API_TIMEOUT_MS": "1200000" }' },
    sandbox: { control: 'json', kind: 'object', allowedTypes: ['object'], placeholder: '{ "enabled": true, ... }' },
    'sandbox.credentials.preset': { enum: ['default', 'strict', 'none'], control: 'combobox', kind: 'text', allowCustom: true },
    magicDocs: {},
    enabledPlugins: { control: 'map', kind: 'map', allowedTypes: ['object'], valueControl: 'toggle' },
    modelOverrides: { control: 'map', kind: 'map', allowedTypes: ['object'], valueControl: 'text' },
    skillOverrides: { control: 'map', kind: 'map', allowedTypes: ['object'], valueControl: 'select', valueEnum: ['on', 'name-only', 'user-invocable-only', 'off'] },
    'sandbox.ignoreViolations': { control: 'map', kind: 'map', allowedTypes: ['object'], valueControl: 'list' },
    'sandbox.credentials.sigv4': { control: 'json', kind: 'json', allowedTypes: ['object'] },
    modelSettings: { control: 'json', kind: 'object', allowedTypes: ['object'], placeholder: '{ "claude-sonnet-5": { "effortLevel": "xhigh" } }' },
    allowedProviders: { control: 'list', kind: 'list', allowedTypes: ['array'], itemType: 'string', itemEnum: ['anthropic', 'bedrock', 'vertex', 'foundry', 'anthropicAws', 'anthropicGoogleCloud', 'mantle', 'customEndpoint', 'gateway'] },
    allowedHttpHookUrls: { control: 'list', kind: 'list', allowedTypes: ['array'], itemType: 'string', placeholder: 'https://hooks.example.com/*' },
    prependPlugins: { control: 'list', kind: 'list', allowedTypes: ['array'], itemType: 'string', placeholder: 'plugin-name@marketplace-name' },
    appendPlugins: { control: 'list', kind: 'list', allowedTypes: ['array'], itemType: 'string', placeholder: 'plugin-name@marketplace-name' },
    taskOutputMaxChars: { control: 'number', kind: 'number', allowedTypes: ['integer'], integer: true, minimum: 1, deprecated: true },
    bashOutputMaxChars: { integer: true, minimum: 1 },
    managedMcpServers: { control: 'json', kind: 'object', allowedTypes: ['object'], placeholder: '{ "search": { "type": "http", "url": "https://search.example.com/mcp" } }' },
    allowedAdminConsoleOrgUUIDs: { control: 'json', kind: 'json', allowedTypes: ['string', 'array'], placeholder: '"xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" 或 ["uuid-1", "uuid-2"]' },
    forceLoginOrgUUID: { control: 'json', kind: 'json', allowedTypes: ['string', 'array'], placeholder: '"xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" 或 ["uuid-1", "uuid-2"]' },
  };

  const keyMapping = [];
  for (const entry of entries) {
    const row = rowByKey.get(entry.key);
    if (!row) continue;
    const fields = parseFields(entry.body);
    const topicMeta = TOPIC_META[row.topicName] || { id: 'other', label: row.topicName, blurb: '' };
    const scopeInfo = SCOPE_MAP[row.scopeRaw] || { scopes: [], label: row.scopeRaw };
    const typeText = cleanMd(fields.type || '');
    const schemaNode = resolveSchemaPath(settingsSchema, entry.key) || (entry.key === 'remote.defaultEnvironmentId' ? resolveSchemaPath(settingsSchema, 'remote') : null);

    const exampleInfo = extractExample(entry.body);
    const docEnums = extractDocEnums(fields.type || '');
    const schEnums = schemaTypes(schemaNode).includes('string') ? schemaEnum(schemaNode).filter((v) => typeof v === 'string') : [];

    let allowedTypes = schemaTypes(schemaNode);
    let enumValues = unique([...docEnums, ...schEnums]);
    let kind = null;
    let control = null;
    let integer = false;
    let bounds = { ...parseBounds(typeText), ...schemaBounds(schemaNode) };

    // Derive from docs type text.
    const t = typeText;
    if (/^Boolean\b/i.test(t)) { kind = 'toggle'; control = 'toggle'; if (!allowedTypes.length) allowedTypes = ['boolean']; }
    else if (enumValues.length) {
      kind = 'select';
      control = 'select';
      if (!allowedTypes.length) allowedTypes = ['string'];
    } else if (/^array\b/i.test(t)) {
      if (/array of strings|array of (directory paths|path strings|command patterns|url patterns|environment variable names|model aliases|marketplace names|glob|hostname)|array of `plugin-name/.test(t)) {
        kind = 'list'; control = 'list';
      } else {
        kind = 'json'; control = 'json';
      }
      if (!allowedTypes.length) allowedTypes = ['array'];
    } else if (/^(?:number|integer)\b/i.test(t) || /whole number|a fraction|number of (tokens|characters|days|terminal columns|milliseconds)/i.test(t)) {
      kind = 'number'; control = 'number';
      integer = /\binteger\b|whole number/i.test(t) || allowedTypes.includes('integer');
      if (!allowedTypes.length) allowedTypes = [integer ? 'integer' : 'number'];
    } else if (/^object\b|^the string\b/i.test(t)) {
      kind = /^the string\b/i.test(t) ? 'select' : 'json'; control = kind === 'select' ? 'select' : 'json';
      if (!allowedTypes.length) allowedTypes = [kind === 'select' ? 'string' : 'object'];
      if (kind === 'select' && !enumValues.length) {
        enumValues = unique([...t.matchAll(/`"([^"]+)"`/g)].map((m) => m[1]));
      }
    } else {
      kind = 'text'; control = 'text';
      if (!allowedTypes.length) allowedTypes = ['string'];
    }

    // Schema overlay: has more precise types/enums.
    if (schemaNode && !KEY_OVERRIDES[entry.key]?.control) {
      const st = schemaTypes(schemaNode);
      if (st.length) {
        // combine docs primary type with schema types when consistent
        const norm = st.map((x) => (x === 'integer' ? 'number' : x));
        const onlyBool = norm.length === 1 && norm[0] === 'boolean';
        if (onlyBool) { kind = 'toggle'; control = 'toggle'; }
        else if (kind === 'number' && norm.includes('number')) { /* ok */ }
        else if (kind === 'text' && norm.every((x) => x === 'string' || x === 'null')) { kind = 'text'; control = 'text'; }
      }
      if (kind === 'select' && schEnums.length && docEnums.length === 0) enumValues = unique([...enumValues, ...schEnums]);
    }

    // Refine string controls by key semantics.
    if (kind === 'text') {
      if (['claudeMd', 'processWrapper', 'apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh', 'customHeadersHelper', 'otelHeadersHelper', 'prUrlTemplate', 'phrases'].includes(entry.key) || /command line|shell command/.test(t)) {
        control = 'textarea';
      }
      if (/path\b/i.test(t) && !/shell command|command line/i.test(t)) control = 'path';
      if (/URL|url/.test(entry.key) || /full URL|url template/i.test(t)) control = 'url';
    }

    const override = KEY_OVERRIDES[entry.key] || {};
    if (override.control) control = override.control;
    if (override.kind) kind = override.kind;
    if (override.allowedTypes) allowedTypes = override.allowedTypes;
    if (override.enum) enumValues = override.enum;
    if (override.integer !== undefined) integer = override.integer;
    if (override.minimum !== undefined) bounds.minimum = override.minimum;
    if (override.maximum !== undefined) bounds.maximum = override.maximum;
    if (override.suggestions) {}
    if (override.fields) control = 'object';
    if (override.deprecated) { /* applied below */ }

    // infer list item type
    let itemType = override.itemType;
    if (!itemType && kind === 'list') {
      if (schemaNode?.items) {
        const it = schemaTypes(schemaNode.items);
        if (it.includes('string')) itemType = 'string';
      }
      if (!itemType) itemType = 'string';
    }

    // Default value text -> simple value where obvious.
    const defaultText = cleanMd(fields.default || '');
    let defaultValue;
    let hasDefaultValue = false;
    {
      const m = defaultText.match(/^`?(-?\d+(?:\.\d+)?)`?$/);
      if (/^`?true`?$/i.test(defaultText.trim())) { defaultValue = true; hasDefaultValue = true; }
      else if (/^`?false`?$/i.test(defaultText.trim())) { defaultValue = false; hasDefaultValue = true; }
      else if (m) { defaultValue = Number(m[1]); hasDefaultValue = true; }
      else {
        const first = defaultText.match(/^`"([^"]+)"`|\bdefault `([^`]+)`/i);
        if (first && !/unset|none/i.test(first[0])) {
          const val = first[1] || first[2];
          if (val === 'true' || val === 'false') { defaultValue = val === 'true'; hasDefaultValue = true; }
          else if (/^-?\d+$/.test(val)) { defaultValue = Number(val); hasDefaultValue = true; }
          else { defaultValue = val; hasDefaultValue = true; }
        }
      }
    }

    const summary = row.summary;
    const detail = extractDetail(entry.body, summary);
    const headText = `${summary}\n${entry.body.join('\n').slice(0, 900)}`;
    const isDeprecated = /deprecated|removed in v\d/i.test(headText);
    const since = (entry.body.join('\n').match(/Requires Claude Code (v\d+(?:\.\d+)+)/) || [])[1] || null;

    const keyParts = entry.key.split('.');
    const root = keyParts[0];
    const depth = keyParts.length - 1;
    const isVirtual = root === 'strictPluginOnlyCustomization' && depth >= 1;
    const parent = depth > 0 ? keyParts.slice(0, -1).join('.') : null;

    let editorLink = override.editorLink;
    let editorLinkLabel = override.editorLinkLabel;
    if (entry.key === 'hooks' || entry.key.startsWith('hooks.')) { editorLink = '#/hooks'; editorLinkLabel = '在 Hooks 面板中编辑'; }
    if (entry.key.startsWith('permissions') || entry.key === 'allowManagedPermissionRulesOnly' || entry.key === 'autoMode' || entry.key === 'useAutoModeDuringPlan' || entry.key === 'disableAutoMode' || entry.key === 'skipAutoPermissionPrompt' || entry.key === 'skipDangerousModePermissionPrompt') {
      if (['permissions', 'permissions.allow', 'permissions.ask', 'permissions.deny', 'permissions.additionalDirectories', 'permissions.defaultMode'].includes(entry.key)) {
        editorLink = '#/permissions'; editorLinkLabel = '在权限面板中编辑';
      }
    }
    if (entry.key === 'env' || entry.key === 'sandbox') {
      if (entry.key === 'env') { editorLink = '#/env'; editorLinkLabel = '在环境变量面板中编辑'; }
    }
    if (entry.key === 'statusLine') { /* composite */ }

    const item = {
      key: entry.key,
      root,
      parent,
      depth,
      topic: topicMeta.id,
      topicName: row.topicName,
      topicLabel: topicMeta.label,
      summary,
      detail,
      scopeRaw: row.scopeRaw,
      scopes: scopeInfo.scopes,
      scopeLabel: scopeInfo.label,
      typeText,
      kind,
      control,
      allowedTypes: unique(allowedTypes.length ? allowedTypes : ['string']),
      enum: enumValues.length ? enumValues : undefined,
      integer: integer || undefined,
      minimum: bounds.minimum,
      maximum: bounds.maximum,
      exclusiveMinimum: bounds.exclusiveMinimum,
      exclusiveMaximum: bounds.exclusiveMaximum,
      defaultText,
      defaultValue: hasDefaultValue ? defaultValue : undefined,
      hasDefaultValue: hasDefaultValue || undefined,
      overridesText: cleanMd(fields['persessionoverrides'] || '') || undefined,
      example: exampleInfo.example,
      exampleRaw: exampleInfo.exampleRaw,
      placeholder: override.placeholder,
      suggestions: override.suggestions,
      allowCustom: override.allowCustom || undefined,
      itemType,
      itemSuggestions: override.itemSuggestions,
      itemEnum: override.itemEnum,
      valueControl: override.valueControl,
      valueEnum: override.valueEnum,
      enumItems: override.enumItems,
      allowFalse: override.allowFalse || undefined,
      editorLink,
      editorLinkLabel,
      fields: override.fields || undefined,
      deprecated: (isDeprecated || override.deprecated) || undefined,
      since: since || undefined,
      virtual: isVirtual || undefined,
      docUrl: `${DOCS_REF_BASE}#${row.anchor}`,
    };
    cleanUndefined(item);
    entry.item = item;
  }

  function bodyFirst(body) {
    return body.find((l) => l.trim() && !l.startsWith('* **')) || '';
  }
  function cleanUndefined(obj) {
    for (const k of Object.keys(obj)) if (obj[k] === undefined) delete obj[k];
  }

  return { entries: entries.map((e) => e.item).filter(Boolean), topicDescriptions, indexRows };
}

/* ------------------------------------------------------------------ */
/* Composite field definitions                                         */
/* ------------------------------------------------------------------ */

const COMPOSITE = {
  statusLine: [
    { name: 'type', label: '处理器类型', control: 'select', enum: ['command'], required: true, default: 'command', help: '固定为命令类型，脚本从 stdin 读取会话 JSON。' },
    { name: 'command', label: '命令或脚本路径', control: 'command', required: true, placeholder: '~/.claude/statusline.sh' },
    { name: 'padding', label: '水平留白（字符）', control: 'number', integer: true, minimum: 0 },
    { name: 'refreshInterval', label: '定时刷新间隔（秒）', control: 'number', integer: true, minimum: 1 },
    { name: 'hideVimModeIndicator', label: '隐藏内置 Vim 模式指示', control: 'toggle' },
  ],
  spinnerVerbs: [
    { name: 'mode', label: '合并方式', control: 'select', enum: ['append', 'replace'] },
    { name: 'verbs', label: '自定义动词', control: 'list', itemType: 'string', required: true, placeholder: '每行一个动词' },
  ],
  spinnerTipsOverride: [
    { name: 'tips', label: '自定义提示（字符串或 { id, text, cooldownSessions, priority } 对象）', control: 'json', placeholder: '["提示一", { "id": "tip-2", "text": "提示二", "priority": 5 }]' },
    { name: 'tipsFile', label: '提示文件路径', control: 'path', placeholder: '~/.claude/tips.txt' },
    { name: 'label', label: '提示标签', control: 'text' },
    { name: 'excludeDefault', label: '仅显示自定义提示', control: 'toggle' },
  ],
  voice: [
    { name: 'enabled', label: '启用语音输入', control: 'toggle' },
    { name: 'mode', label: '录音模式', control: 'select', enum: ['hold', 'tap'] },
    { name: 'autoSubmit', label: '松开即自动提交', control: 'toggle' },
  ],
  fileSuggestion: [
    { name: 'type', label: '处理器类型', control: 'select', enum: ['command'], required: true, default: 'command' },
    { name: 'command', label: '@ 补全命令', control: 'command', required: true, placeholder: '~/.claude/file-suggestion.sh' },
  ],
  worktree: [
    { name: 'baseRef', label: '基点引用', control: 'select', enum: ['fresh', 'head'] },
    { name: 'bgIsolation', label: '后台会话隔离', control: 'select', enum: ['worktree', 'none'] },
    { name: 'symlinkDirectories', label: '符号链接目录', control: 'list', itemType: 'string', placeholder: 'node_modules、.venv 等' },
    { name: 'sparsePaths', label: '稀疏检出路径', control: 'list', itemType: 'string', placeholder: 'packages/app 等' },
    { name: 'location', label: 'Worktree 位置', control: 'path', placeholder: '绝对路径或以 ~/ 开头' },
  ],
  autoMode: [
    { name: 'classifyAllShell', label: '所有 Shell 命令都经分类器', control: 'toggle' },
    { name: 'environment', label: '环境规则', control: 'list', itemType: 'string', placeholder: '每行一条规则；可用 $defaults 保留内置段' },
    { name: 'allow', label: '允许规则', control: 'list', itemType: 'string' },
    { name: 'soft_deny', label: '软拒绝规则', control: 'list', itemType: 'string' },
    { name: 'hard_deny', label: '硬拒绝规则', control: 'list', itemType: 'string' },
  ],
};

/* ------------------------------------------------------------------ */
/* Env vars                                                            */
/* ------------------------------------------------------------------ */

function parseEnvVars() {
  const { region } = pageBounds('env-vars');
  const start = region.findIndex((l) => l === '## Variables');
  const end = region.findIndex((l, i) => i > start && l === '## What the subprocess environment scrub removes');
  const rows = [];
  for (const l of region.slice(start + 1, end)) {
    const m = l.match(/^\| `([A-Z0-9_]+)` \| (.*) \|$/);
    if (m) rows.push({ name: m[1], description: cleanMd(m[2]) });
  }

  const projectLocalIgnoredExact = new Set([
    'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_TMPDIR', 'HOME', 'TMPDIR', 'TMP', 'TEMP',
    'OTEL_LOG_RAW_API_BODIES', 'ENABLE_BETA_TRACING_DETAILED', 'BETA_TRACING_ENDPOINT',
    'CLAUDE_CODE_ENABLE_TELEMETRY', 'CLAUDE_CODE_ENHANCED_TELEMETRY_BETA', 'ENABLE_ENHANCED_TELEMETRY_BETA',
    'OTEL_LOGS_EXPORTER', 'OTEL_METRICS_EXPORTER', 'OTEL_TRACES_EXPORTER',
    'OTEL_LOG_USER_PROMPTS', 'OTEL_LOG_ASSISTANT_RESPONSES', 'OTEL_LOG_TOOL_CONTENT', 'OTEL_LOG_TOOL_DETAILS',
    'OTEL_EXPORTER_PROMETHEUS_HOST', 'OTEL_EXPORTER_PROMETHEUS_PORT', 'OTEL_RESOURCE_INCLUDE_HOST',
    'CLAUDE_CODE_PROCESS_WRAPPER', 'CLAUDE_CODE_SYNC_SKILLS', 'CLAUDE_CODE_SYNC_PLUGINS',
    'CLAUDE_CODE_PLUGIN_CACHE_DIR', 'CLAUDE_CODE_PLUGIN_SEED_DIR',
    'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_OAUTH_REFRESH_TOKEN', 'CLAUDE_CODE_OAUTH_SCOPES',
    'CLAUDE_CODE_USER_DIALOG_TIMEOUT_MS', 'CLAUDE_CODE_DISABLE_ATTACHMENTS', 'CLAUDE_CODE_DISABLE_FILE_MENTIONS',
    'CLAUDE_CODE_EXPERIMENTAL_CODE_MODE',
  ]);
  const projectLocalIgnoredPrefixes = ['CLAUDE_AX_', 'XDG_'];
  const projectLocalIgnoredPatterns = [
    /^OTEL_EXPORTER_OTLP_.*_(ENDPOINT|HEADERS|PROTOCOL|CERTIFICATE|CLIENT_KEY|INSECURE)$/,
    /^(SystemRoot|ComSpec|ProgramData|LOCALAPPDATA|PATHEXT|PSModulePath|ProgramFiles.*)$/,
  ];
  const anyFileIgnoredExact = new Set([
    'CLAUDE_CODE_REMOTE', 'CLAUDE_CODE_ACCOUNT_UUID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN',
    'CLAUDE_CODE_PROJECT_DIR_NAME', 'CLAUDE_CODE_RESTRICTED', 'CLAUDE_CODE_ATTRIBUTION_PROJECT',
    'CLAUDE_CODE_DISABLE_POWERSHELL_CMD_RM_DENY', 'CLAUDE_CODE_DISABLE_DANGEROUS_RM_TIMEOUT',
    'CLAUDE_CODE_DISABLE_SUBSTITUTION_RM_PROMPT', 'CLAUDE_CODE_DISABLE_INLINE_SHELL_RM_PROMPT',
    'CLAUDE_CODE_STRICT_INLINE_SHELL_RM_PROMPT', 'CLAUDE_CODE_DISABLE_MOUNTED_DRIVE_RM_PROMPT',
    'CLAUDE_CODE_DISABLE_ULTRAREVIEW_TRUST_CHECK', 'CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR',
    'CLAUDE_CODE_EVEN_MORE_DANGEROUSLY_SKIP_PERMISSIONS', 'CLAUDE_CODE_WARN_DISK_FREE_GIB', 'CLAUDE_CODE_WARN_MEMORY_FREE_GIB',
  ]);

  function groupFor(name, desc) {
    const n = name;
    if (/^OTEL_|TELEMETRY|ERROR_REPORTING|BETA_TRACING|ENABLE_BETA_TRACING/.test(n)) return 'telemetry';
    if (/SANDBOX|BWRAP|SECCOMP/.test(n)) return 'sandbox';
    if (/^MCP_|_MCP_|MCP_/.test(n)) return 'mcp';
    if (/^ANTHROPIC_/.test(n) && /MODEL|EFFORT|THINKING|MAX_TOKENS/.test(n)) return 'model';
    if (/MODEL|EFFORT|THINKING|^ULTRATHINK|AUTOCOMPACT_PCT|^DISABLE_AUTO_COMPACT$|^CLAUDE_CODE_DISABLE_FAST_MODE$|^CLAUDE_CODE_ALWAYS_ENABLE_EFFORT$|^CLAUDE_CODE_DISABLE_ADVISOR_TOOL$|MAX_OUTPUT_TOKENS|EXTRA_BODY/.test(n)) return 'model';
    if (/^ANTHROPIC_|^AWS_|^VERTEX_|^CLAUDE_CODE_USE_|^CLAUDE_CODE_SKIP_|^CLAUDE_CODE_OAUTH|API_KEY|AUTH_TOKEN|^CLAUDE_CODE_FORCE_LOGIN|^CLAUDE_CODE_ACCOUNT|^CLAUDE_CODE_ORGANIZATION|GATEWAY|FOUNDRY|GOOGLE_CLOUD|PROVIDER|FULL_SIGN_IN|OAUTH/.test(n)) return 'auth';
    if (/PROXY|CERT|TLS|SSL|^CA_|NO_PROXY|_CA_|INSECURE|NODE_EXTRA|CLAUDE_CODE_CLIENT_KEY|CONNECT_TIMEOUT|STREAM.*WATCHDOG|GZIP|CUSTOM_HEADERS_HELPER|IDLE_TIMEOUT|OVERLOADED_RETRY/.test(n)) return 'network';
    if (/^TMUX|TERMINAL|^NO_COLOR$|^FORCE_COLOR$|^FORCE_HYPERLINK$|ACCESSIBILITY|^CLAUDE_AX_|SCREEN_READER|VIM|FULLSCREEN|RENDERER|PAINTER|VIRTUAL_LIST|ALT_SCREEN|NO_FLICKER|NONBLOCKING_STDOUT|STATUSLINE|SPINNER|VOICE|KEYBIND|BELL|NOTIF|THEME|COLOR|^CLAUDE_CODE_SIMPLE$|^CLAUDE_CODE_TUI|SYNTAX|^IME|CURSOR|MOUSE|SCROLL|IMAGE_THUMBNAILS|BS_AS_CTRL|HIDE_CWD|^CLAUDE_CODE_NEW_|DEBUG_LOG|^DEBUG$|WHEEL|PROMPT_SUGGESTION|EMOJI|^CLAUDE_CODE_DIFF|PR_STATUS|AWAY_SUMMARY|OSC|LINK|RENDER|TITLE|BELL/.test(n)) {
      if (!/TIMEOUT|WATCHDOG/.test(n) || /STREAM.*WATCHDOG/.test(n)) return 'interface';
    }
    if (/TIMEOUT|^BASH_|BASH_MAINTAIN|ENV_FILE|WEBFETCH|WEB_SEARCH|FILE_READ|GLOB_HIDDEN|DISABLE_BACKGROUND_TASKS|^TASK_|GIT_BASH|POWERSHELL|SELECT_|TOOL_CHAR_BUDGET|MAX_STRUCTURED_OUTPUT|STOP_HOOK_BLOCK_CAP/.test(n)) return 'tools';
    if (/PLUGIN|SKILL|SLASH_COMMAND|MARKETPLACE/.test(n)) return 'plugins';
    if (/SUBAGENT|WORKFLOW|MAX_TURNS|FORK_|ARTIFACT|LOOP_KEEPALIVE|TEAM/.test(n)) return 'agents';
    if (/COMPACT|CONTEXT|SESSION|CHECKPOINT|REWIND|MEMORY|CLAUDE_MD|ADDITIONAL_DIRECTORIES|RESUME|HISTORY|TRANSCRIPT|CONFIG_DIR|SAFE_MODE|PROJECT_DIR_NAME|WORKTREE|AUTOMOUNT|^CLAUDE_CODE_TASK_LIST_ID$|EXIT_AFTER_STOP|GOAL_CHECKIN|PROCESS_WRAPPER/.test(n)) return 'context';
    if (/^(CLAUDE_CODE_EXPERIMENTAL_|CLAUDE_CODE_ENABLE_|CLAUDE_CODE_DISABLE_|DISABLE_|ENABLE_|CLAUDE_CODE_FORCE_|USE_|CCR_|TASK_|CLAUDE_AGENT_SDK_|CLAUDE_CODE_SYNC_|CLAUDE_CODE_BG_|CLAUDE_CODE_AUTO_|CLAUDE_CODE_|CLAUDE_)/.test(n)) return 'features';
    return 'other';
  }

  const ENV_GROUPS = [
    { id: 'model', label: '模型与推理', blurb: '模型选择、推理强度、思考与推理参数。' },
    { id: 'auth', label: '认证与提供商', blurb: '登录、API 密钥、Bedrock / Vertex / Foundry 与网关。' },
    { id: 'network', label: '网络与代理', blurb: '代理、证书、TLS 与超时。' },
    { id: 'context', label: '会话与上下文', blurb: '压缩、CLAUDE.md、记忆、会话与检查点。' },
    { id: 'tools', label: '工具与超时', blurb: 'Bash、文件读写超时与输出限制。' },
    { id: 'interface', label: '界面与终端', blurb: '终端渲染、主题、提示、状态栏、语音与辅助功能。' },
    { id: 'sandbox', label: '沙箱与安全', blurb: 'Bash 沙箱与安全相关开关。' },
    { id: 'mcp', label: 'MCP', blurb: 'MCP 服务器超时、输出与工具搜索。' },
    { id: 'telemetry', label: '遥测与监控', blurb: 'OpenTelemetry、指标、日志与错误上报。' },
    { id: 'plugins', label: '插件与技能', blurb: '插件目录、同步、市场与技能预算。' },
    { id: 'agents', label: '子代理与后台任务', blurb: '子代理并发、工作流、团队与产出物。' },
    { id: 'features', label: '功能开关', blurb: '实验性与功能特性开关。' },
    { id: 'other', label: '其他', blurb: '未归入以上分组的变量。' },
  ];

  function inferControl(name, desc) {
    const secretPattern = /(?:^|_)(?:API_KEY|AUTH_TOKEN|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|ACCESS_KEY|CLIENT_SECRET)(?:_|$)/i;
    if (secretPattern.test(name) && !/_TOKENS$/.test(name)) return { control: 'secret', kind: 'string', sensitive: true };
    if (/^Set to `?[01]`?\b/i.test(desc) || /^Set to any non-empty value/i.test(desc) || /^Set (?:it )?to `?[01]`? (?:to|for|when)/i.test(desc) || (/^(?:Enable|Disable|Turn|When set to `?1`?|Use `?1`?|Set to `?1`? to)/i.test(desc) && /\b(on|off|disable|enable|turn)\b/i.test(desc))) {
      const presenceOnly = /any non-empty value|unset(ting)? the variable|turns? the behavior on/i.test(desc);
      return { control: 'toggle', kind: 'toggle', presenceOnly: presenceOnly || undefined };
    }
    const numericName = /(_MS|_TIMEOUT|_COUNT|_LIMIT|_MAX|_MIN|_PORT|_SECONDS|_RETRIES|_SIZE|_CHARS|_INTERVAL|_TTL|_PERCENT|_PCT|_TOKENS|_LENGTH|_BUDGET|_FRACTION|WINDOW|^MAX_|^API_TIMEOUT|^BASH_DEFAULT|^BASH_MAX)/.test(name);
    const numericDesc = /(milliseconds|seconds|number of|default[:\s]+`?\d|maximum[:\s]+`?\d|percentage|whole number|fraction|retries|concurrent|port number)/i.test(desc) && !/format|mode|policy|type|level|verbosity|threshold mode/i.test(desc);
    if ((numericName || numericDesc) && !/ENABLE_|DISABLE_/.test(name) && !/^Set to `?[01]`?$/i.test(desc)) {
      if (/^API_TIMEOUT_MS$|TIMEOUT|_MS$|_SECONDS$|_INTERVAL$|_TTL$|_CHARS$|_LENGTH$|_SIZE$|_LIMIT$|_COUNT$|_PORT$|_PCT$|_PERCENT|_TOKENS$|_BUDGET$|_RETRIES$|_MIN$|_MAX$|_GIB$/i.test(name) || numericDesc) {
        return { control: 'number', kind: 'number', integer: /port|count|retries|whole number|percentage/i.test(desc) ? true : undefined };
      }
    }
    if (/_URL$|_ENDPOINT$/.test(name)) return { control: 'url', kind: 'string' };
    if (/(_DIR|_PATH|_FILE|CERT)$/.test(name)) return { control: 'path', kind: 'string' };
    if (desc.length > 240) return { control: 'textarea', kind: 'string' };
    return { control: 'text', kind: 'string' };
  }

  const SUPPLEMENTS = [
    ['OTEL_METRICS_EXPORTER', 'Set', 'OpenTelemetry 指标导出器，如 otlp、prometheus 或 console。文档正文列出的标准 OpenTelemetry 变量。', 'telemetry'],
    ['OTEL_LOGS_EXPORTER', 'Set', 'OpenTelemetry 日志导出器，如 otlp 或 console。文档正文列出的标准 OpenTelemetry 变量。', 'telemetry'],
    ['OTEL_TRACES_EXPORTER', 'Set', 'OpenTelemetry 链路导出器，如 otlp 或 console。文档正文列出的标准 OpenTelemetry 变量。', 'telemetry'],
    ['OTEL_EXPORTER_OTLP_ENDPOINT', 'Set', 'OTLP 导出器的基础端点 URL，如 http://localhost:4317。文档正文列出的标准 OpenTelemetry 变量。', 'telemetry'],
    ['OTEL_EXPORTER_OTLP_PROTOCOL', 'Set', 'OTLP 导出协议，如 grpc 或 http/protobuf。文档正文列出的标准 OpenTelemetry 变量。', 'telemetry'],
    ['OTEL_EXPORTER_OTLP_HEADERS', 'Set', 'OTLP 请求头，形如 key=value，多个以逗号分隔。文档正文列出的标准 OpenTelemetry 变量。', 'telemetry'],
    ['OTEL_EXPORTER_OTLP_TIMEOUT', 'Set', 'OTLP 导出超时时间（毫秒）。文档正文列出的标准 OpenTelemetry 变量。', 'telemetry'],
    ['OTEL_EXPORTER_OTLP_COMPRESSION', 'Set', 'OTLP 导出压缩方式，如 gzip。文档正文列出的标准 OpenTelemetry 变量。', 'telemetry'],
    ['OTEL_METRIC_EXPORT_INTERVAL', 'Set', '指标导出间隔（毫秒）。文档正文列出的标准 OpenTelemetry 变量，项目与本地设置也可设置。', 'telemetry'],
    ['OTEL_LOGS_EXPORT_INTERVAL', 'Set', '日志导出间隔（毫秒）。文档正文列出的标准 OpenTelemetry 变量。', 'telemetry'],
    ['OTEL_TRACES_EXPORT_INTERVAL', 'Set', '链路导出间隔（毫秒）。文档正文列出的标准 OpenTelemetry 变量。', 'telemetry'],
    ['OTEL_RESOURCE_ATTRIBUTES', 'Set', '附加到所有遥测信号的资源属性，形如 key=value，逗号分隔。文档正文列出的标准 OpenTelemetry 变量，项目与本地设置也可设置。', 'telemetry'],
    ['OTEL_SERVICE_NAME', 'Set', '遥测资源中的 service.name 属性。文档正文列出的标准 OpenTelemetry 变量。', 'telemetry'],
    ['OTEL_EXPORTER_OTLP_METRICS_ENDPOINT', 'Set', '指标专用 OTLP 端点（覆盖通用端点）。文档正文列出的标准 OpenTelemetry 信号级变体。', 'telemetry'],
    ['OTEL_EXPORTER_OTLP_METRICS_PROTOCOL', 'Set', '指标专用 OTLP 协议。文档正文列出的标准 OpenTelemetry 信号级变体。', 'telemetry'],
    ['OTEL_EXPORTER_OTLP_METRICS_HEADERS', 'Set', '指标专用 OTLP 请求头。文档正文列出的标准 OpenTelemetry 信号级变体。', 'telemetry'],
    ['OTEL_EXPORTER_OTLP_LOGS_ENDPOINT', 'Set', '日志专用 OTLP 端点。文档正文列出的标准 OpenTelemetry 信号级变体。', 'telemetry'],
    ['OTEL_EXPORTER_OTLP_LOGS_PROTOCOL', 'Set', '日志专用 OTLP 协议。文档正文列出的标准 OpenTelemetry 信号级变体。', 'telemetry'],
    ['OTEL_EXPORTER_OTLP_LOGS_HEADERS', 'Set', '日志专用 OTLP 请求头。文档正文列出的标准 OpenTelemetry 信号级变体。', 'telemetry'],
    ['OTEL_EXPORTER_OTLP_TRACES_ENDPOINT', 'Set', '链路专用 OTLP 端点。文档正文列出的标准 OpenTelemetry 信号级变体。', 'telemetry'],
    ['OTEL_EXPORTER_OTLP_TRACES_PROTOCOL', 'Set', '链路专用 OTLP 协议。文档正文列出的标准 OpenTelemetry 信号级变体。', 'telemetry'],
    ['OTEL_EXPORTER_OTLP_TRACES_HEADERS', 'Set', '链路专用 OTLP 请求头。文档正文列出的标准 OpenTelemetry 信号级变体。', 'telemetry'],
  ];
  for (const n of ['OTEL_EXPORTER_OTLP_ENDPOINT', 'OTEL_EXPORTER_OTLP_PROTOCOL', 'OTEL_EXPORTER_OTLP_HEADERS',
    'OTEL_EXPORTER_OTLP_METRICS_ENDPOINT', 'OTEL_EXPORTER_OTLP_METRICS_PROTOCOL', 'OTEL_EXPORTER_OTLP_METRICS_HEADERS',
    'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT', 'OTEL_EXPORTER_OTLP_LOGS_PROTOCOL', 'OTEL_EXPORTER_OTLP_LOGS_HEADERS',
    'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT', 'OTEL_EXPORTER_OTLP_TRACES_PROTOCOL', 'OTEL_EXPORTER_OTLP_TRACES_HEADERS']) {
    projectLocalIgnoredExact.add(n);
  }
  const existingNames = new Set(rows.map((r) => r.name));
  for (const [name, _verb, description, group] of SUPPLEMENTS) {
    if (!existingNames.has(name)) rows.push({ name, description, supplementGroup: group });
  }

  const MODEL_SUGGESTIONS = ['default', 'opus', 'sonnet', 'haiku', 'fable', 'opusplan', 'best', 'claude-opus-5-5', 'claude-sonnet-5', 'claude-haiku-5-5', 'claude-fable-5-2'];

  // Clean undefined helper
  const items = rows.map(({ name, description, supplementGroup }) => {
    const group = supplementGroup || groupFor(name, description);
    const info = inferControl(name, description);
    let suggestions;
    if (/^ANTHROPIC_DEFAULT_.*_MODEL$|^ANTHROPIC_MODEL$|^ANTHROPIC_SMALL_FAST_MODEL$|^CLAUDE_CODE_SUBAGENT_MODEL$/.test(name)) suggestions = MODEL_SUGGESTIONS;
    else if (name === 'CLAUDE_CODE_EFFORT_LEVEL') suggestions = ['low', 'medium', 'high', 'xhigh', 'max'];
    else if (name === 'ANTHROPIC_BEDROCK_SERVICE_TIER') suggestions = ['default', 'flex', 'priority'];
    else if (name === 'ANTHROPIC_BEDROCK_REGION_PREFIX') suggestions = ['us', 'eu', 'apac', 'jp', 'au', 'global'];
    else if (name === 'CLAUDE_CODE_DEBUG_LOG_LEVEL') suggestions = ['verbose', 'debug', 'info', 'warn', 'error'];
    else if (name === 'OTEL_METRICS_EXPORTER' || name === 'OTEL_LOGS_EXPORTER' || name === 'OTEL_TRACES_EXPORTER') suggestions = ['otlp', 'prometheus', 'console', 'none'];
    else if (name === 'OTEL_EXPORTER_OTLP_PROTOCOL' || /_OTLP_.*_PROTOCOL$/.test(name)) suggestions = ['grpc', 'http/protobuf', 'http/json'];
    else if (name === 'CLAUDE_CODE_EFFORT_LEVEL') suggestions = ['low', 'medium', 'high', 'xhigh', 'max'];
    const projectLocalIgnored = projectLocalIgnoredExact.has(name) || projectLocalIgnoredPrefixes.some((p) => name.startsWith(p)) || projectLocalIgnoredPatterns.some((re) => re.test(name));
    const anyFileIgnored = anyFileIgnoredExact.has(name);
    const obj = {
      name,
      group,
      description,
      control: info.control,
      kind: info.kind,
      sensitive: info.sensitive || undefined,
      presenceOnly: info.presenceOnly || undefined,
      integer: info.integer || undefined,
      suggestions: suggestions || undefined,
      supplement: supplementGroup ? true : undefined,
      projectLocalIgnored: projectLocalIgnored || undefined,
      anyFileIgnored: anyFileIgnored || undefined,
      docUrl: `${DOCS_BASE}env-vars#variables`,
    };
    for (const k of Object.keys(obj)) if (obj[k] === undefined) delete obj[k];
    return obj;
  });

  const counts = {};
  for (const it of items) counts[it.group] = (counts[it.group] || 0) + 1;
  return {
    meta: { count: items.length, generatedAt: new Date().toISOString(), docsSha256: docsHash },
    groups: ENV_GROUPS.map((g) => ({ ...g, count: counts[g.id] || 0 })).filter((g) => g.count > 0),
    variables: items,
  };
}

/* ------------------------------------------------------------------ */
/* Hooks                                                               */
/* ------------------------------------------------------------------ */

function parseHooks() {
  const { region } = pageBounds('hooks');
  const i0 = region.findIndex((l) => l === '## Hook events');
  const iEnd = region.findIndex((l) => l === '## Prompt-based hooks');
  const evRegion = region.slice(i0, iEnd);
  const raw = [];
  let cur = null;
  for (const l of evRegion) {
    const m = l.match(/^### (.+)$/);
    if (m) {
      if (cur) raw.push(cur);
      cur = { name: m[1].trim(), body: [] };
      continue;
    }
    if (cur) cur.body.push(l);
  }
  if (cur) raw.push(cur);

  const matcherTable = {};
  for (const l of region.slice(0, 600)) {
    const m = l.match(/^\| (.*?) \| (.*?) \| (.*?) \|$/);
    if (m && /`/.test(m[1]) && !/^Event$/.test(m[1]) && !/^Matcher value$/.test(m[0])) {
      const names = [...m[1].matchAll(/`([^`]+)`/g)].map((x) => x[1]);
      for (const n of names) {
        if (/^[A-Z][A-Za-z]+$/.test(n)) matcherTable[n] = { what: cleanMd(m[2]), examples: m[3] };
      }
    }
  }

  const ALL5 = ['command', 'http', 'mcp_tool', 'prompt', 'agent'];
  const CORE3 = ['command', 'http', 'mcp_tool'];
  const onlyCommandHttpMcp = new Set(['ConfigChange', 'CwdChanged', 'DirectoryAdded', 'Elicitation', 'ElicitationResult', 'FileChanged', 'InstructionsLoaded', 'Interrupt', 'MessageDisplay', 'Notification', 'PostCompact', 'PostModelSwitch', 'PreCompact', 'PreModelSwitch', 'PreSkillShellCommand', 'SessionEnd', 'StopFailure', 'SubagentStart', 'WorktreeCreate', 'WorktreeRemove']);
  const all5Events = new Set(['PermissionDenied', 'PostToolBatch', 'PostToolUse', 'PostToolUseFailure', 'PreToolUse', 'Stop', 'SubagentStop', 'TaskCompleted', 'TaskCreated', 'TeammateIdle', 'UserPromptExpansion', 'UserPromptSubmit']);

  const groups = {
    SessionStart: 'session', Setup: 'session', SessionEnd: 'session', InstructionsLoaded: 'session',
    UserPromptSubmit: 'turn', UserPromptExpansion: 'turn', PreSkillShellCommand: 'turn', MessageDisplay: 'turn', Stop: 'turn', StopFailure: 'turn', Interrupt: 'turn',
    PreToolUse: 'tool', PermissionRequest: 'tool', PostToolUse: 'tool', PostToolUseFailure: 'tool', PostToolBatch: 'tool', PermissionDenied: 'tool',
    SubagentStart: 'agents', SubagentStop: 'agents', TaskCreated: 'agents', TaskCompleted: 'agents', TeammateIdle: 'agents', WorktreeCreate: 'agents', WorktreeRemove: 'agents', PreCompact: 'agents', PostCompact: 'agents',
    Notification: 'system', ConfigChange: 'system', CwdChanged: 'system', DirectoryAdded: 'system', FileChanged: 'system', PreModelSwitch: 'system', PostModelSwitch: 'system', Elicitation: 'system', ElicitationResult: 'system',
  };

  const items = raw.map(({ name, body }) => {
    const text = body.join('\n');
    const desc = cleanMd(body.find((l) => l.trim() && !l.startsWith('#')) || '');
    let mt = matcherTable[name] || { what: '无 matcher 支持', examples: 'always fires on every occurrence' };
    const supported = !/no matcher support/i.test(mt.what);
    let exampleValues = [];
    let what = cleanMd(mt.what);
    if (/same values as/i.test(mt.examples)) {
      const ref = mt.examples.match(/same values as `([^`]+)`/)?.[1];
      if (ref && matcherTable[ref]) {
        mt = { what: matcherTable[ref].what, examples: matcherTable[ref].examples };
        exampleValues = [...mt.examples.matchAll(/`([^`]+)`/g)].map((x) => x[1]).filter((v) => /^[A-Za-z0-9_.:*|/-]+$/.test(v) && !/^mcp__/.test(v) && !v.includes('\\'));
      }
    } else {
      exampleValues = [...mt.examples.matchAll(/`([^`]+)`/g)].map((x) => x[1]).filter((v) => /^[A-Za-z0-9_.:*|/-]+$/.test(v));
      if (/your .* (skill|command|agent|server)|names$/i.test(mt.examples)) exampleValues = [];
    }
    let handlerTypes;
    if (name === 'Setup') handlerTypes = ['command'];
    else if (name === 'SessionStart') handlerTypes = ['command', 'mcp_tool'];
    else if (name === 'PermissionRequest') handlerTypes = ['command', 'http', 'mcp_tool', 'prompt'];
    else if (all5Events.has(name)) handlerTypes = ALL5;
    else if (onlyCommandHttpMcp.has(name)) handlerTypes = CORE3;
    else handlerTypes = ALL5;

    const obj = {
      name,
      group: groups[name] || 'system',
      summary: desc.length > 280 ? desc.slice(0, 277).replace(/\s+\S*$/, '') + '…' : desc,
      description: desc,
      matcherSupported: supported,
      matcherFilters: supported ? what : null,
      matcherExamples: supported ? cleanMd(mt.examples) : null,
      matcherValues: supported ? unique(exampleValues) : [],
      handlerTypes,
      docUrl: `${DOCS_BASE}hooks#${name.toLowerCase()}`,
    };
    return obj;
  });

  // Some matcher cells are long prose; trim.
  return {
    meta: { count: items.length, generatedAt: new Date().toISOString(), docsSha256: docsHash },
    groups: [
      { id: 'session', label: '会话生命周期' },
      { id: 'turn', label: '对话轮次' },
      { id: 'tool', label: '工具调用' },
      { id: 'agents', label: '子代理、任务与压缩' },
      { id: 'system', label: '配置、环境与通知' },
    ],
    handlerTypes: [
      { id: 'command', label: 'Shell 命令', hint: '运行命令，从 stdin 读取 JSON；通过退出码和 stdout 交流结果。' },
      { id: 'http', label: 'HTTP 端点', hint: '把事件 JSON POST 到 URL，用响应体返回结果。' },
      { id: 'mcp_tool', label: 'MCP 工具', hint: '调用已配置 MCP 服务器上的工具。' },
      { id: 'prompt', label: 'LLM 提示', hint: '单轮模型判定，返回 { ok, reason } JSON。' },
      { id: 'agent', label: '子代理验证', hint: '启动可调用工具的验证子代理（实验性）。' },
    ],
    events: items,
  };
}

/* ------------------------------------------------------------------ */
/* Tools                                                               */
/* ------------------------------------------------------------------ */

function parseTools() {
  const { region } = pageBounds('tools-reference');
  const start = region.findIndex((l) => /^\| Tool \| Description \| Permission required \|$/.test(l));
  const tools = [];
  for (let i = start + 2; i < region.length; i++) {
    const l = region[i];
    if (!l.startsWith('|')) break;
    const m = l.match(/^\| `([^`]+)` \| (.*?) \| (.*?) \|$/);
    if (!m) continue;
    tools.push({ name: m[1], description: cleanMd(m[2]), permissionRequired: cleanMd(m[3]) });
  }
  // Union tool names referenced by the published JSON Schema permissionRule pattern.
  const schemaPattern = settingsSchema.$defs?.permissionRule?.pattern || '';
  const schemaNames = (schemaPattern.match(/\(([^()]+)\)\\?\(\?/)?.[1] || '').split('|').filter(Boolean);
  const known = new Set(tools.map((t) => t.name));
  for (const n of schemaNames) {
    if (!known.has(n) && /^[A-Za-z][A-Za-z0-9]*$/.test(n)) {
      tools.push({ name: n, description: '出现在官方 settings JSON Schema 的权限规则名单中（可能为旧版或兼容工具）。', permissionRequired: '未知', legacy: true });
      known.add(n);
    }
  }
  return {
    meta: { count: tools.length, generatedAt: new Date().toISOString(), docsSha256: docsHash },
    ruleFormats: [
      { tools: ['Bash', 'Monitor'], syntax: 'Bash(npm run *)', hint: '命令模式，* 匹配任意文本；尾部 " *" 也匹配裸命令。' },
      { tools: ['PowerShell'], syntax: 'PowerShell(Get-ChildItem *)', hint: '命令模式匹配。' },
      { tools: ['Read', 'Grep', 'Glob', 'LSP'], syntax: 'Read(~/secrets/**)', hint: '路径模式匹配，支持 gitignore 风格与 ~ 展开。' },
      { tools: ['Edit', 'Write', 'NotebookEdit'], syntax: 'Edit(/src/**)', hint: '路径模式匹配；Edit allow 也授予同路径读取。' },
      { tools: ['Skill'], syntax: 'Skill(deploy *)', hint: '技能名称匹配。' },
      { tools: ['Agent'], syntax: 'Agent(Explore)', hint: '子代理类型匹配。' },
      { tools: ['WebFetch'], syntax: 'WebFetch(domain:example.com)', hint: '域名匹配。' },
      { tools: ['WebSearch'], syntax: 'WebSearch', hint: '无说明符，按整个工具允许或拒绝。' },
    ],
    tools,
  };
}

/* ------------------------------------------------------------------ */
/* Keybindings                                                         */
/* ------------------------------------------------------------------ */

function parseKeybindings() {
  const { region } = pageBounds('keybindings');
  const contexts = [];
  {
    const start = region.findIndex((l) => l === '## Contexts');
    for (let i = start + 1; i < region.length; i++) {
      const l = region[i];
      if (l.startsWith('## ')) break;
      const m = l.match(/^\| `([^`]+)` \| (.*?) \|$/);
      if (m) contexts.push({ name: m[1], description: cleanMd(m[2]) });
    }
  }
  const actions = [];
  const seen = new Set();
  {
    const start = region.findIndex((l) => l === '## Available actions');
    const end = region.findIndex((l) => l === '## Keystroke syntax');
    let category = '';
    for (let i = start; i < end; i++) {
      const l = region[i];
      const h = l.match(/^### (.+)$/);
      if (h) { category = h[1].replace(/\s+actions$/i, '').trim(); continue; }
      if (!l.startsWith('|')) continue;
      const m = l.match(/^\| `([^`]+)` \| (.*?) \| (.*?) \|$/);
      if (m) {
        const id = m[1];
        if (seen.has(id)) continue;
        seen.add(id);
        actions.push({ id, category, default: cleanMd(m[2]), description: cleanMd(m[3]) });
      }
    }
  }
  // Add schema-only actions (newer or legacy) not listed in docs tables.
  const schemaActions = keybindingsSchema.$defs?.builtinAction?.enum || [];
  for (const id of schemaActions) {
    if (!seen.has(id)) {
      seen.add(id);
      actions.push({ id, category: '其他', default: '', description: '出现在官方 keybindings JSON Schema 中的动作。', schemaOnly: true });
    }
  }
  return {
    meta: {
      count: contexts.length,
      actionCount: actions.length,
      generatedAt: new Date().toISOString(),
      docsSha256: docsHash,
    },
    schemaUrl: 'https://www.schemastore.org/claude-code-keybindings.json',
    contexts,
    actions,
    modifiers: ['ctrl', 'control', 'shift', 'alt', 'opt', 'option', 'meta', 'cmd', 'command', 'super', 'win'],
    specialKeys: ['escape', 'esc', 'enter', 'return', 'tab', 'space', 'up', 'down', 'left', 'right', 'pageup', 'pagedown', 'home', 'end', 'backspace', 'delete', 'wheelup', 'wheeldown'],
  };
}

/* ------------------------------------------------------------------ */
/* MCP fields (UI metadata)                                            */
/* ------------------------------------------------------------------ */

const MCP_FIELDS = {
  docsUrl: `${DOCS_BASE}mcp`,
  namePattern: '^[A-Za-z0-9_-]+$',
  scopes: [
    { id: 'project', label: '项目共享', fileLabel: '.mcp.json', description: '随仓库提交，团队共享；首次使用需要在 Claude Code 中批准。', precedence: 2 },
    { id: 'user', label: '用户全局', fileLabel: '~/.claude.json · mcpServers', description: '仅自己可见，在所有项目中生效。', precedence: 3 },
    { id: 'local', label: '项目本地', fileLabel: '~/.claude.json · projects[项目].mcpServers', description: '仅当前项目可见，存储在用户目录的全局配置中。', precedence: 1 },
  ],
  transports: [
    {
      id: 'stdio', label: '本地进程 (stdio)', description: '在本机启动子进程，通过标准输入输出通信。',
      fields: [
        { name: 'command', label: '可执行命令', control: 'command', required: true, placeholder: 'npx' },
        { name: 'args', label: '参数列表', control: 'list', itemType: 'string', placeholder: '每行一个参数，例如 -y\\nairtable-mcp-server' },
        { name: 'env', label: '环境变量', control: 'map', placeholder: 'KEY=value 或每行一条' },
      ],
    },
    {
      id: 'http', label: '远程 HTTP', description: '现代远程 MCP 传输，支持 OAuth 与请求头。',
      fields: [
        { name: 'url', label: '服务器 URL', control: 'url', required: true, placeholder: 'https://mcp.example.com/mcp' },
      ],
      common: ['headers', 'headersHelper', 'oauth', 'timeout', 'alwaysLoad'],
    },
    {
      id: 'sse', label: '远程 SSE', description: '旧版 Server-Sent Events 传输，仍受支持。',
      fields: [
        { name: 'url', label: '服务器 URL', control: 'url', required: true, placeholder: 'https://api.example.com/sse' },
      ],
      common: ['headers', 'headersHelper', 'oauth', 'timeout', 'alwaysLoad'],
    },
    {
      id: 'ws', label: 'WebSocket', description: '持久双向连接；认证仅支持请求头，不支持 OAuth。',
      fields: [
        { name: 'url', label: 'WebSocket URL', control: 'url', required: true, placeholder: 'wss://mcp.example.com/socket' },
      ],
      common: ['headers', 'headersHelper', 'timeout', 'alwaysLoad'],
    },
  ],
  commonFields: {
    headers: { label: 'HTTP 请求头', control: 'map', placeholder: 'Authorization=Bearer ${TOKEN}' },
    headersHelper: { label: '动态请求头命令', control: 'command', placeholder: '/opt/bin/get-mcp-auth-headers.sh' },
    timeout: { label: '工具执行超时（毫秒，≥ 1000）', control: 'number', integer: true, minimum: 1000, placeholder: '600000' },
    alwaysLoad: { label: '始终加载该服务器的工具（跳过工具搜索延迟）', control: 'toggle' },
  },
  oauthFields: [
    { name: 'clientId', label: 'OAuth Client ID', control: 'text' },
    { name: 'callbackPort', label: '回调端口', control: 'number', integer: true, minimum: 1, maximum: 65535 },
    { name: 'authServerMetadataUrl', label: '授权服务器元数据 URL（https）', control: 'url', placeholder: 'https://auth.example.com/.well-known/openid-configuration' },
    { name: 'scopes', label: '限定 Scopes（空格分隔）', control: 'text', placeholder: 'channels:read chat:write' },
  ],
};

/* ------------------------------------------------------------------ */
/* Build & write                                                       */
/* ------------------------------------------------------------------ */

function main() {
  console.log('Reading docs:', docsFile);
  const settingsParsed = parseSettingsReference();
  const envCatalog = parseEnvVars();
  const hooksCatalog = parseHooks();
  const toolsCatalog = parseTools();
  const keybindingsCatalog = parseKeybindings();

  const topicsMap = new Map();
  for (const item of settingsParsed.entries) {
    if (!topicsMap.has(item.topic)) {
      const meta = Object.values(TOPIC_META).find((t) => t.id === item.topic) || { id: item.topic, label: item.topicName, blurb: '' };
      topicsMap.set(item.topic, {
        id: meta.id,
        name: item.topicName,
        label: meta.label,
        blurb: meta.blurb,
        description: settingsParsed.topicDescriptions[item.topicName] || '',
        count: 0,
      });
    }
    topicsMap.get(item.topic).count++;
  }

  const keys = {};
  const order = [];
  for (const item of settingsParsed.entries) {
    keys[item.key] = item;
    order.push(item.key);
  }

  const settingsCatalog = {
    meta: {
      source: 'https://code.claude.com/docs/llms-full.txt',
      reference: DOCS_REF_BASE,
      fetched: '2026-12-16',
      generatedAt: new Date().toISOString(),
      docsSha256: docsHash,
      count: order.length,
      topicCount: topicsMap.size,
      scopeLabels: { user: '用户', project: '共享项目', local: '项目本地', managed: '托管', global: '全局配置' },
    },
    topics: [...topicsMap.values()],
    order,
    keys,
    composite: COMPOSITE,
  };

  fs.writeFileSync(path.join(CATALOG_DIR, 'settings.json'), JSON.stringify(settingsCatalog, null, 1));
  fs.writeFileSync(path.join(CATALOG_DIR, 'env-vars.json'), JSON.stringify(envCatalog, null, 1));
  fs.writeFileSync(path.join(CATALOG_DIR, 'hooks.json'), JSON.stringify(hooksCatalog, null, 1));
  fs.writeFileSync(path.join(CATALOG_DIR, 'tools.json'), JSON.stringify(toolsCatalog, null, 1));
  fs.writeFileSync(path.join(CATALOG_DIR, 'keybindings.json'), JSON.stringify(keybindingsCatalog, null, 1));
  fs.writeFileSync(path.join(CATALOG_DIR, 'mcp-fields.json'), JSON.stringify(MCP_FIELDS, null, 1));
  fs.writeFileSync(path.join(CATALOG_DIR, 'meta.json'), JSON.stringify({
    source: settingsCatalog.meta.source,
    fetched: '2026-12-16',
    generatedAt: settingsCatalog.meta.generatedAt,
    docsSha256: docsHash,
    counts: {
      settings: order.length,
      topics: topicsMap.size,
      envVars: envCatalog.variables.length,
      hookEvents: hooksCatalog.events.length,
      tools: toolsCatalog.tools.length,
      keybindingContexts: keybindingsCatalog.contexts.length,
      keybindingActions: keybindingsCatalog.actions.length,
    },
  }, null, 1));

  // Summary report to catch parser regressions.
  console.log(JSON.stringify({
    settingsKeys: order.length,
    topics: topicsMap.size,
    envVars: envCatalog.variables.length,
    hookEvents: hooksCatalog.events.length,
    tools: toolsCatalog.tools.length,
    keybindingContexts: keybindingsCatalog.contexts.length,
    keybindingActions: keybindingsCatalog.actions.length,
  }, null, 2));
  const noExample = settingsParsed.entries.filter((e) => !e.example).map((e) => e.key);
  console.log('Settings without JSON example:', noExample.length, noExample.slice(0, 20).join(', '));
  const byKind = {};
  for (const e of settingsParsed.entries) byKind[e.control] = (byKind[e.control] || 0) + 1;
  console.log('Controls:', byKind);
}

main();
