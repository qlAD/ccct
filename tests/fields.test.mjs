import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/fields.jsx', import.meta.url))],
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
  loader: { '.css': 'empty' },
  plugins: [
    {
      name: 'external-ui',
      setup(b) {
        b.onResolve(
          { filter: /^(react|lucide-react|@tauri-apps\/api\/core)$/ },
          ({ path }) => ({
            path: import.meta.resolve(path),
            external: true,
          }),
        )
      },
    },
  ],
})
const url = 'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
const { Form, fields } = await import(url)

function render(props = {}) {
  return renderToStaticMarkup(
    createElement(Form, {
      page: 'all',
      scope: 'user',
      data: {},
      issues: [],
      search: '',
      navigate: () => {},
      focus: '',
      setData: () => {},
      notify: () => {},
      ...props,
    }),
  )
}

test('all settings page offers status filters and redacted summaries', () => {
  const html = render({
    data: {
      model: 'sonnet',
      env: { ANTHROPIC_API_KEY: 'secret-token-value' },
      apiKeyHelper: '/opt/secret-runner',
      permissions: { allow: ['Bash(git status)'] },
    },
  })
  assert.match(html, /当前范围 \(\d+\)/)
  assert.match(html, /已配置 \(4\)/)
  assert.match(html, /未配置 \(\d+\)/)
  assert.match(html, /仅参考 \(\d+\)/)
  assert.match(html, new RegExp('所有范围 \\(' + fields.length + '\\)'))
  assert.match(html, /Claude Sonnet/)
  assert.match(html, /1 项/)
  assert.match(html, /已配置/)
  assert.doesNotMatch(html, /secret-token-value/)
  assert.doesNotMatch(html, /secret-runner/)
  assert.doesNotMatch(html, /Bash\(git status\)/)
  assert.match(html, /aria-label="重置 env"/)
  assert.match(html, /未设置 · 文本/)
})

test('all settings reference view explains why entries are read-only', () => {
  const html = render({ scope: 'user', initialView: 'reference', data: {} })
  assert.match(html, /仅参考/)
  assert.match(html, /仅适用于托管策略，在当前用户级配置中不会生效。/)
  assert.match(html, /仅适用于全局偏好，在当前用户级配置中不会生效。/)
  assert.doesNotMatch(html, /aria-label="添加变量/)
})

test('all settings unset view lists compatible fields without configured ones', () => {
  const configured = render({
    initialView: 'unset',
    data: { model: 'sonnet', apiKeyHelper: '/opt/runner' },
  })
  assert.doesNotMatch(configured, />model</)
  assert.match(configured, />language</)
  assert.match(configured, /未设置 · 文本/)
})
