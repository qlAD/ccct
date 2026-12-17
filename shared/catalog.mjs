import records from '../data/entries.json' with { type: 'json' }
import environment from '../data/envVars.json' with { type: 'json' }
import documentSchema from '../data/schema.json' with { type: 'json' }
import manifest from '../data/coverage.json' with { type: 'json' }

export const categories = {
  model: '模型与响应',
  permissions: '权限控制',
  sandbox: '沙箱',
  memory: '记忆与上下文',
  interface: '界面与终端',
  git: 'Git 与署名',
  hooks: '钩子与自动化',
  plugins: '插件与技能',
  mcp: 'MCP 服务',
  agents: '智能体与会话',
  remote: '远程与通知',
  auth: '身份验证与服务商',
  updates: '版本与更新',
  tools: '工具',
  privacy: '隐私与遥测',
  enterprise: '组织策略',
  global: '全局配置',
  env: '环境变量',
}
export const schema = documentSchema
export const envVars = environment
export const coverage = manifest

export function resolveSchema(node) {
  if (!node?.$ref) return node || {}
  const key = node.$ref.split('/').at(-1)
  return Object.hasOwn(schema.$defs, key) ? schema.$defs[key] : {}
}

export const entries = records.map((record) => {
  const parts = record.key.split('.')
  // These four index entries refer to members of an array, not literal subkeys.
  const field = parts.reduce((parent, key) => {
    const s = resolveSchema(parent)
    return (s.properties ?? s.anyOf?.find((sub) => sub.properties)?.properties)?.[key]
  }, schema) ?? { type: 'string', const: parts.at(-1) }
  return { ...record, schema: field }
})
export const globalKeys = entries.filter((x) => x.category === 'global').map((x) => x.key)
const directory = new Map(entries.map((x) => [x.key, x]))
const scopeNames = { user: '用户', project: '项目', local: '本地', managed: '组织托管', global: '全局配置' }
const names = {
  string: '字符串',
  number: '数字',
  integer: '整数',
  boolean: '布尔值',
  object: '对象',
  array: '数组',
  null: 'null',
}
const matches = (val, type) => {
  if (type === 'array') return Array.isArray(val)
  if (type === 'object') return val !== null && typeof val === 'object' && !Array.isArray(val)
  if (type === 'integer') return Number.isInteger(val)
  if (type === 'number') return Number.isFinite(val)
  if (type === 'null') return val === null
  return typeof val === type
}
const join = (path, key) => (path ? path + '.' + key : String(key))
const has = (obj, k) => obj != null && Object.hasOwn(obj, k)
const issue = (path, message, level = 'error') => ({ level, path, message })
const warning = (path, message) => issue(path, message, 'warning')

// Interpret the structural keywords in the bundled schema without code generation,
// eval or fetching schemas named in imported settings. All validation is read-only.
function verify(input, node, path, out) {
  const s = resolveSchema(node)
  const fail = (message, at = path) => out.push(issue(at, message))
  const union = s.anyOf ?? s.oneOf
  if (union) {
    const candidates = union
      .map((part) => {
        const notes = []
        verify(input, part, path, notes)
        const match = ['type', 'source'].some(
          (k) => has(input, k) && part.properties?.[k]?.const === input[k],
        )
        return {
          notes,
          match,
          part,
          fits: matches(input, part.type),
          errors: notes.filter((x) => x.level === 'error').length,
        }
      })
      .sort(
        (a, b) =>
          Number(b.match) - Number(a.match) ||
          Number(b.fits) - Number(a.fits) ||
          a.errors - b.errors ||
          a.notes.length - b.notes.length,
      )
    const best = candidates[0]
    if (
      best.errors &&
      !best.match &&
      candidates.every((x) => x.part.type === 'object') &&
      matches(input, 'object')
    ) {
      for (const prop of ['type', 'source']) {
        const values = union.map((x) => x.properties?.[prop]?.const)
        if (values.every(Boolean)) return fail('请选择 ' + values.join(' / '), join(path, prop))
      }
    }
    if (best.errors && union.every((x) => x.type && !matches(input, x.type))) {
      return fail('应为' + [...new Set(union.map((x) => names[x.type]))].join('或'))
    }
    if (s.oneOf && candidates.filter((x) => !x.errors).length > 1) return fail('请只保留一种配置形式')
    out.push(...best.notes)
    return
  }
  const types = [s.type].flat()
  if (s.type && !types.some((k) => matches(input, k)))
    return fail('应为' + types.map((k) => names[k]).join('或'))
  if (s.enum && !s.enum.includes(input)) {
    if (path.startsWith('env.')) {
      const onOff = s.enum.every((v) => /^(1|0|true|false)$/i.test(v))
      if (input && (!onOff || !/^(1|0|true|false|yes|no|on|off)$/i.test(input)))
        out.push(warning(path, '建议值为 ' + s.enum.join(' / ') + '，其他值请参照文档确认'))
      return
    }
    return fail('可选值为 ' + s.enum.join(' / '))
  }
  if (has(s, 'const') && input !== s.const) return fail('必须为 ' + JSON.stringify(s.const))
  if (typeof input === 'string') {
    if (s.minLength && input.length < s.minLength) fail('请填写非空内容')
    if (s.maxLength && input.length > s.maxLength) fail('最多填写 ' + s.maxLength + ' 个字符')
    if (s.pattern && !new RegExp(s.pattern, 'u').test(input)) {
      fail(
        s.pattern === '^https://'
          ? '请填写 HTTPS 地址'
          : s.pattern === '^https?://'
            ? '请填写 HTTP 或 HTTPS 地址'
            : '格式不符合要求 ' + s.pattern,
      )
    }
    if (s.format === 'uri') {
      try {
        new URL(input)
      } catch {
        fail('请输入完整的 URL')
      }
    }
    if (s.format === 'uuid' && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input))
      fail('请输入标准 UUID')
  }
  if (typeof input === 'number') {
    if (input < s.minimum) fail('最小值为 ' + s.minimum)
    if (input > s.maximum) fail('最大值为 ' + s.maximum)
    if (input <= s.exclusiveMinimum) fail('必须大于 ' + s.exclusiveMinimum)
  }
  if (Array.isArray(input)) {
    if (input.length < s.minItems) fail('至少需要 ' + s.minItems + ' 项')
    if (input.length > s.maxItems) fail('最多可填 ' + s.maxItems + ' 项')
    const seen = new Set()
    input.forEach((v, i) => {
      const child = join(path, i)
      if (s.uniqueItems) {
        if (seen.has(v)) out.push(warning(child, '此项重复，可删除'))
        seen.add(v)
      }
      if (s.items) verify(v, s.items, child, out)
    })
  } else if (matches(input, 'object')) {
    for (const key of s.required || []) {
      if (!has(input, key)) fail('缺少必填项 ' + key, join(path, key))
    }
    for (const [key, value] of Object.entries(input)) {
      const child = join(path, key)
      if (s.propertyNames) verify(key, s.propertyNames, child, out)
      if (has(s.properties, key)) verify(value, s.properties[key], child, out)
      else if (s.additionalProperties === false) {
        if (path === 'hooks') fail('未知的钩子事件，请检查名称和大小写', child)
        else out.push(warning(child, '未收录的配置项，将保留原值，请核对 Claude Code 版本'))
      } else if (typeof s.additionalProperties === 'object') verify(value, s.additionalProperties, child, out)
    }
  }
}

export function validate(config, scope = 'user') {
  const out = []
  verify(config, schema, '', out)
  if (!matches(config, 'object')) return out
  const warn = (path, message) => out.push(warning(path, message))
  const fail = (path, message) => out.push(issue(path, message))
  for (const [key, entry] of directory) {
    const value = key.split('.').reduce((obj, part) => (has(obj, part) ? obj[part] : undefined), config)
    if (value === undefined) continue
    if (!entry.scopes.includes(scope)) {
      const note = '仅适用于' + entry.scopes.map((s) => scopeNames[s]).join('、') + '，在这里不会生效'
      if (scope === 'global' || entry.category === 'global') fail(key, note)
      else warn(key, note)
    }
    if (entry.deprecated) warn(key, '此设置已弃用或移除，请查阅文档确认替代方式')
  }
  if (scope === 'global') {
    for (const key of Object.keys(config)) if (!directory.has(key)) fail(key, '只可编辑文档列出的全局偏好')
  }
  validateBehavior(config, scope, fail, warn)
  return out
}

const permissionSyntax = /^(?:[A-Za-z][\w.-]*|mcp__[\w.*-]+)(?:\((?!\s*\)$)[^\n\r]+\))?$/
export const ifEvents = new Set([
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
  'PermissionDenied',
  'PreSkillShellCommand',
])
const list = (value) => (Array.isArray(value) ? value : [])
const pairs = (obj) => (matches(obj, 'object') ? Object.entries(obj) : [])
const patternOK = (raw) => {
  try {
    new RegExp(raw)
    return true
  } catch {
    return false
  }
}

function validatePermissions(p, project, fail, warn) {
  const rules = new Map()
  for (const kind of ['deny', 'ask', 'allow']) {
    list(p[kind]).forEach((rule, i) => {
      if (typeof rule !== 'string' || !rule) return
      const at = 'permissions.' + kind + '.' + i
      if (!permissionSyntax.test(rule)) {
        fail(at, '请使用工具名或 Tool(匹配条件)，例如 Read(./src/**)')
      } else if (
        kind === 'allow' &&
        rule.startsWith('mcp__') &&
        (rule.includes('(') || rule.split('__')[1].includes('*'))
      ) {
        warn(at, 'MCP 允许规则不支持参数条件，通配符只能出现在工具名中')
      } else if (rules.has(rule) && rules.get(rule) !== kind) {
        warn(at, '同一条规则还出现在 ' + rules.get(rule) + ' 中，将优先使用 ' + rules.get(rule))
      } else if (kind === 'allow' && /^(Bash|PowerShell|Write|Edit|Read)(\(\*\))?$/.test(rule)) {
        warn(at, '这条规则会自动批准整类操作，请确认访问范围')
      }
      if (!rules.has(rule)) rules.set(rule, kind)
    })
  }
  if (project && ['auto', 'bypassPermissions'].includes(p.defaultMode)) {
    warn('permissions.defaultMode', '该模式从项目或本地设置中读取时不生效')
  } else if (p.defaultMode === 'bypassPermissions') {
    warn('permissions.defaultMode', '此模式会跳过常规权限确认，请仅在隔离环境下使用')
  }
  if (p.defaultMode === 'bypassPermissions' && p.disableBypassPermissionsMode === 'disable') {
    fail('permissions.defaultMode', '已禁止跳过权限检查，请选择其他默认模式')
  }
}

const nonMatchingEvents = new Set([
  'CwdChanged',
  'UserPromptSubmit',
  'PostToolBatch',
  'Stop',
  'TeammateIdle',
  'TaskCreated',
  'TaskCompleted',
  'WorktreeCreate',
  'WorktreeRemove',
  'MessageDisplay',
])
const modelHookEvents = new Set([
  'PermissionDenied',
  'PostToolBatch',
  'PostToolUse',
  'PostToolUseFailure',
  'PreToolUse',
  'Stop',
  'SubagentStop',
  'TaskCompleted',
  'TaskCreated',
  'TeammateIdle',
  'UserPromptExpansion',
  'UserPromptSubmit',
])
function validateHooks(config, fail, warn) {
  if (config.disableAllHooks && (config.hooks || config.statusLine || config.fileSuggestion)) {
    warn('disableAllHooks', '此设置也会关闭钩子、自定义状态栏和文件补全命令')
  }
  for (const [event, groups] of pairs(config.hooks)) {
    list(groups).forEach((group, i) => {
      const path = 'hooks.' + event + '.' + i
      const matcherValue = group?.matcher
      if (event === 'FileChanged') {
        if (typeof matcherValue !== 'string' || !matcherValue.trim())
          fail(path + '.matcher', '文件变更事件需要指定要监听的文件名')
      } else if (matcherValue && nonMatchingEvents.has(event)) {
        warn(path + '.matcher', '此事件不支持匹配条件，Claude Code 会忽略 matcher')
      } else if (
        typeof matcherValue === 'string' &&
        matcherValue !== '*' &&
        !patternOK(matcherValue)
      ) {
        fail(path + '.matcher', '无效的事件匹配表达式')
      }
      list(group?.hooks).forEach((hook, j) => {
        const at = path + '.hooks.' + j
        if (
          (event === 'Setup' && hook?.type !== 'command') ||
          (event === 'SessionStart' && !['command', 'mcp_tool'].includes(hook?.type)) ||
          (['agent', 'prompt'].includes(hook?.type) &&
            !modelHookEvents.has(event) &&
            !(event === 'PermissionRequest' && hook.type === 'prompt'))
        ) {
          warn(at + '.type', '此事件不支持当前钩子类型，运行时将跳过')
        }
        if (event === 'SessionStart' && hook?.type === 'mcp_tool') {
          warn(at + '.type', '启动时 MCP 尚未连接，只有之后重新触发的会话开始事件可用')
        }
        if (typeof hook?.if === 'string') {
          if (!permissionSyntax.test(hook.if)) fail(at + '.if', '钩子条件必须是一条工具权限规则')
          if (!ifEvents.has(event)) warn(at + '.if', '此事件不支持 if 条件，设置后钩子不会运行')
        }
        if (hook?.args && hook.shell) warn(at + '.shell', '指定 args 后，shell 不会生效')
        if (event === 'Interrupt') {
          for (const key of ['async', 'asyncRewake']) {
            if (hook?.[key] !== undefined)
              warn(at + '.' + key, 'Interrupt 事件不支持后台运行设置，将被忽略')
          }
        }
      })
    })
  }
  list(config.footerLinksRegexes).forEach((entry, i) => {
    if (typeof entry?.pattern === 'string' && !patternOK(entry.pattern))
      fail('footerLinksRegexes.' + i + '.pattern', '无效的正则表达式')
  })
}

const hostOnly =
  /^(?:CLAUDE_CODE_(?:REMOTE|ACCOUNT_UUID|MESSAGING_(?:SOCKET|TOKEN)|PROJECT_DIR_NAME|RESTRICTED|ATTRIBUTION_PROJECT|AUTO_BACKGROUND_WORKER_CHECKIN_SECONDS|BRIDGE_SESSION_ID|CHILD_SESSION|CONNECT_TIMEOUT_MS|ENABLE_AUTO_MODE|ENABLE_OPUS_4_7_FAST_MODE|MAX_SUBAGENTS_PER_SESSION|OPUS_4_6_FAST_MODE_OVERRIDE|REMOTE_SESSION_ID|SESSION_ID|DISABLE_(?:POWERSHELL_CMD_RM_DENY|DANGEROUS_RM_TIMEOUT|SUBSTITUTION_RM_PROMPT|INLINE_SHELL_RM_PROMPT|MOUNTED_DRIVE_RM_PROMPT|ULTRAREVIEW_TRUST_CHECK|UNCHECKED_ACTIONS_ERROR)|STRICT_INLINE_SHELL_RM_PROMPT|EVEN_MORE_DANGEROUSLY_SKIP_PERMISSIONS|WARN_(?:DISK|MEMORY)_FREE_GIB)|CLAUDECODE|CLAUDE_EFFORT|CLAUDE_JOB_DIR|CLAUDE_PID|CLAUDE_SUBAGENT_BG_SHELL_MAX_MS|TASK_MAX_OUTPUT_LENGTH)$/
const nonProject =
  /^(CLAUDE_CONFIG_DIR|CLAUDE_AX_.*|HOME|TMPDIR|TMP|TEMP|XDG_.*|SYSTEMROOT|COMSPEC|PROGRAMDATA|LOCALAPPDATA|PATHEXT|PSMODULEPATH|PROGRAMFILES.*|ENABLE_BETA_TRACING_DETAILED|BETA_TRACING_ENDPOINT|ENABLE_ENHANCED_TELEMETRY_BETA|CLAUDE_CODE_(TMPDIR|ENABLE_TELEMETRY|ENHANCED_TELEMETRY_BETA|PROCESS_WRAPPER|SYNC_SKILLS|SYNC_PLUGINS|PLUGIN_CACHE_DIR|PLUGIN_SEED_DIR|OAUTH_(TOKEN|REFRESH_TOKEN|SCOPES)|USER_DIALOG_TIMEOUT_MS|DISABLE_ATTACHMENTS|DISABLE_FILE_MENTIONS|EXPERIMENTAL_CODE_MODE)|OTEL_(EXPORTER_OTLP_.*(ENDPOINT|HEADERS|PROTOCOL|CERTIFICATE|CLIENT_KEY|INSECURE)|EXPORTER_PROMETHEUS_(HOST|PORT)|LOG_(RAW_API_BODIES|USER_PROMPTS|ASSISTANT_RESPONSES|TOOL_CONTENT|TOOL_DETAILS)|(LOGS|METRICS|TRACES)_EXPORTER|RESOURCE_INCLUDE_HOST))$/
const deprecatedEnv = new Set(envVars.filter((x) => x.deprecated).map((x) => x.key))
export const isHostOnlyEnv = (key) => hostOnly.test(key)
export const isNonProjectEnv = (key) => nonProject.test(key.toUpperCase())
export const isReadOnlyEnv = (key) => deprecatedEnv.has(key) || isHostOnlyEnv(key)
export const envIgnoredInProject = (key, value) =>
  (/^OTEL_(LOGS|METRICS|TRACES)_EXPORTER$/.test(key) && value === 'none') ||
  (/^OTEL_LOG_(USER_PROMPTS|TOOL_CONTENT|TOOL_DETAILS)$/.test(key) && /^(0|off|false|no)$/i.test(value))
function validateEnvironment(env, project, warn) {
  for (const [key, value] of pairs(env)) {
    const at = 'env.' + key
    if (typeof value !== 'string') continue
    if (deprecatedEnv.has(key)) warn(at, '此环境变量已弃用或移除')
    if (hostOnly.test(key)) warn(at, '此变量由启动环境提供，写在设置文件中会被忽略')
    else if (project && nonProject.test(key.toUpperCase())) {
      if (!envIgnoredInProject(key, value))
        warn(at, '项目和本地配置中不支持该值，请使用用户设置或启动环境')
    }
    if (value && /(?:TOKEN|PASSWORD|PASSPHRASE|SECRET|API_KEY|PRIVATE_KEY)$/i.test(key)) {
      warn(at, '疑似凭证会以明文保存，请勿提交到共享仓库或公开导出文件')
    }
    if (
      /^(CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC|DISABLE_TELEMETRY|DISABLE_ERROR_REPORTING|CLAUDE_CODE_TMUX_TRUECOLOR)$/.test(
        key,
      ) &&
      /^(0|off|false|no)$/i.test(value)
    ) {
      warn(at, '任何非空值都会启用此变量，请删除或设为空字符串来关闭')
    }
  }
}
function validateMcp(config, fail, warn) {
  for (const field of ['allowedMcpServers', 'deniedMcpServers']) {
    list(config[field]).forEach((entry, i) => {
      if (pairs(entry).length !== 1)
        fail(field + '.' + i, '每条规则只能包含 serverName、serverCommand、serverUrl 中的一项')
    })
  }
  for (const [name, content] of pairs(config.managedMcpServers)) {
    const path = 'managedMcpServers.' + name
    for (const prop of ['args', 'command', 'env', 'headersHelper']) {
      if (has(content, prop)) fail(path + '.' + prop, '托管 MCP 服务不支持该字段')
    }
    const stack = [content]
    while (stack.length) {
      const item = stack.pop()
      if (matches(item, 'object')) {
        for (const [k, v] of Object.entries(item)) stack.push(k, v)
      } else if (Array.isArray(item)) {
        for (const v of item) stack.push(v)
      } else if (typeof item === 'string' && /[\p{Cc}\p{Cf}]|\$\{[^}]*\}/u.test(item)) {
        fail(path, '托管服务不能使用环境变量引用、控制字符或不可见格式字符')
        break
      }
    }
  }
  const disabled = new Set(list(config.disabledMcpjsonServers))
  list(config.enabledMcpjsonServers).forEach((name, i) => {
    if (disabled.has(name)) warn('enabledMcpjsonServers.' + i, '该服务也在拒绝列表中')
  })
}

// /login accepts only non-overlapping, network-aligned IPv4 blocks owned
// by the organization. Use arithmetic so high addresses remain unsigned.
function cidrRange(cidr, minPrefix) {
  if (typeof cidr !== 'string' || !/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(cidr)) return
  const [address, prefix] = cidr.split('/')
  const bytes = address.split('.')
  if (bytes.some((x) => +x > 255 || String(+x) !== x) || +prefix > 32 || +prefix < minPrefix) return
  const start = bytes.reduce((n, v) => n * 256 + Number(v), 0)
  const length = 2 ** (32 - Number(prefix))
  if (start % length === 0) return { start, end: start + length }
}
const reservedNetworks = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '100.64.0.0/10',
  '198.18.0.0/15',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '0.0.0.0/8',
  '192.88.99.0/24',
  '224.0.0.0/4',
].map((cidr) => cidrRange(cidr, 0))
function validateNetworks(input, fail) {
  const assigned = []
  list(input).forEach((cidr, i) => {
    const at = 'gatewayInternalNetworks.' + i
    const range = cidrRange(cidr, 8)
    if (!range) return fail(at, '请填写以网络起始地址开头、前缀长度为 8 至 32 的 IPv4 CIDR')
    const overlaps = (other) => range.start < other.end && other.start < range.end
    if (reservedNetworks.some(overlaps)) fail(at, '此地址段与私有、示例或保留地址空间重叠')
    else if (assigned.some(overlaps)) fail(at, '此地址段与前面的地址段重叠')
    assigned.push(range)
  })
}

function validateBehavior(config, scope, fail, warn) {
  const project = ['project', 'local'].includes(scope)
  validatePermissions(config.permissions ?? {}, project, fail, warn)
  validateHooks(config, fail, warn)
  validateEnvironment(config.env, project, warn)
  validateMcp(config, fail, warn)
  for (const key of ['cc-plugin-agents-md@builtin', 'agents-md@builtin']) {
    const mode = config.pluginConfigs?.[key]?.options?.instructionFiles
    if (
      mode !== undefined &&
      !['claude-md-or-agents-md', 'claude-md-and-agents-md', 'claude-md', 'managed-only'].includes(mode)
    ) {
      fail('pluginConfigs.' + key + '.options.instructionFiles', '请选择有效的指令文件加载方式')
    }
  }
  validateNetworks(config.gatewayInternalNetworks, fail)
  for (const [key, rules] of pairs(config.autoMode)) {
    if (Array.isArray(rules) && !rules.includes('$defaults'))
      warn('autoMode.' + key, '省略 $defaults 可能替换内置规则')
  }
  if (typeof config.model === 'string' && list(config.deniedModels).includes(config.model)) {
    warn('model', '默认模型也出现在禁止使用的模型列表中')
  }
  if (
    project &&
    typeof config.remote?.defaultEnvironmentId === 'string' &&
    config.remote.defaultEnvironmentId.startsWith('ccpool_')
  ) {
    warn('remote.defaultEnvironmentId', '项目和本地设置不支持自托管的环境 ID')
  }
  if (scope !== 'managed' && has(config, 'requireCoworkFullVmSandbox'))
    warn('requireCoworkFullVmSandbox', '仅组织托管配置可设置此项')
  if (config.disableAutoMode === 'disable' && config.permissions?.defaultMode === 'auto') {
    warn('permissions.defaultMode', '自动模式已被禁用')
  }
  if (
    typeof config.bashOutputMaxChars === 'number' &&
    (config.bashOutputMaxChars < 4000 || config.bashOutputMaxChars > 128000)
  ) {
    warn('bashOutputMaxChars', '实际输出上限会被调整到 4000 至 128000 之间')
  }
  if (
    project &&
    pairs(config.spinnerTipsOverride).some(
      ([k, v]) => k !== 'tips' || list(v).some((t) => typeof t !== 'string'),
    )
  ) {
    warn('spinnerTipsOverride', '项目和本地设置只支持 tips 中的纯文本提示')
  }
  const oidc = config.inferenceIdpOidc
  if (oidc) {
    if (!oidc.issuer && !(oidc.authorizationUrl && oidc.tokenUrl))
      fail('inferenceIdpOidc.issuer', '请填写 issuer 或同时填写授权地址和令牌地址')
    if (oidc.bearerTokenType === 'access_token' && !oidc.scopes)
      fail('inferenceIdpOidc.scopes', '使用 access_token 时需要授权范围')
  }
  for (const [k, path] of [
    ['autoMemoryDirectory', config.autoMemoryDirectory],
    ['worktree.location', config.worktree?.location],
  ]) {
    if (typeof path === 'string' && !/^(~?\/|[a-z]:[\\/]|\\\\)/i.test(path))
      fail(k, '请使用绝对路径或以 ~/ 开头的目录')
  }
  if (
    typeof config.policyHelper?.path === 'string' &&
    (!/^(\/|[a-z]:[\\/]|\\\\)/i.test(config.policyHelper.path) ||
      /[\\/]\.\.?([\\/]|$)/.test(config.policyHelper.path))
  ) {
    fail('policyHelper.path', '请使用不含 . 或 .. 分段的绝对路径')
  }
  for (const k of ['minimumVersion', 'requiredMinimumVersion', 'requiredMaximumVersion']) {
    if (typeof config[k] === 'string' && !/^\d+\.\d+\.\d+([-+].+)?$/.test(config[k]))
      warn(k, '请使用有效的版本号，例如 2.1.300')
  }
  const tls = config.sandbox?.network?.tlsTerminate
  if (has(tls, 'caCertPath') !== has(tls, 'caKeyPath'))
    fail('sandbox.network.tlsTerminate', '自定义证书和密钥需要成对提供')
  for (const group of ['envVars', 'files']) {
    list(config.sandbox?.credentials?.[group]).forEach((item, i) => {
      const path = 'sandbox.credentials.' + group + '.' + i
      if (item?.mode === 'mask') {
        if (project) warn(path + '.mode', '项目和本地设置中的 mask 条目会被忽略')
        else if (!tls) warn(path + '.mode', 'mask 需要在有效配置中启用 sandbox.network.tlsTerminate')
      }
      if (item?.maskClaims && !item.decode) fail(path + '.maskClaims', '使用 maskClaims 时请指定 decode')
      if (typeof item?.extract === 'string' && !patternOK(item.extract))
        fail(path + '.extract', '无效的提取表达式')
    })
  }
}
