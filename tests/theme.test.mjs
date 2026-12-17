import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
const editors = fs.readFileSync(new URL('../src/editors/editors.css', import.meta.url), 'utf8')
const stripRoot = (text) =>
  text.replace(/:root(?:\[data-theme=['"]?dark['"]?\])?\s*\{[^{}]*\}/g, '')

test('all color literals live inside theme token blocks', () => {
  for (const [name, source] of [['styles.css', css], ['editors.css', editors]]) {
    const rules = stripRoot(source)
    assert.doesNotMatch(rules, /#[0-9a-fA-F]{3,8}\b/, name + ' has a hard-coded hex color')
    assert.doesNotMatch(rules, /\b(?:rgb|rgba|hsl|hsla)\(/, name + ' has a hard-coded color function')
    assert.doesNotMatch(
      rules,
      /\b(?:background|color|border(?:-color)?|fill|stroke)\s*:\s*(?:white|black)\b/i,
      name + ' has a hard-coded keyword color',
    )
  }
})

test('dark theme defines the core palette and color-scheme', () => {
  const dark = css.match(/:root\[data-theme=['"]?dark['"]?\]\s*\{([^{}]*)\}/)
  assert.ok(dark, 'dark token block exists')
  assert.match(css, /color-scheme:\s*light/)
  assert.match(dark[1], /color-scheme:\s*dark/)
  for (const token of [
    '--text',
    '--secondary',
    '--muted',
    '--hint',
    '--line',
    '--faint',
    '--accent',
    '--ink',
    '--tint',
    '--success',
    '--bad',
    '--paper',
    '--nav',
    '--surface',
    '--soft',
    '--field',
    '--hover',
    '--heat-0',
    '--heat-4',
  ]) {
    assert.match(dark[1], new RegExp(token + '\\s*:'), token)
  }
})
