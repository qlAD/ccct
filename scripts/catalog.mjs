// Offline regeneration:
//   node scripts/catalog.mjs .research/llms-full.txt .research/schema.json
// See data/SOURCES.md for upstream URLs and update instructions.
import fs from 'node:fs'
import { createHash } from 'node:crypto'

const [docsPath = '.research/llms-full.txt', schemaPath = '.research/schema.json'] = process.argv.slice(2)
const source = fs.readFileSync(docsPath, 'utf8').replace(/\r\n/g, '\n')
const schemaText = fs.readFileSync(schemaPath, 'utf8')
const schema = JSON.parse(schemaText, (key, value) =>
  ['examples', 'description', 'title', '$id', 'allowTrailingCommas'].includes(key) &&
  (typeof value === 'string' || Array.isArray(value) || typeof value === 'boolean')
    ? undefined
    : value,
)
const docs = 'https://code.claude.com/docs/en/'
const ref = docs + 'settings-reference'
const bySection = (source, first, last) => {
  const i = source.indexOf(first)
  const j = source.indexOf(last, i + first.length)
  if (i < 0 || j < 0) throw new Error('Missing documentation section ' + first)
  return source.slice(i, j)
}
const section = bySection(source, 'Source: ' + ref + '\n', '\n## See also')
const index = bySection(section, '## Settings index', '\n## Model and responses')
const details = Object.fromEntries(
  [...section.matchAll(/^### `([^`]+)`(.*?)(?=^### |^## |(?![\s\S]))/gms)].map((m) => [m[1], m[2]]),
)
const variables = bySection(
  bySection(source, 'Source: ' + docs + 'env-vars\n', '\n## See also'),
  '\n## Variables\n',
  '\n## What the subprocess',
)
const hookSection = bySection(source, '\n### SessionStart\n', '\n### ElicitationResult\n')
const hooks = [...hookSection.matchAll(/^### (\w+)$/gm)].map((m) => m[1]).concat('ElicitationResult')
const categories = {
  'Model and responses': 'model',
  'Agents, sessions, and worktrees': 'agents',
  'Remote, desktop, and notifications': 'remote',
  MCP: 'mcp',
  'Authentication and providers': 'auth',
  'Plugins and skills': 'plugins',
  'Hooks and automation': 'hooks',
  'Permission settings': 'permissions',
  'Interface and terminal': 'interface',
  'Git and attribution': 'git',
  'Privacy and telemetry': 'privacy',
  'Memory and context': 'memory',
  'Global config settings': 'global',
  'Updates and versioning': 'updates',
  Tools: 'tools',
  'Enterprise and managed settings': 'enterprise',
  'Sandbox settings': 'sandbox',
}
const scopeMap = {
  'Any file': ['user', 'project', 'local', 'managed'],
  Managed: ['managed'],
  'User or managed': ['user', 'managed'],
  'Global config': ['global'],
  'User, local, or managed': ['user', 'local', 'managed'],
  User: ['user'],
}
const fieldInfo = (path) =>
  Object.fromEntries(
    fs
      .readFileSync(path, 'utf8')
      .trim()
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => {
        const [key, ...rest] = line.split(' ')
        return [key, rest.join(' ')]
      }),
  )
const strings = fieldInfo('scripts/catalog.zh.txt')
const envStrings = fieldInfo('scripts/catalog.env.zh.txt')
for (const family of ['Fable', 'Haiku', 'Opus', 'Sonnet']) {
  const prefix = 'ANTHROPIC_DEFAULT_' + family.toUpperCase() + '_MODEL'
  envStrings[prefix] = family + ' 默认模型 ID'
  envStrings[prefix + '_NAME'] = family + ' 模型显示名称'
  envStrings[prefix + '_DESCRIPTION'] = family + ' 模型说明'
  envStrings[prefix + '_SUPPORTED_CAPABILITIES'] = family + ' 模型支持的功能'
}
const array = (items, minItems) => ({ type: 'array', items, minItems })
const string = { type: 'string' }
const text = { type: 'string', minLength: 1 }
const bool = { type: 'boolean' }
const port = { type: 'integer', minimum: 1, maximum: 65535 }
const object = (properties, required) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})
const map = (additionalProperties) => ({ type: 'object', additionalProperties })
const choice = (...values) => ({ type: 'string', enum: values })
const options = (key) => choice(...[...details[key].matchAll(/^  \* `"([^"]+)"`/gm)].map((m) => m[1]))
const uuid = { type: 'string', format: 'uuid' }
const ids = { anyOf: [uuid, array(uuid, 1)] }
const effort = choice('low', 'medium', 'high', 'xhigh')
const maxEffort = choice(...effort.enum, 'max')
const windowSize = { type: 'integer', minimum: 100000 }
const rate = { type: 'number', minimum: 0, maximum: 10000 }
const pluginId = { type: 'string', pattern: '^[^@\\s]+@[^@\\s]+$' }
const web = { type: 'string', format: 'uri', pattern: '^https?://' }
const https = { ...web, pattern: '^https://' }
const sig = choice('deny', 'passthrough')
const maskFields = {
  mode: choice('deny', 'mask'),
  extract: text,
  onExtractNoMatch: choice('warn', 'deny', 'error'),
  decode: choice('jwt'),
  maskClaims: array(text, 1),
  injectHosts: array(text),
}
const p = schema.properties
schema.additionalProperties = false
schema.$defs.permissionRule = { type: 'string', minLength: 1 }
p.hooks.properties = Object.fromEntries(
  hooks.map((k) => [k, p.hooks.properties[k] || p.hooks.properties.PreToolUse]),
)
for (const hook of schema.$defs.hookCommand.anyOf) {
  if (hook.properties.url) hook.properties.url = web
}
schema.$defs.hookMatcher.properties.hooks.minItems = 1
const envOptions = Object.fromEntries(
  Object.entries(p.env.properties)
    .filter(([, s]) => s.enum)
    .map(([key, s]) => [key, choice(...s.enum)]),
)
p.env = { ...map(string), propertyNames: { pattern: '^[A-Za-z_][A-Za-z0-9_]*$' }, properties: envOptions }
Object.assign(p, {
  allowedProviders: array(options('allowedProviders')),
  allowedAdminConsoleOrgUUIDs: ids,
  allowedChannelPlugins: array({ anyOf: [p.allowedChannelPlugins.items, pluginId] }),
  forceLoginOrgUUID: ids,
  appendPlugins: array(pluginId),
  prependPlugins: array(pluginId),
  attributionProjectPolicy: object({ default: text }, ['default']),
  autoCompactWindow: windowSize,
  bashOutputMaxChars: { type: 'integer', minimum: 1 },
  browserExternalPageTools: choice('disabled', 'disable'),
  customHeadersHelper: text,
  desktopSessionCleanupPeriodDays: { type: 'integer', minimum: 0 },
  dialogExpiry: choice('60s', '5m', '10m', 'never'),
  enabledPlugins: map(bool),
  feedbackDrafts: choice('notify', 'quiet', 'off'),
  forceLoginGatewayUrl: web,
  gatewayInternalNetworks: { ...array(text), maxItems: 4 },
  inferenceIdpOidc: object(
    {
      clientId: text,
      issuer: https,
      authorizationUrl: https,
      tokenUrl: https,
      bearerTokenType: choice('id_token', 'access_token'),
      scopes: text,
      appendOfflineAccess: bool,
      resource: string,
      redirectHost: string,
      redirectPort: port,
    },
    ['clientId'],
  ),
  keybindingFlavor: choice('classic', 'readline'),
  language: text,
  model: text,
  managedMcpServers: map(
    object(
      {
        type: choice('http', 'sse', 'streamable-http'),
        url: https,
        headers: map(string),
        oauth: object({ clientId: string, callbackPort: port, authServerMetadataUrl: https, scopes: string }),
        timeout: { type: 'number', exclusiveMinimum: 0 },
        alwaysLoad: bool,
        bareElicitationCapability: bool,
      },
      ['type', 'url'],
    ),
  ),
  maxEffortLevel: maxEffort,
  maxProseWidth: { type: 'integer', minimum: 40 },
  modelPicker: object(
    {
      options: array(object({ model: text, label: string, description: string, behavesAs: text }, ['model'])),
      replaceBuiltInOptions: bool,
    },
    ['options'],
  ),
  modelPricing: object({
    multiplier: { type: 'number', exclusiveMinimum: 0, maximum: 10 },
    overrides: map(
      object({ input: rate, output: rate, cacheRead: rate, cacheWrite: rate }, [
        'input',
        'output',
        'cacheRead',
        'cacheWrite',
      ]),
    ),
  }),
  modelSettings: map(
    object({
      effortLevel: effort,
      maxEffortLevel: maxEffort,
      autoCompactWindow: { anyOf: [windowSize, choice('auto')] },
    }),
  ),
  remote: object({ defaultEnvironmentId: text }),
  spellcheck: object({
    enabled: bool,
    checker: choice('aspell', 'hunspell', 'ispell', 'auto'),
    language: text,
    color: text,
  }),
  sshHostCommands: array(
    object({ id: text, name: text, command: text, sshIdentityFile: text, startDirectory: text }, [
      'id',
      'name',
      'command',
    ]),
  ),
  spinnerTipsOverride: object({
    label: string,
    tipsFile: text,
    excludeDefault: bool,
    tips: array({
      anyOf: [
        text,
        object(
          {
            id: { type: 'string', pattern: '^[a-zA-Z0-9._-]{1,64}$' },
            text: { ...text, maxLength: 500 },
            cooldownSessions: { type: 'integer', minimum: 0, maximum: 1000 },
            priority: { type: 'integer', minimum: -10, maximum: 10 },
          },
          ['id', 'text'],
        ),
      ],
    }),
  }),
  taskOutputMaxChars: { type: 'integer' },
  timeFormat: { ...string, examples: ['auto', '12-hour', '24-hour', '24-hour-utc', '%H:%M'] },
})
for (const k of [
  'availableModelsMatch',
  'crossSessionInbound',
  'desktopMcpServersListScope',
  'managedSourcesBehavior',
  'promptCacheTtl',
  'subagentPromptCacheTtl',
]) {
  p[k] = options(k)
  if (!p[k].enum.length) throw new Error('No options for ' + k)
}
p.permissions.properties.defaultMode = options('permissions.defaultMode')
p.vimInsertModeRemaps.additionalProperties = choice('<Esc>')
p.sshConfigs.items.properties.sshPort = port
p.policyHelper.properties.timeoutMs.minimum = 1000
p.statusLine.properties.command = text
p.fileSuggestion.properties.command = text
p.managedMcpServers.propertyNames = { pattern: '^[A-Za-z0-9_-]+$' }
for (const k of ['allowedMcpServers', 'deniedMcpServers']) {
  for (const { properties } of p[k].items.anyOf) {
    if (properties.serverCommand) properties.serverCommand = array(string, 1)
    if (properties.serverUrl) properties.serverUrl = text
  }
}
const sandbox = p.sandbox.properties
Object.assign(sandbox.credentials.properties, {
  files: array(object({ path: text, ...maskFields, maskDuplicates: bool }, ['path', 'mode'])),
  envVars: array(object({ name: text, ...maskFields }, ['name', 'mode'])),
  preset: choice('standard', 'none'),
  sigv4: object({ streaming: sig, presigned: sig, sigv4a: sig }),
  awsPairs: array(
    object({ accessKeyIdVar: text, secretAccessKeyVar: text, sessionTokenVar: text }, [
      'accessKeyIdVar',
      'secretAccessKeyVar',
    ]),
  ),
})
Object.assign(sandbox.network.properties, { httpProxyPort: port, socksProxyPort: port })
function infer(key) {
  const type = details[key].match(/^\* \*\*Type\*\*: (.*)/m)?.[1] || ''
  if (/^Boolean/.test(type)) return { ...bool }
  if (/^string/.test(type)) return { ...string }
  if (/^array of (strings|model aliases)/.test(type)) return array(text)
  throw new Error('Missing field schema for ' + key)
}
const examples = (key, content) => {
  // The docs deliberately show a non-routable block that /login rejects.
  // Do not suggest a real public network for a site-specific setting.
  if (key === 'gatewayInternalNetworks') return []
  if (key === 'forceLoginOrgUUID' || key === 'allowedAdminConsoleOrgUUIDs')
    return ['00000000-0000-4000-8000-000000000000']
  if (key.startsWith('strictPluginOnlyCustomization.')) return key.split('.')[1]
  for (const m of content.matchAll(/^\x60\x60\x60json.*?\n([\s\S]*?)\x60\x60\x60/gm)) {
    let obj
    try {
      obj = JSON.parse(m[1])
    } catch {
      continue
    }
    const result = key.split('.').reduce((obj, k) => obj?.[k], obj)
    if (result !== undefined) return result
  }
}
const entries = []
for (const [, key, anchor, topic, scope] of index.matchAll(
  /^\| \[`([^`]+)`\]\(#([^)]*)\) \| .*? \| (.*?) \| (.*?) \|$/gm,
)) {
  const content = details[key]
  if (!content || !categories[topic] || !scopeMap[scope]) throw new Error('Could not parse ' + key)
  const parts = key.split('.')
  const field = parts.pop()
  const parent = parts.reduce((parent, k) => parent[k].properties, p)
  if (parent) parent[field] ??= infer(key)
  const raw = content.match(/^\* \*\*Default\*\*: (.*)/m)?.[1] || ''
  const def = raw.match(/^`"?([^"`]+)"?`/)?.[1]
  const defaultText = def ?? (/^not locked/.test(raw) ? '未锁定' : '未设置')
  if (parent?.[field].type === 'boolean') {
    const enabled = [
      'alwaysThinkingEnabled',
      'switchModelsOnFlag',
      'syncClaudeAiSkills',
      'syncClaudeAiPlugins',
      'awaySummaryEnabled',
    ]
    if (def === 'true' || def === 'false') parent[field] = { ...parent[field], default: def === 'true' }
    else if (enabled.includes(key)) parent[field] = { ...parent[field], default: true }
  }
  const [title, description] = (strings[key] || key + '|' + key).split('|')
  const deprecated = /^(Removed|Deprecated)/.test(
    index
      .split('\n')
      .find((x) => x.startsWith('| [`' + key + '`]'))
      .split(' | ')[1] || '',
  )
  entries.push({
    key,
    title,
    description,
    category: key === 'env' ? 'env' : categories[topic],
    scopes: scopeMap[scope],
    defaultText,
    example: examples(key, content),
    url: ref + '#' + anchor,
    deprecated,
  })
}
if (Object.keys(details).length !== entries.length)
  throw new Error('Settings index and details are out of sync')
if (entries.some((x) => x.title === x.key)) throw new Error('Missing translations in scripts/catalog.zh.txt')
p.attribution = { anyOf: [p.attribution, { type: 'boolean', const: false }] }
const envVars = [...variables.matchAll(/^\| `([A-Za-z0-9_]+)` \| (.*) \|$/gm)].map(([, key, info]) => {
  const shorthand = key.replace(/^CLAUDE_CODE_/, '')
  const description = key.startsWith('VERTEX_REGION_CLAUDE_')
    ? 'Vertex AI 中 ' + key.slice('VERTEX_REGION_'.length).replaceAll('_', ' ') + ' 的部署区域'
    : envStrings[shorthand]
  if (!description) throw new Error('Missing translation for ' + key)
  return {
    key,
    description,
    url: docs + 'env-vars#variables',
    deprecated: /^(Removed|Deprecated)/.test(info),
  }
})
if (!envVars.length || new Set(envVars.map((x) => x.key)).size !== envVars.length)
  throw new Error('Environment parsing failed')
const hash = (text) => createHash('sha256').update(text).digest('hex')
const coverage = {
  sources: [
    { url: ref, hash: hash(section) },
    { url: docs + 'env-vars', hash: hash(variables) },
    { url: 'https://json.schemastore.org/claude-code-settings.json', hash: hash(schemaText) },
  ],
  settings: entries.length,
  topLevel: entries.filter((x) => !x.key.includes('.')).length,
  global: entries.filter((x) => x.category === 'global').length,
  env: envVars.length,
  hooks: hooks.length,
}
console.log(coverage)
fs.mkdirSync('data', { recursive: true })
for (const [name, data] of Object.entries({ entries, envVars, schema, coverage })) {
  fs.writeFileSync('data/' + name + '.json', JSON.stringify(data, null, 2) + '\n')
}
