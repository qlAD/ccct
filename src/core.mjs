import { invoke } from '@tauri-apps/api/core'
import { entries } from '../shared/catalog.mjs'
export const pretty = (value) => JSON.stringify(value, null, 2)
export const object = (x) => !!x && typeof x === 'object' && !Array.isArray(x)
export const owns = (value, key) => Object.hasOwn(value, key)
export const standard = ['user', 'project', 'local', 'managed']
export { instructionScopes as instructions }
import { instructionScopes } from '../server/instructions.mjs'
export const mcpScopes = ['mcp', 'userMcp', 'localMcp', 'managedMcp']
export const scopeTitles = {
  user: '用户级配置',
  project: '项目级配置',
  local: '项目本地配置',
  managed: '托管策略',
  global: '全局偏好',
  keybindings: '键盘快捷键',
  mcp: '项目 MCP',
  userMcp: '用户 MCP',
  localMcp: '本地 MCP',
  managedMcp: '托管 MCP',
  userMd: '用户指令',
  projectMd: '项目指令',
  dotMd: '目录指令',
  localMd: '本地指令',
  managedMd: '托管指令',
}
export const starter = {
  model: 'sonnet',
  effortLevel: 'high',
  alwaysThinkingEnabled: true,
  language: 'chinese',
  autoCompactEnabled: true,
  autoMemoryEnabled: true,
  cleanupPeriodDays: 30,
}
export const CONFIG_SOURCE_LABELS = {
  default: '默认位置',
  env: '环境变量 CLAUDE_CONFIG_DIR',
  home: '测试模式（--home）',
}
export function configEnvironment(state) {
  if (state?.environment) return state.environment
  const userPath = state?.scopes?.user?.path || ''
  return {
    configDir: {
      path: userPath.replace(/[\\/][^\\/]*$/, ''),
      exists: !!state?.scopes?.user?.exists,
    },
    configSource: 'default',
    project: { path: state?.project || '', exists: true },
    projectConflict: false,
    policyDir: { path: '', exists: false },
    dataDir: { path: '', exists: false },
  }
}
export function configDirLabel(environment) {
  return environment?.configSource === 'default'
    ? '~/.claude'
    : environment?.configDir?.path || '~/.claude'
}
export const blank = (scope) =>
  instructionScopes.includes(scope)
    ? { content: '' }
    : mcpScopes.includes(scope)
      ? { mcpServers: {} }
      : scope === 'keybindings'
        ? { bindings: [] }
        : {}
export function parse(raw) {
  try {
    const data = JSON.parse(raw.replace(/^\uFEFF/, ''))
    if (!object(data)) throw Error('配置文件的最外层必须是 JSON 对象')
    const stack = [[data, 1]]
    while (stack.length) {
      const [value, depth] = stack.pop()
      if (depth > 60) throw Error('配置嵌套过深，请控制在 60 层以内')
      if (typeof value === 'number' && !Number.isFinite(value)) throw Error('数字超出范围')
      if (value && typeof value === 'object') {
        for (const [key, v] of Object.entries(value)) {
          if (key === '__proto__' || key === 'constructor' || key === 'prototype')
            throw Error('不支持保留键 ' + key)
          stack.push([v, depth + 1])
        }
      }
    }
    return { data }
  } catch (e) {
    return { data: {}, error: e.message }
  }
}
export function merge(base, patch) {
  const entries = Object.entries(patch).map(([k, v]) => [
    k,
    object(v) && object(base[k]) ? merge(base[k], v) : v,
  ])
  return { ...base, ...Object.fromEntries(entries) }
}
export function redact(value, key = '') {
  if (Array.isArray(value)) return value.map((v) => redact(v, key))
  if (object(value))
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        redact(v, ['env', 'headers', 'oauth', 'credentials', 'secret'].includes(key) ? 'secret' : k),
      ]),
    )
  if (
    typeof value === 'string' &&
    (/key$|secret|token|password|auth(ORIZATION)?$|cookie|credential|private|access_key/i.test(key) ||
      /sk-ant-|^bearer |:\/\/[^/\s]+:[^/\s]+@|[?&](?:api_?key|token|password)=/i.test(value))
  )
    return '••••••••'
  return value
}
export function changes(a, b, path = '') {
  if (Object.is(a, b)) return []
  if (object(a) && object(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) =>
      changes(owns(a, k) ? a[k] : undefined, owns(b, k) ? b[k] : undefined, path ? path + '.' + k : k),
    )
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ path, from: a, to: b }]
}
const restricted = entries.filter((e) => !standard.every((scope) => e.scopes.includes(scope)))
function applicableSettings(input, target) {
  const value = structuredClone(input)
  for (const field of restricted) {
    if (field.scopes.includes(target)) continue
    const parts = field.key.split('.')
    const last = parts.pop()
    const parent = parts.reduce((p, k) => (object(p) && owns(p, k) ? p[k] : undefined), value)
    if (object(parent)) delete parent[last]
  }
  if (target !== 'managed') delete value.requireCoworkFullVmSandbox
  return value
}
const levels = ['low', 'medium', 'high', 'xhigh', 'max']
const tightest = (values) => levels.find((level) => values.includes(level))
export function mergedSettings(scopes, scope, draft) {
  function combine(low, high, managed, path = '') {
    if (path === 'fallbackModel' || path === 'modelPicker' || (managed && path === 'availableModels'))
      return high
    if (path === 'extraKnownMarketplaces' && object(low) && object(high)) return { ...low, ...high }
    if (Array.isArray(low) && Array.isArray(high))
      return [...new Map([...low, ...high].map((item) => [JSON.stringify(item), item])).values()]
    if (object(low) && object(high)) {
      const r = { ...low }
      for (const [k, v] of Object.entries(high))
        if (!['constructor', '__proto__', 'prototype'].includes(k))
          r[k] = combine(r[k], v, managed, path ? path + '.' + k : k)
      return r
    }
    return high
  }
  const layers = Object.fromEntries(
    standard.map((target) => [
      target,
      applicableSettings(target === scope ? draft : scopes[target]?.value || {}, target),
    ]),
  )
  const managed = layers.managed
  let out = {}
  for (const target of standard) {
    const v = layers[target]
    if (target !== 'managed') {
      if (managed.allowManagedHooksOnly) delete v.hooks
      if (managed.allowManagedMcpServersOnly) delete v.allowedMcpServers
      if (managed.sandbox?.network?.allowManagedDomainsOnly && object(v.sandbox?.network))
        delete v.sandbox.network.allowedDomains
      if (managed.sandbox?.filesystem?.allowManagedReadPathsOnly && object(v.sandbox?.filesystem))
        delete v.sandbox.filesystem.allowRead
      if (managed.allowManagedPermissionRulesOnly && object(v.permissions)) {
        v.permissions = { ...v.permissions }
        for (const k of ['allow', 'deny', 'ask']) delete v.permissions[k]
      }
    }
    if (object(out.modelSettings)) {
      for (const [name, settings] of Object.entries(out.modelSettings)) {
        if (!object(settings)) continue
        for (const key of ['effortLevel', 'autoCompactWindow']) if (owns(v, key)) delete settings[key]
        if (!Object.keys(settings).length) delete out.modelSettings[name]
      }
      if (!Object.keys(out.modelSettings).length) delete out.modelSettings
    }
    out = combine(out, v, target === 'managed')
  }
  const sources = Object.values(layers)
  const cap = tightest(sources.map((s) => s.maxEffortLevel))
  if (cap) out.maxEffortLevel = cap
  for (const [name, settings] of Object.entries(out.modelSettings || {})) {
    if (!object(settings) || !owns(settings, 'maxEffortLevel')) continue
    const limit = tightest(sources.map((s) => s.modelSettings?.[name]?.maxEffortLevel ?? s.maxEffortLevel))
    if (limit) settings.maxEffortLevel = limit
  }
  return out
}
const commands = {
  state: 'get_state',
  apply: 'apply_change',
  restore: 'restore_backup',
  profiles: 'save_profile',
  'delete-profile': 'delete_profile',
  'extensions-list': 'list_extension_files',
  'extensions-read': 'read_extension_file',
  'extensions-write': 'write_extension_file',
  'extensions-restore': 'restore_extension_backup',
}

export function formatInvokeError(raw) {
  let value = raw
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return value || '本地服务无法处理此操作'
    }
  }
  if (value && typeof value === 'object') {
    const err = value.error && typeof value.error === 'object' ? value.error : value
    const message = typeof err.message === 'string' ? err.message : typeof value.error === 'string' ? value.error : ''
    const issues = Array.isArray(err.issues) ? err.issues : Array.isArray(value.issues) ? value.issues : []
    return [message, issues[0]?.message].filter(Boolean).join(' · ') || '本地服务无法处理此操作'
  }
  return String(raw ?? '本地服务无法处理此操作')
}

export async function request(action = 'state', body) {
  const command = commands[action] || action
  try {
    return await invoke(command, body ?? {})
  } catch (err) {
    throw Error(formatInvokeError(err))
  }
}

export async function getUsageStats(days) {
  try {
    return await invoke('get_usage_stats', { days: days ?? null })
  } catch (err) {
    throw Error(formatInvokeError(err))
  }
}

export async function chooseProject() {
  try {
    return await invoke('choose_project')
  } catch (err) {
    throw Error(formatInvokeError(err))
  }
}

export async function openExternal(url) {
  try {
    return await invoke('open_external', { url })
  } catch (err) {
    throw Error(formatInvokeError(err))
  }
}

export async function desktopReady(info) {
  try {
    return await invoke('frontend_ready', { info })
  } catch {
    return false
  }
}

const isDesktop = () => typeof window !== 'undefined' && !!window.__TAURI_INTERNALS__

export async function download(name, value) {
  const markdown = typeof value === 'string'
  const content = markdown ? value : pretty(value) + '\n'
  if (isDesktop()) {
    try {
      const path = await invoke('save_export_file', { filename: name, content })
      return path || null
    } catch (err) {
      throw Error(formatInvokeError(err))
    }
  }
  const file = new Blob([content], {
    type: markdown ? 'text/markdown;charset=utf-8' : 'application/json',
  })
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return name
}
