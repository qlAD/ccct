import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/editors/Builders.jsx', import.meta.url))],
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
const { Plugins, ModelSettings } = await import(url)

function render(component, props) {
  return renderToStaticMarkup(createElement(component, { ...props, notify: () => {} }))
}

test('plugins builder lists plugins, marketplace sources and CLI commands', () => {
  const data = {
    enabledPlugins: { 'review@official': true, 'legacy@team': false, 'not-an-id': true },
    extraKnownMarketplaces: {
      team: { source: { source: 'github', repo: 'owner/repo' }, autoUpdate: true },
      inline: {
        source: {
          source: 'settings',
          name: 'inline',
          plugins: [{ name: 'a', source: { source: 'github', repo: 'x/y' } }],
        },
      },
      custom: { source: { source: 'weird' } },
    },
  }
  const html = render(Plugins, { data, setData: () => {}, scope: 'project' })
  assert.match(html, /插件启用状态/)
  assert.match(html, /插件市场/)
  assert.match(html, /终端命令/)
  assert.match(html, /aria-label="review@official 启用状态"/)
  assert.match(html, /aria-label="legacy@team 启用状态"/)
  assert.match(html, /aria-label="市场名称"/)
  assert.match(html, /aria-label="来源类型"/)
  assert.match(html, /aria-label="来源值"/)
  assert.match(html, /aria-label="自动更新"/)
  for (const type of ['github', 'git', 'url', 'npm', 'hostPattern', 'file', 'directory', 'settings']) {
    assert.match(html, new RegExp('value="' + type + '"'))
  }
  assert.match(html, /GitHub 仓库 · owner\/repo/)
  assert.match(html, /内联清单 · 1 项插件/)
  assert.match(html, /自定义来源/)
  assert.match(html, /自动更新/)
  assert.match(html, /claude plugin install review@official --scope project/)
  assert.match(html, /aria-label="复制插件命令"/)
  assert.match(html, /aria-label="选择插件命令"/)
  assert.match(html, /aria-label="not-an-id 启用状态"/)
  assert.doesNotMatch(html, /claude plugin (?:install|update|uninstall|enable|disable) not-an-id/)
})

test('plugins builder handles compatibility marketplaces key and missing plugins', () => {
  const withAdditional = render(Plugins, {
    data: { additionalMarketplaces: { local: { source: { source: 'directory', path: './plugins' } } } },
    setData: () => {},
    scope: 'user',
  })
  assert.match(withAdditional, /本地目录 · \.\/plugins/)
  assert.match(withAdditional, /claude plugin list/)
  assert.doesNotMatch(withAdditional, /aria-label="选择插件"/)
})

test('model settings builder edits per-model effort and preserves extra fields', () => {
  const data = {
    modelSettings: {
      'claude-opus-5-5': {
        effortLevel: 'xhigh',
        maxEffortLevel: 'max',
        autoCompactWindow: 'auto',
      },
    },
  }
  const html = render(ModelSettings, { data, setData: () => {} })
  assert.match(html, /按模型设置思考强度/)
  assert.match(html, /claude-opus-5-5/)
  assert.match(html, /aria-label="claude-opus-5-5 思考强度"/)
  assert.match(html, /最高 max · 压缩窗口 auto/)
  assert.match(html, /aria-label="模型 ID"/)
  assert.match(html, /aria-label="新模型的思考强度"/)
  assert.match(html, /value="xhigh" selected=""/)
  const empty = render(ModelSettings, { data: {}, setData: () => {} })
  assert.match(empty, /还没有按模型覆盖的思考强度/)
  assert.match(empty, /Opus 5\.5、Sonnet 5\.5 和 Haiku 5\.5/)
})
