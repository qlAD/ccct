import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const pages = [
  'index.html',
  'getting-started.html',
  'scopes.html',
  'validation.html',
  'faq.html',
  'contributing.html',
]
const assets = ['docs.css', 'architecture.svg', 'data-flow.svg', 'mark.svg', 'preview.png']

function buildDocs(out) {
  return spawnSync(process.execPath, [path.join(root, 'scripts/build-docs.mjs'), '--out', out], {
    cwd: root,
    encoding: 'utf8',
  })
}

test('docs site builds bilingual pages with working local links', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ccct-docs-'))
  try {
    const result = buildDocs(out)
    assert.equal(result.status, 0, result.stderr || result.stdout)

    for (const page of pages) {
      for (const file of [path.join(out, page), path.join(out, 'en', page)]) {
        assert.ok(fs.existsSync(file), `missing page ${path.relative(out, file)}`)
      }
    }
    for (const asset of assets) {
      assert.ok(fs.existsSync(path.join(out, 'assets', asset)), `missing asset ${asset}`)
    }

    const htmlFiles = []
    for (const dir of [out, path.join(out, 'en')]) {
      for (const name of fs.readdirSync(dir)) {
        if (name.endsWith('.html')) htmlFiles.push(path.join(dir, name))
      }
    }
    assert.equal(htmlFiles.length, pages.length * 2)

    for (const file of htmlFiles) {
      const html = fs.readFileSync(file, 'utf8')
      assert.match(html, /<html lang="(zh-CN|en)">/)
      assert.match(html, /class="lang-switch"/)
      assert.match(html, /aria-current="page"/)
      assert.doesNotMatch(html, /\u0000/)
      for (const match of html.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
        const target = match[1]
        if (/^(?:https?:|mailto:|#)/.test(target)) continue
        const local = target.split('#')[0].split('?')[0]
        if (!local) continue
        assert.ok(!local.endsWith('.md'), `unconverted markdown link: ${local}`)
        const resolved = path.resolve(path.dirname(file), local)
        assert.ok(
          fs.existsSync(resolved),
          `${path.relative(out, file)} -> missing ${target}`,
        )
      }
    }

    const scopes = fs.readFileSync(path.join(out, 'scopes.html'), 'utf8')
    assert.match(scopes, /<table>/)
    assert.match(scopes, /managed-settings\.json/)
    const validation = fs.readFileSync(path.join(out, 'validation.html'), 'utf8')
    assert.match(validation, /<img src="assets\/data-flow\.svg"/)
    const faq = fs.readFileSync(path.join(out, 'faq.html'), 'utf8')
    for (const keyword of ['CLAUDE_CONFIG_DIR', '--home', 'WebKitGTK', 'Windows', '检查更新', 'AppImage']) {
      assert.ok(faq.includes(keyword), `FAQ missing keyword ${keyword}`)
    }
    const faqEn = fs.readFileSync(path.join(out, 'en', 'faq.html'), 'utf8')
    for (const keyword of ['CLAUDE_CONFIG_DIR', '--home', 'WSL', 'Windows', 'Check for Updates', 'AppImage']) {
      assert.ok(faqEn.includes(keyword), `English FAQ missing keyword ${keyword}`)
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true })
  }
})
