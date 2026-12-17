import test from 'node:test'
import assert from 'node:assert/strict'
import {
  entries,
  envVars,
  globalKeys,
  validate,
  resolveSchema,
  schema,
  coverage,
  categories,
  isHostOnlyEnv,
  isNonProjectEnv,
  isReadOnlyEnv,
  envIgnoredInProject,
} from '../shared/catalog.mjs'

const errors = (value, scope) => validate(value, scope).filter((x) => x.level === 'error')
const paths = (value, scope) => errors(value, scope).map((x) => x.path)
const warnings = (value, scope) =>
  validate(value, scope)
    .filter((x) => x.level === 'warning')
    .map((x) => x.path)

test('every indexed field has a translated label, scope, docs URL and form schema', () => {
  assert.equal(entries.length, 262)
  assert.equal(entries.length, new Set(entries.map((x) => x.key)).size)
  assert.equal(coverage.settings, entries.length)
  assert.equal(coverage.topLevel, 196)
  assert.equal(coverage.global, 12)
  assert.equal(envVars.length, 439)
  assert.equal(envVars.length, new Set(envVars.map((x) => x.key)).size)
  assert.equal(coverage.env, envVars.length)
  assert.equal(coverage.hooks, 35)
  assert.equal(globalKeys.length, coverage.global)
  for (const x of entries) {
    assert.ok(categories[x.category] && x.scopes.length, x.key)
    assert.ok(x.schema.type || x.schema.anyOf || x.schema.oneOf, x.key)
    assert.match(x.title, /[\u4e00-\u9fff]/u)
    assert.match(x.url, /^https:\/\/code\.claude\.com\/docs\/en\/settings-reference#/)
  }
  assert.ok(envVars.every((x) => x.url && /[\u4e00-\u9fff]/u.test(x.description)))
  assert.equal(resolveSchema(schema.properties.hooks.properties.PreModelSwitch.items).type, 'object')
  assert.equal(entries.find((x) => x.key === 'attribution.commit').schema.type, 'string')
})

test('all top-level documentation examples pass in their own scope', () => {
  for (const entry of entries.filter((x) => !x.key.includes('.') && x.example !== undefined)) {
    const input = { [entry.key]: entry.example }
    const before = structuredClone(input)
    assert.deepEqual(errors(input, entry.scopes[0]), [], entry.key)
    assert.deepEqual(input, before)
  }
})

test('invalid primitive forms and ranges return precise paths', () => {
  assert.deepEqual(paths([]), [''])
  const data = {
    cleanupPeriodDays: 0,
    model: true,
    effortLevel: 'impossible',
    autoCompactWindow: 99999,
    feedbackSurveyRate: 1.5,
    skillListingBudgetFraction: 0,
    maxProseWidth: 39,
    autoMemoryDirectory: 'relative',
    sandbox: { network: { httpProxyPort: 65536 } },
    modelSettings: { 'claude-sonnet-5': { effortLevel: 'max' } },
  }
  assert.deepEqual(
    paths(data).sort(),
    [
      'cleanupPeriodDays',
      'model',
      'effortLevel',
      'autoCompactWindow',
      'feedbackSurveyRate',
      'skillListingBudgetFraction',
      'maxProseWidth',
      'autoMemoryDirectory',
      'sandbox.network.httpProxyPort',
      'modelSettings.claude-sonnet-5.effortLevel',
    ].sort(),
  )
  assert.deepEqual(
    errors({
      autoCompactWindow: 100000,
      modelSettings: { opus: { autoCompactWindow: 'auto' } },
      attribution: false,
      allowedChannelPlugins: ['news@org'],
      theme: 'custom:local',
      permissionHint: true,
    }),
    [],
  )
})

test('unrecognized fields survive and incompatible scopes are identified', () => {
  const draft = {
    newFeature: { nested: true },
    permissions: { future: true, defaultMode: 'auto' },
    allowedProviders: ['vertex'],
  }
  const original = structuredClone(draft)
  assert.deepEqual(
    warnings(draft, 'project').sort(),
    ['newFeature', 'permissions.future', 'permissions.defaultMode', 'allowedProviders'].sort(),
  )
  assert.deepEqual(draft, original)
  assert.deepEqual(paths({ autoConnectIde: true }, 'project'), ['autoConnectIde'])
  assert.deepEqual(paths({ autoConnectIde: true }, 'global'), [])
  assert.deepEqual(paths({ account: 'unknown' }, 'global'), ['account'])
  assert.ok(warnings({ keybindingFlavor: 'readline' }).includes('keybindingFlavor'))
})

test('permission grammar allows literal parentheses and reports rule conflicts', () => {
  assert.deepEqual(
    paths({
      permissions: {
        allow: ['Bash(echo $(date))', 'mcp__github__*', 'Read(./docs/**)', 'WebFetch(domain:*.example.org)'],
      },
    }),
    [],
  )
  assert.deepEqual(
    paths({ permissions: { ask: ['Bash(npm run test', 'Stop Task', 'Bash()', 'Read(*) extra'] } }),
    [0, 1, 2, 3].map((i) => 'permissions.ask.' + i),
  )
  assert.ok(
    warnings({ permissions: { allow: ['Read(./secrets)'], deny: ['Read(./secrets)'] } }).includes(
      'permissions.allow.0',
    ),
  )
})

test('hook rules validate event, group and handler structures', () => {
  assert.deepEqual(Object.keys(schema.properties.hooks.properties).length, 35)
  for (const event of Object.keys(schema.properties.hooks.properties)) {
    assert.deepEqual(
      errors({
        hooks: {
          [event]: [
            {
              ...(event === 'FileChanged' ? { matcher: '.envrc' } : {}),
              hooks: [{ type: 'command', command: 'echo example' }],
            },
          ],
        },
      }),
      [],
    )
  }
  const handler = (x) => ({ hooks: { PreToolUse: [{ hooks: [x] }] } })
  for (const x of [
    { type: 'agent', prompt: 'verify' },
    { type: 'http', url: 'https://example.org' },
    { type: 'prompt', prompt: 'verify' },
    { type: 'mcp_tool', server: 'note', tool: 'list' },
  ]) {
    assert.deepEqual(errors(handler(x)), [])
  }
  assert.deepEqual(paths(handler({ type: 'command' })), ['hooks.PreToolUse.0.hooks.0.command'])
  assert.deepEqual(paths(handler({ type: 'invented' })), ['hooks.PreToolUse.0.hooks.0.type'])
  assert.ok(paths(handler({ type: 'http', url: 'localhost' })).includes('hooks.PreToolUse.0.hooks.0.url'))
  assert.deepEqual(paths({ hooks: { unknown: [] } }), ['hooks.unknown'])
  assert.ok(
    warnings({ hooks: { Setup: [{ hooks: [{ type: 'agent', prompt: 'test' }] }] } }).includes(
      'hooks.Setup.0.hooks.0.type',
    ),
  )
})

test('hook events constrain matcher, handler kinds and event-specific options', () => {
  const group = (event, handler, extra = {}) => ({ hooks: { [event]: [{ ...extra, hooks: [handler] }] } })
  const command = { type: 'command', command: 'echo example' }
  assert.deepEqual(paths(group('FileChanged', command)), ['hooks.FileChanged.0.matcher'])
  assert.deepEqual(paths(group('FileChanged', command, { matcher: '   ' })), [
    'hooks.FileChanged.0.matcher',
  ])
  assert.deepEqual(errors(group('FileChanged', command, { matcher: '*.json' })), [])
  const session = group('SessionStart', { type: 'mcp_tool', server: 'note', tool: 'list' })
  assert.deepEqual(errors(session), [])
  assert.ok(warnings(session).includes('hooks.SessionStart.0.hooks.0.type'))
  const interrupt = group('Interrupt', { ...command, async: true, asyncRewake: true })
  assert.ok(warnings(interrupt).includes('hooks.Interrupt.0.hooks.0.async'))
  assert.ok(warnings(interrupt).includes('hooks.Interrupt.0.hooks.0.asyncRewake'))
  assert.ok(
    warnings(group('PermissionRequest', { type: 'agent', prompt: 'x' })).includes(
      'hooks.PermissionRequest.0.hooks.0.type',
    ),
  )
  assert.deepEqual(errors(group('PermissionRequest', { type: 'prompt', prompt: 'x' })), [])
  assert.ok(
    warnings(group('Notification', { ...command, if: 'Bash(git *)' })).includes(
      'hooks.Notification.0.hooks.0.if',
    ),
  )
  assert.ok(
    warnings(group('Interrupt', { ...command, args: ['x'], shell: 'bash' })).includes(
      'hooks.Interrupt.0.hooks.0.shell',
    ),
  )
})

test('env allows custom strings, identifies scope exclusions, and never echoes credentials', () => {
  const draft = {
    env: {
      CUSTOM: 'yes',
      ANTHROPIC_API_KEY: 'never echo this',
      HIDDEN: 123,
      CLAUDE_CONFIG_DIR: '/custom',
      '1invalid': '',
      CLAUDE_CODE_ENABLE_TELEMETRY: 'TRUE',
    },
  }
  const notes = validate(draft, 'local')
  assert.deepEqual(paths(draft, 'local'), ['env.HIDDEN', 'env.1invalid'])
  assert.ok(warnings(draft, 'local').includes('env.CLAUDE_CONFIG_DIR'))
  assert.ok(!JSON.stringify(notes).includes('never echo this'))
  assert.deepEqual(warnings({ env: { OTEL_LOG_USER_PROMPTS: '0' } }, 'project'), [])
})

test('managed MCP, policy helper and OIDC restrictions', () => {
  const at = (x) => paths({ managedMcpServers: { reports: x } }, 'managed')
  assert.deepEqual(
    at({ type: 'streamable-http', url: 'https://example.org/mcp', oauth: { scopes: 'read' } }),
    [],
  )
  assert.ok(at({ type: 'http', url: 'http://example.org/mcp' }).length)
  assert.ok(at({ type: 'sse', url: 'https://example.org/mcp', headersHelper: 'foo' }).length)
  assert.ok(at({ type: 'http', url: 'https://example.org/mcp', headers: { auth: '$' + '{AUTH}' } }).length)
  assert.ok(paths({ allowedMcpServers: [{ serverName: 'docs', serverCommand: ['docs'] }] }).length)
  assert.deepEqual(paths({ policyHelper: { path: '/opt/policy', timeoutMs: 10 } }, 'managed'), [
    'policyHelper.timeoutMs',
  ])
  assert.deepEqual(paths({ inferenceIdpOidc: { clientId: 'example' } }, 'managed'), [
    'inferenceIdpOidc.issuer',
  ])
  assert.deepEqual(
    paths(
      { gatewayInternalNetworks: ['192.168.0.0/16', '203.0.113.0/24', '240.0.0.0/8', '240.1.0.0/16'] },
      'managed',
    ),
    [0, 1, 3].map((n) => 'gatewayInternalNetworks.' + n),
  )
})

test('startup-only environment variables are flagged and marked reference-only', () => {
  assert.equal(isHostOnlyEnv('CLAUDE_CODE_SESSION_ID'), true)
  assert.equal(isHostOnlyEnv('CLAUDECODE'), true)
  assert.equal(isHostOnlyEnv('CLAUDE_PID'), true)
  assert.equal(isHostOnlyEnv('ANTHROPIC_API_KEY'), false)
  assert.equal(isReadOnlyEnv('CLAUDE_CODE_SESSION_ID'), true)
  assert.equal(isReadOnlyEnv('ANTHROPIC_API_KEY'), false)
  assert.equal(isNonProjectEnv('CLAUDE_CONFIG_DIR'), true)
  assert.equal(envIgnoredInProject('OTEL_LOGS_EXPORTER', 'none'), true)
  assert.equal(envIgnoredInProject('OTEL_LOGS_EXPORTER', 'console'), false)
  const notes = warnings({ env: { CLAUDE_CODE_SESSION_ID: 'x', CLAUDECODE: '1' } })
  assert.ok(notes.includes('env.CLAUDE_CODE_SESSION_ID'))
  assert.ok(notes.includes('env.CLAUDECODE'))
})

test('plugin marketplaces accept documented sources and reject malformed ones', () => {
  const market = (source) => ({ extraKnownMarketplaces: { team: { source } } })
  for (const source of [
    { source: 'github', repo: 'owner/repo' },
    { source: 'url', url: 'https://example.org/marketplace.json' },
    { source: 'file', path: './marketplace.json' },
    { source: 'directory', path: './plugin' },
    { source: 'npm', package: '@scope/plugin' },
    { source: 'git', url: 'https://example.org/plugins.git' },
    {
      source: 'settings',
      name: 'team',
      plugins: [{ name: 'example', source: { source: 'github', repo: 'owner/repo' } }],
    },
  ]) {
    assert.deepEqual(errors(market(source)), [], JSON.stringify(source))
  }
  assert.ok(paths(market({ source: 'git', url: 'https://example.org/plugins' })).length)
  assert.ok(paths(market({ source: 'unknown' })).length)
  assert.deepEqual(errors({ enabledPlugins: { 'review@official': true, other: false } }), [])
  assert.ok(paths({ enabledPlugins: { 'review@official': 'yes' } }).length)
})

test('per-model thinking effort validates each documented field', () => {
  assert.deepEqual(
    paths({
      modelSettings: {
        model: { effortLevel: 'high', maxEffortLevel: 'max', autoCompactWindow: 'auto' },
        other: { autoCompactWindow: 100000 },
      },
    }),
    [],
  )
  assert.deepEqual(
    paths({ modelSettings: { model: { maxEffortLevel: 'huge', autoCompactWindow: 99999 } } }).sort(),
    ['modelSettings.model.autoCompactWindow', 'modelSettings.model.maxEffortLevel'],
  )
})
