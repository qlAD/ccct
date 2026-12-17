import test from 'node:test'
import assert from 'node:assert/strict'
import { navItems, navSections, navTop, pageTitles } from '../src/navigation.mjs'

test('sidebar keeps the five agreed sections with all 29 entries', () => {
  assert.deepEqual(navTop.map((i) => i.id), ['overview'])
  assert.equal(navTop[0].title, '概览')
  assert.equal(navItems[0].id, 'overview')
  assert.deepEqual(
    navSections.map((s) => s.label),
    ['基础配置', '能力扩展', '个性化', '账户与系统', '工具与参考'],
  )
  const expected = {
    基础配置: ['common', 'model', 'permissions', 'sandbox', 'env'],
    能力扩展: ['mcp', 'hooks', 'plugins', 'agents', 'extensions'],
    个性化: ['memory', 'interface', 'keybindings', 'instructions', 'global', 'git'],
    账户与系统: ['auth', 'privacy', 'remote', 'updates', 'tools', 'enterprise'],
    工具与参考: ['all', 'guide', 'profiles', 'history', 'command', 'docs'],
  }
  for (const section of navSections) {
    assert.deepEqual(section.items.map((i) => i.id), expected[section.label])
    for (const item of section.items) {
      assert.ok(item.title.trim(), item.id)
      assert.ok(item.description.trim(), item.id)
      assert.ok(item.kind === 'page' || item.kind === 'action', item.id)
    }
  }
  assert.equal(navItems.length, 29)
  assert.equal(new Set(navItems.map((i) => i.id)).size, 29)
  assert.equal(pageTitles.model, '模型与响应')
  assert.equal(pageTitles.permissions, '权限管理')
  assert.equal(pageTitles.sandbox, '沙箱安全')
  assert.equal(pageTitles.hooks, 'Hooks 钩子')
  assert.equal(pageTitles.guide, '参考中心')
})

test('action entries carry their destination', () => {
  const actions = Object.fromEntries(
    navItems.filter((i) => i.kind === 'action').map((i) => [i.id, i]),
  )
  assert.deepEqual(Object.keys(actions).sort(), ['command', 'docs', 'history', 'profiles'])
  assert.equal(actions.docs.href, 'https://code.claude.com/docs/en/settings-reference')
  for (const id of ['profiles', 'history', 'command']) assert.equal(actions[id].href, undefined)
})
