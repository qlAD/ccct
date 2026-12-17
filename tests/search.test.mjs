import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSearchIndex, searchItems, SEARCH_LIMIT } from '../src/search.mjs'
import { navItems } from '../src/navigation.mjs'
import { entries, envVars } from '../shared/catalog.mjs'

const index = buildSearchIndex()

test('index covers pages, actions, settings, env vars and guide entries', () => {
  const types = new Set(index.map((i) => i.type))
  for (const type of ['功能', '操作', '设置', '变量', '文档', '会话命令', '终端命令', 'CLI 参数', 'Hook 事件']) {
    assert.ok(types.has(type), type)
  }
  assert.equal(index.filter((i) => i.type === '功能').length, navItems.filter((i) => i.kind === 'page').length)
  assert.equal(index.filter((i) => i.type === '操作').length, 4)
  assert.equal(index.filter((i) => i.type === '设置').length, entries.length)
  const vars = index.filter((i) => i.type === '变量')
  assert.equal(vars.length, envVars.length)
  assert.equal(new Set(vars.map((i) => i.label)).size, envVars.length)
  assert.equal(index.filter((i) => i.action.type === 'guide' && i.action.tab === 'env').length, envVars.length)
})

test('empty query lists only pages and actions in section order', () => {
  const result = searchItems(index, '   ')
  assert.equal(result.length, navItems.length)
  assert.deepEqual(result.map((i) => i.label), navItems.map((i) => i.title))
  assert.ok(result.every((i) => i.type === '功能' || i.type === '操作'))
})

test('ranking prefers exact, then prefix, then contains, then description', () => {
  const items = [
    { type: '设置', label: '其他', detail: 'x', description: '包含 foo 的描述', action: {} },
    { type: '设置', label: '包含 foo', detail: 'y', description: '', action: {} },
    { type: '设置', label: 'foo bar', detail: 'z', description: '', action: {} },
    { type: '设置', label: 'foo', detail: '', description: '', action: {} },
  ]
  assert.deepEqual(searchItems(items, 'foo').map((i) => i.label), ['foo', 'foo bar', '包含 foo', '其他'])
  assert.deepEqual(searchItems(items, '描述 foo').map((i) => i.label), ['其他'])
  assert.deepEqual(searchItems(items, '['), [])
  assert.ok(searchItems(index, 'a').length <= SEARCH_LIMIT)
})

test('real results route to the right targets', () => {
  const env = searchItems(index, 'ANTHROPIC_API_KEY')[0]
  assert.equal(env.type, '变量')
  assert.deepEqual(env.action, { type: 'guide', tab: 'env', q: 'ANTHROPIC_API_KEY' })
  const event = searchItems(index, 'SessionStart')[0]
  assert.equal(event.type, 'Hook 事件')
  assert.deepEqual(event.action, { type: 'guide', tab: 'events', q: 'SessionStart' })
  const model = searchItems(index, 'model').find((i) => i.type === '设置' && i.detail === 'model')
  assert.deepEqual(model.action, { type: 'setting', key: 'model' })
  assert.deepEqual(searchItems(index, '概览')[0].action, { type: 'page', page: 'overview' })
})
