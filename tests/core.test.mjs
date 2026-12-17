import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  blank,
  changes,
  configDirLabel,
  configEnvironment,
  CONFIG_SOURCE_LABELS,
  mergedSettings,
  pretty,
  redact,
  merge,
  parse,
  starter,
} from '../src/core.mjs'
import { contexts, actions, validateKeys } from '../src/keybindings.mjs'
import { validate } from '../shared/catalog.mjs'
import { buildCommand, descriptions } from '../src/cli.mjs'
import reference from '../src/reference.json' with { type: 'json' }

test('All CLI options have labels. Builder validates common conflicts and quotes arguments per shell.', () => {
  assert.equal(reference.flags.length, 83)
  for (const f of reference.flags) assert.ok(descriptions[f.slice(2)], f)
  const command = [
    ['--name', "one'two"],
    ['--tools', ''],
  ]
  assert.equal(buildCommand(command, 'PowerShell').cmd, "claude --name 'one''two' --tools ''")
  assert.equal(buildCommand(command, 'Bash').cmd, "claude --name 'one'\\''two' --tools ''")
  assert.deepEqual(buildCommand(command, 'PowerShell').messages, [])
  assert.equal(
    buildCommand(
      [
        ['--tmux', ''],
        ['--chrome', ''],
        ['--no-chrome', ''],
      ],
      'Bash',
    ).messages.length,
    2,
  )
  assert.ok(buildCommand([['--max-turns', '2']], 'Bash').messages.length)
})

test('Starter is valid. Import merge preserves siblings and replaces arrays.', () => {
  assert.deepEqual(validate(starter), [])
  const base = { model: 'sonnet', permissions: { allow: ['Read'], deny: ['Write'] } }
  const next = merge(base, { permissions: { deny: ['Edit'] } })
  assert.deepEqual(next, { ...base, permissions: { allow: ['Read'], deny: ['Edit'] } })
  assert.deepEqual(changes(base, next), [{ path: 'permissions.deny', from: ['Write'], to: ['Edit'] }])
  assert.deepEqual(changes({ x: 1, y: 2 }, { y: 2, x: 1 }), [])
  assert.deepEqual(parse('\ufeff{"model":"haiku"}').data, { model: 'haiku' })
  for (const v of ['{"a":1,}', '["a"]', '{"t":{"__proto__":1}}', '{"t":1e999}']) assert.ok(parse(v).error)
})
test('Sensitive data is masked recursively and the input is retained', () => {
  const input = {
    env: { KEY: 'private text' },
    headers: { x: 'private text' },
    oauth: { sub: { key: 'private text' } },
    url: 'https://me:private@example.org',
    credentials: { files: [{ text: 'private text' }] },
    enabled: true,
  }
  assert.doesNotMatch(pretty(redact(input)), /private/)
  assert.match(pretty(input), /private/)
  assert.equal(redact(input).enabled, true)
})
test('Merged file preview handles scope, per-model precedence, caps and whole marketplace records', () => {
  const scopes = {
    user: {
      value: {
        modelSettings: {
          opus: { effortLevel: 'low', maxEffortLevel: 'max', autoCompactWindow: 150000 },
          haiku: { effortLevel: 'high' },
        },
        maxEffortLevel: 'low',
        model: 'sonnet',
        extraKnownMarketplaces: { news: { source: { type: 'A', headers: { TOKEN: 'private' } } } },
        sandbox: { network: { allowedDomains: ['a'] } },
      },
    },
    project: {
      value: {
        model: 'haiku',
        modelPicker: { rows: [] },
        permissions: { denyInsteadOfPrompting: true, allow: ['Write'] },
        autoCompactWindow: 'auto',
        extraKnownMarketplaces: { news: { source: { type: 'B' } } },
      },
    },
    local: { value: { model: 'opus', modelSettings: { opus: { effortLevel: 'xhigh' } } } },
    managed: {
      value: {
        maxEffortLevel: 'medium',
        effortLevel: 'high',
        allowManagedPermissionRulesOnly: true,
        permissions: { deny: ['Read'] },
        sandbox: { network: { allowManagedDomainsOnly: true, allowedDomains: ['b'] } },
      },
    },
  }
  const original = structuredClone(scopes)
  const result = mergedSettings(scopes, 'project', scopes.project.value)
  assert.equal(result.model, 'opus')
  assert.equal(result.maxEffortLevel, 'low')
  assert.deepEqual(result.modelSettings, { opus: { maxEffortLevel: 'medium' } })
  assert.deepEqual(result.extraKnownMarketplaces.news.source, { type: 'B' })
  assert.equal(result.modelPicker, undefined)
  assert.deepEqual(result.permissions, { deny: ['Read'] })
  assert.deepEqual(result.sandbox.network.allowedDomains, ['b'])
  assert.deepEqual(scopes, original)
})
test('Lists merge once except ordered chains and managed availableModels', () => {
  const low = {
    availableModels: ['haiku'],
    fallbackModel: ['haiku'],
    permissions: { deny: ['Write', 'Edit'] },
  }
  const high = {
    availableModels: ['opus'],
    fallbackModel: ['sonnet'],
    permissions: { deny: ['Edit', 'Read'] },
  }
  const r = mergedSettings({ user: { value: low } }, 'managed', high)
  assert.deepEqual(r, { ...high, permissions: { deny: ['Write', 'Edit', 'Read'] } })
})
test('Keyboard mappings cover named contexts, multi-key chords, unbinds and reserved shortcuts', () => {
  assert.equal(actions.length, 142)
  assert.equal(contexts.length, 28)
  assert.deepEqual(validateKeys(blank('keybindings')), [])
  const binding = (bindings) => validateKeys({ bindings: [{ context: 'Chat', bindings }] })
  assert.deepEqual(binding({ 'ctrl+k ctrl+s': 'chat:submit', 'ctrl+s': null }), [])
  assert.equal(binding({ 'ctrl+c': 'chat:submit' })[0].level, 'error')
  assert.equal(binding({ 'ctrl+e': {} })[0].level, 'error')
  assert.equal(binding({ 'ctrl+k': null, 'control+K': 'chat:submit' })[0].level, 'warning')
})

test('config environment falls back for legacy state and labels the directory', () => {
  const legacy = {
    project: '/home/demo/work',
    scopes: { user: { path: '/home/demo/.claude/settings.json', exists: true } },
  }
  const env = configEnvironment(legacy)
  assert.equal(env.configDir.path, '/home/demo/.claude')
  assert.equal(env.configDir.exists, true)
  assert.equal(env.configSource, 'default')
  assert.equal(env.project.path, '/home/demo/work')
  assert.equal(env.projectConflict, false)
  assert.equal(configDirLabel(env), '~/.claude')
  const modern = {
    environment: {
      configDir: { path: '/custom/claude', exists: false },
      configSource: 'env',
      project: { path: '/p', exists: true },
      projectConflict: false,
      policyDir: { path: '/etc/claude-code', exists: false },
      dataDir: { path: '/home/demo/.ccct', exists: true },
    },
  }
  assert.equal(configEnvironment(modern), modern.environment)
  assert.equal(configDirLabel(modern.environment), '/custom/claude')
  assert.equal(CONFIG_SOURCE_LABELS.env, '环境变量 CLAUDE_CONFIG_DIR')
})
