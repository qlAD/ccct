import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  builderDefaults,
  builderPresets,
  envEntries,
  envGroup,
  filterEntries,
  groupsOf,
  guideData,
  isDangerous,
  listForTab,
  makeLaunchCommand,
  sortedDocs,
} from '../src/guide.mjs'
import { parseGuide } from '../scripts/guide.mjs'
import reference from '../src/reference.json' with { type: 'json' }
import zh from '../scripts/guide.zh.json' with { type: 'json' }

test('offline guide snapshot covers docs, commands, cli, flags, events and env', () => {
  assert.equal(guideData.docs.length, 227)
  assert.equal(guideData.commands.length, 130)
  assert.equal(guideData.cli.length, 37)
  assert.equal(guideData.flags.length, 83)
  assert.equal(guideData.events.length, 35)
  for (const [key, items] of Object.entries(guideData)) {
    assert.equal(new Set(items.map((item) => item.name)).size, items.length, key)
    for (const item of items) {
      assert.ok(item.title && item.title.trim(), key + ' ' + item.name)
      assert.ok(item.description && item.description.trim(), key + ' ' + item.name)
      assert.match(item.url, /^https:\/\/code\.claude\.com\/docs\/en\//, key + ' ' + item.name)
    }
  }
  assert.equal(new Set(guideData.flags.map((item) => item.name)).size, reference.flags.length)
  assert.deepEqual(
    [...new Set(guideData.flags.map((item) => item.name))].sort(),
    [...reference.flags].sort(),
  )
  const docs = groupsOf(guideData.docs)
  assert.ok(docs.includes('快速上手') && docs.includes('配置参考'))
  const env = envEntries()
  assert.equal(env.length, 439)
  assert.equal(new Set(env.map((item) => item.name)).size, env.length)
  assert.ok(env.every((item) => item.group && item.url.startsWith('https://code.claude.com/docs/')))
  assert.equal(env.find((item) => item.name === 'ANTHROPIC_API_KEY').group, '模型与 API')
  assert.equal(envGroup('OTEL_LOG_USER_PROMPTS'), '遥测与隐私')
  assert.equal(envGroup('CLAUDE_CODE_DISABLE_SANDBOX'), '权限与沙箱')
  assert.equal(envGroup('MY_CUSTOM_VAR'), '其他')
  assert.equal(sortedDocs()[0].name, 'quickstart')
  assert.ok(zh.docs && Object.keys(zh.docs).length === guideData.docs.length)
})

test('guide search filters by group and ranks exact name or title matches first', () => {
  const list = [
    { name: 'foo-bar', title: '其他', description: 'contains foo inside' },
    { name: 'bar', title: 'Foo 标题', description: 'x' },
    { name: 'foo', title: 'Foo', description: 'exact', group: 'A' },
  ]
  assert.equal(filterEntries(list, 'foo', '').length, 3)
  assert.deepEqual(
    filterEntries(list, 'foo', '').map((x) => x.group || '-'),
    ['A', '-', '-'],
  )
  assert.equal(filterEntries(list, '', 'A').length, 1)
  assert.equal(filterEntries(list, 'foo contains', '').length, 1)
  assert.equal(filterEntries(list, 'missing', '').length, 0)
  const commands = filterEntries(listForTab('commands'), '/add-dir', '')
  assert.equal(commands[0].name, '/add-dir')
  const docs = filterEntries(listForTab('docs'), 'worktree', '')
  assert.ok(docs.length > 0)
  assert.ok(docs.some((item) => item.name.includes('worktree')))
})

test('dangerous commands are flagged and builder escapes prompts per shell', () => {
  assert.equal(isDangerous({ name: '--dangerously-skip-permissions' }), true)
  assert.equal(isDangerous({ name: 'claude auto-mode reset --yes' }), true)
  assert.equal(isDangerous({ name: 'claude purge --all' }), true)
  assert.equal(isDangerous({ name: '/help' }), false)
  const [presetName, preset] = builderPresets[0]
  assert.ok(presetName && preset.prompt)
  const plain = makeLaunchCommand({ ...builderDefaults, ...preset })
  assert.match(plain.command, /^claude --permission-mode plan -- '请解释/)
  assert.equal(makeLaunchCommand({ ...builderDefaults, output: 'json' }).error, '单次输出需要填写提示词。')
  assert.match(
    makeLaunchCommand({ ...builderDefaults, prompt: '-rm -rf' }).error,
    /不要以 ! 或 - 开头/,
  )
  const quoted = makeLaunchCommand({ ...builderDefaults, prompt: "it's ok" })
  assert.equal(quoted.command, "claude -- 'it'\\''s ok'")
  const power = makeLaunchCommand({ ...builderDefaults, prompt: "it's ok" }, 'PowerShell')
  assert.equal(power.command, "claude -- 'it''s ok'")
  const full = makeLaunchCommand({
    ...builderDefaults,
    session: 'continue',
    model: 'opus',
    effort: 'high',
    permission: 'plan',
    output: 'stream-json',
    turns: '4',
    budget: '0.5',
    prompt: 'check',
  })
  assert.equal(
    full.command,
    "claude --continue --model opus --effort high --permission-mode plan -p --output-format stream-json --verbose --max-turns 4 --max-budget-usd 0.5 -- 'check'",
  )
  assert.match(
    makeLaunchCommand({ ...builderDefaults, output: 'text', prompt: 'x', turns: '0' }).error,
    /正整数/,
  )
  assert.match(
    makeLaunchCommand({ ...builderDefaults, output: 'text', prompt: 'x', budget: '0' }).error,
    /大于零/,
  )
})

test('guide generator parses synthetic documentation pages', () => {
  const source = `# Quick start
Source: https://code.claude.com/docs/en/quickstart

Start building with Claude Code. Extra sentence.

More text.

# Commands
Source: https://code.claude.com/docs/en/commands

## All commands

| Command | Description |
| --- | --- |
| \`/help\` | Show help |
| \`/old\` | Removed in v1; use \`/new\` instead |
| \`/design consent\` | Manage design consent |

## See also

| \`/ignored\` | Hidden |

# CLI reference
Source: https://code.claude.com/docs/en/cli-reference

## CLI commands

| Command | Description |
| --- | --- |
| \`claude\` | Start session |

## CLI flags

| Flag | Description | Example |
| --- | --- | --- |
| \`--model <name>\` | Choose model | \`claude --model opus\` |
| \`--allowedTools <tools...>\` | Allow tools | \`"Bash(git status)"\` |

# Hooks
Source: https://code.claude.com/docs/en/hooks

## Hook lifecycle

| Event | Description |
| --- | --- |
| \`SessionStart\` | When a session starts |
`
  const labels = {
    docs: { quickstart: { group: '快速上手', title: '快速开始' } },
    commands: { '/help': '查看帮助', '/old': '旧命令', '/design consent': '设计授权' },
    cli: { claude: '开始会话' },
    flags: { '--model': '选择模型', '--allowedTools': '允许工具' },
    events: { SessionStart: '会话启动' },
  }
  const parsed = parseGuide(source, labels)
  assert.equal(parsed.docs.length, 4)
  assert.deepEqual(parsed.docs[0], {
    name: 'quickstart',
    title: '快速开始',
    group: '快速上手',
    description: 'Start building with Claude Code',
    url: 'https://code.claude.com/docs/en/quickstart',
  })
  assert.equal(parsed.docs.find((x) => x.name === 'hooks').group, '其他')
  assert.deepEqual(
    parsed.commands.map((x) => [x.name, x.title, x.url, x.readOnly || false]),
    [
      ['/help', '查看帮助', 'https://code.claude.com/docs/en/commands#all-commands', false],
      ['/old', '旧命令（已移除）', 'https://code.claude.com/docs/en/commands#all-commands', true],
      ['/design consent', '设计授权', 'https://code.claude.com/docs/en/commands#all-commands', false],
    ],
  )
  assert.match(parsed.commands[1].description, /use \/new instead/)
  assert.equal(parsed.commands[0].syntax, undefined)
  assert.equal(parsed.cli.length, 1)
  assert.equal(parsed.cli[0].name, 'claude')
  assert.equal(parsed.flags.length, 2)
  assert.equal(parsed.flags[0].name, '--model')
  assert.equal(parsed.flags[0].syntax, '--model <name>')
  assert.equal(parsed.flags[0].example, 'claude --model opus')
  assert.equal(parsed.flags[1].example, 'claude --allowedTools "Bash(git status)"')
  assert.equal(parsed.events.length, 1)
  assert.equal(parsed.events[0].url, 'https://code.claude.com/docs/en/hooks#sessionstart')
})

test('guide page renders tabs, counts and the docs directory', async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../src/guide.jsx', import.meta.url))],
    platform: 'node',
    format: 'esm',
    bundle: true,
    write: false,
    loader: { '.css': 'empty' },
    plugins: [
      {
        name: 'external-ui',
        setup(b) {
          b.onResolve({ filter: /^(react|lucide-react)$/ }, ({ path }) => ({
            path: import.meta.resolve(path),
            external: true,
          }))
        },
      },
    ],
  })
  const url = 'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  const { Guide } = await import(url)
  const html = renderToStaticMarkup(createElement(Guide, { notify: () => {} }))
  assert.match(html, /参考中心/)
  assert.match(html, /文档目录/)
  assert.match(html, /命令生成器/)
  assert.match(html, /操作指南/)
  assert.match(html, /共 227 项/)
  assert.match(html, /快速上手/)
})

test('guide applies initial tab and query from search', async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../src/guide.jsx', import.meta.url))],
    platform: 'node',
    format: 'esm',
    bundle: true,
    write: false,
    loader: { '.css': 'empty' },
    plugins: [
      {
        name: 'external-ui',
        setup(b) {
          b.onResolve({ filter: /^(react|lucide-react)$/ }, ({ path }) => ({
            path: import.meta.resolve(path),
            external: true,
          }))
        },
      },
    ],
  })
  const url = 'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  const { Guide } = await import(url)
  const html = renderToStaticMarkup(
    createElement(Guide, { notify: () => {}, initial: { tab: 'env', q: 'ANTHROPIC_API_KEY' } }),
  )
  assert.match(html, /环境变量/)
  assert.match(html, /ANTHROPIC_API_KEY/)
  assert.match(html, /aria-pressed="true"[^>]*>环境变量/)
  const flags = renderToStaticMarkup(
    createElement(Guide, { notify: () => {}, initial: { tab: 'flags', q: '--model' } }),
  )
  assert.match(flags, /--model/)
})
