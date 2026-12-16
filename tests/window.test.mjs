import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

async function loadWindowModule() {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../src/window.jsx', import.meta.url))],
    platform: 'node',
    format: 'esm',
    jsx: 'automatic',
    bundle: true,
    write: false,
    loader: { '.css': 'empty' },
    plugins: [
      {
        name: 'external-ui',
        setup(b) {
          b.onResolve({ filter: /^(react(\/.*)?|lucide-react)$/ }, ({ path }) => ({
            path: import.meta.resolve(path),
            external: true,
          }))
        },
      },
    ],
  })
  const url = 'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  return import(url)
}

test('main window removes native frame and grants window controls', async () => {
  const conf = JSON.parse(
    await readFile(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'),
  )
  assert.equal(conf.app.windows[0].label, 'main')
  assert.equal(conf.app.windows[0].decorations, false)

  const capability = JSON.parse(
    await readFile(new URL('../src-tauri/capabilities/default.json', import.meta.url), 'utf8'),
  )
  for (const permission of [
    'core:window:allow-minimize',
    'core:window:allow-toggle-maximize',
    'core:window:allow-close',
    'core:window:allow-start-dragging',
    'core:window:allow-is-maximized',
  ]) {
    assert.ok(capability.permissions.includes(permission), permission)
  }
})

test('window controls render accessible minimize maximize and close buttons', async () => {
  const { WindowControls } = await loadWindowModule()
  const html = renderToStaticMarkup(createElement(WindowControls))
  assert.match(html, /aria-label="窗口控制"/)
  assert.match(html, /title="最小化"/)
  assert.match(html, /title="最大化"/)
  assert.match(html, /title="关闭"/)
  assert.match(html, /class="winBtn winClose"/)
  assert.doesNotMatch(html, /title="还原"/)
})
