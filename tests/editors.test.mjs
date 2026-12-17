import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { entries, envVars, schema } from '../shared/catalog.mjs'
import { initial, matchVariant, mcpSchema, resolve, variants } from '../src/editors/schema.mjs'
import { supportsHandler } from '../src/editors/labels.mjs'

// Compile only the application code, in memory. Use the same React instance as
// the renderer so hooks work without a browser, a Vite server or a built dist.
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/editors/ComplexEditor.jsx', import.meta.url))],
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
const moduleURL = 'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
const { default: ComplexEditor } = await import(moduleURL)

function render(key, value, search = '') {
  const field = { key, schema: schema.properties[key] }
  const original = structuredClone(value)
  const html = renderToStaticMarkup(
    createElement(ComplexEditor, {
      field,
      value,
      search,
      onChange: () => assert.fail(key + ' changed while rendering'),
    }),
  )
  assert.deepEqual(value, original, key)
  assert.match(html, /class="cx-editor"/, key)
  assert.doesNotMatch(html, /当前值的类型不正确|嵌套层级较深/, key)
  return html
}

test('every schema field renders before and after initialization', (t) => {
  for (const [key, spec] of Object.entries(schema.properties)) {
    render(key, undefined)
    render(key, initial(spec))
  }
  t.diagnostic(Object.keys(schema.properties).length + ' top-level field schemas')
})

test('documentation examples render inside their real parent controls', (t) => {
  const examples = entries.filter((entry) => entry.example !== undefined)
  for (const { key, example } of examples) {
    const [root, ...path] = key.split('.')
    const value =
      root === 'strictPluginOnlyCustomization' && path.length
        ? [example]
        : path.reduceRight((v, part) => ({ [part]: v }), example)
    render(root, value, key)
  }
  t.diagnostic(examples.length + ' documented values')
})

test('nested union branches select the expected shape and render in context', (t) => {
  // Wrap each branch in its enclosing map, array or object, retaining required
  // discriminator keys such as source and type. Hook events share a single
  // handler definition and are exercised individually in the next test.
  const seen = new WeakSet()
  let branches = 0
  function visit(spec, path, draw) {
    const s = resolve(spec)
    if (seen.has(s)) return
    seen.add(s)
    const choices = variants(s)
    choices.forEach((choice, i) => {
      const sample = path === 'theme' && choice.pattern ? 'custom:sample' : initial(choice)
      assert.equal(matchVariant(choices, sample), i, path + ' branch ' + i)
      draw(sample)
      branches++
      visit(choice, path, draw)
    })
    if (s.items) visit(s.items, path + '.0', (value) => draw([value]))
    if (typeof s.additionalProperties === 'object') {
      visit(s.additionalProperties, path + '.sample', (value) => draw({ sample: value }))
    }
    for (const [k, child] of Object.entries(s.properties || {})) {
      visit(child, path + '.' + k, (value) => draw({ ...initial(s), [k]: value }))
    }
  }
  for (const [key, spec] of Object.entries(schema.properties)) {
    visit(spec, key, (value) => render(key, value))
  }
  assert.ok(branches >= 69, 'some nested unions were not traversed')
  t.diagnostic(branches + ' union branches')
})

test('each supported hook handler exposes its own input for every event', (t) => {
  const params = { command: 'command', prompt: 'prompt', agent: 'prompt', http: 'url', mcp_tool: 'server' }
  let count = 0
  for (const event of Object.keys(schema.properties.hooks.properties)) {
    for (const [type, name] of Object.entries(params)) {
      if (!supportsHandler(event, type)) continue
      const value = { [event]: [{ hooks: [{ type, [name]: 'sample' }] }] }
      const html = render('hooks', value)
      assert.ok(html.includes('aria-label="hooks.' + event + '.0.hooks.0.' + name + '"'), event + ' ' + type)
      count++
    }
  }
  const setup = render('hooks', { Setup: [{ hooks: [{ type: 'command', command: 'example' }] }] })
  assert.doesNotMatch(setup, /aria-label="hooks.Setup.0.hooks.0 处理类型"/)
  t.diagnostic(count + ' event and handler combinations')
})

test('hook form hides event-incompatible options and explains event rules', () => {
  const html = (event, extra = {}) =>
    render('hooks', {
      [event]: [
        {
          hooks: [
            { type: 'command', command: 'echo example', statusMessage: 'running', ...extra },
          ],
        },
      ],
    })
  const fileChanged = render('hooks', {
    FileChanged: [{ matcher: '.envrc|.env', hooks: [{ type: 'command', command: 'echo x' }] }],
  })
  assert.match(fileChanged, /监听文件名/)
  assert.match(fileChanged, /文件名列表/)
  assert.doesNotMatch(html('Notification'), /aria-label="hooks\.Notification\.0\.hooks\.0\.if"/)
  const pre = html('PreToolUse')
  assert.match(pre, /aria-label="hooks\.PreToolUse\.0\.hooks\.0\.if"/)
  assert.match(pre, /placeholder="Edit\(\*\.ts\)"/)
  assert.match(html('PreSkillShellCommand'), /placeholder="Bash\(git \*\)"/)
  const interrupt = html('Interrupt')
  assert.doesNotMatch(interrupt, /aria-label="hooks\.Interrupt\.0\.hooks\.0\.async"/)
  assert.doesNotMatch(interrupt, /aria-label="hooks\.Interrupt\.0\.hooks\.0\.asyncRewake"/)
  assert.match(html('Stop'), /aria-label="hooks\.Stop\.0\.hooks\.0\.async"/)
  const session = render('hooks', {
    SessionStart: [{ hooks: [{ type: 'mcp_tool', server: 'note', tool: 'list' }] }],
  })
  assert.match(session, /启动时 MCP 尚未连接/)
  const withArgs = html('PreToolUse', { args: ['check.js'] })
  assert.doesNotMatch(withArgs, /aria-label="hooks\.PreToolUse\.0\.hooks\.0\.shell"/)
  assert.match(withArgs, /填写 args 后直接启动程序/)
  assert.match(html('PreToolUse'), /aria-label="hooks\.PreToolUse\.0\.hooks\.0\.shell"/)
  assert.match(html('Interrupt', { async: true }), /aria-label="hooks\.Interrupt\.0\.hooks\.0\.async"/)
  assert.match(
    html('Notification', { if: 'Bash(git *)' }),
    /aria-label="hooks\.Notification\.0\.hooks\.0\.if"/,
  )
})

test('MCP server editors expose the right fields for managed and local transports', () => {
  for (const managed of [false, true]) {
    const key = managed ? 'managedMcpServers' : 'mcpServers'
    const transports = variants(mcpSchema(managed).additionalProperties)
    assert.equal(transports.length, managed ? 3 : 5)
    for (const spec of transports) {
      const item = initial(spec)
      const prop = item.type === 'stdio' ? 'command' : 'url'
      const html = render(key, { sample: item })
      assert.ok(html.includes('aria-label="' + key + '.sample.' + prop + '"'), item.type)
      if (managed) assert.doesNotMatch(html, />stdio<|>ws</)
    }
  }
  assert.match(
    render('mcpServers', { legacy: { command: 'example' } }),
    /aria-label="mcpServers.legacy.command"/,
  )
})

test('all environment keys can be edited, with passwords and header values masked', () => {
  const env = Object.fromEntries(envVars.map((v) => [v.key, 'test']))
  const html = render('env', env)
  for (const { key } of envVars) assert.ok(html.includes('aria-label="' + key + '"'), key)
  assert.match(html, /<input [^>]*aria-label="ANTHROPIC_API_KEY"[^>]*type="password"/)
  const http = render('mcpServers', {
    remote: { type: 'http', url: 'https://example.org', headers: { Auth: 'test' } },
  })
  assert.match(http, /<input [^>]*aria-label="mcpServers.remote.headers.Auth"[^>]*type="password"/)
  assert.match(render('env', {}, 'ANTHROPIC_API_KEY'), /aria-label="添加变量 ANTHROPIC_API_KEY"/)
})
