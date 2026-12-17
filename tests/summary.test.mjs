import test from 'node:test'
import assert from 'node:assert/strict'
import { removalPrompt, summaryValue, typeLabel } from '../src/summary.mjs'

test('summary values never echo arbitrary strings, paths, commands or credentials', () => {
  assert.equal(summaryValue('apiKeyHelper', { type: 'string' }, '/opt/secret-runner'), '已配置')
  assert.equal(summaryValue('env', { type: 'object' }, { ANTHROPIC_API_KEY: 'sk-ant-secret' }), '1 项')
  assert.equal(summaryValue('remote', { type: 'string' }, 'https://user:pass@example.org'), '已配置')
  assert.equal(summaryValue('model', { type: 'string' }, 'custom-secret-model'), '已配置')
  assert.equal(summaryValue('model', { type: 'string' }, 'sonnet', { sonnet: 'Claude Sonnet' }), 'Claude Sonnet')
  assert.equal(summaryValue('theme', { type: 'string', enum: ['dark', 'light'] }, 'dark', { dark: '深色' }), '深色')
  assert.equal(summaryValue('strict', { type: 'string', enum: ['a', 'b'] }, 'b'), 'b')
  assert.equal(summaryValue('flag', { type: 'boolean' }, true), '开启')
  assert.equal(summaryValue('flag', { type: 'boolean' }, false), '关闭')
  assert.equal(summaryValue('count', { type: 'number' }, 30), '30')
  assert.equal(summaryValue('list', { type: 'array' }, ['a', 'b', 'c']), '3 项')
  assert.equal(summaryValue('list', { type: 'array' }, []), '0 项')
  assert.equal(summaryValue('empty', {}, undefined), '')
  assert.equal(typeLabel({ type: 'string' }), '文本')
  assert.equal(typeLabel({ type: 'boolean' }), '开关')
  assert.equal(typeLabel({ type: 'array' }), '列表')
  assert.equal(typeLabel({ type: 'object' }), '对象')
  assert.equal(typeLabel({ enum: ['a', 'b'] }), '选项')
  assert.equal(typeLabel({ anyOf: [] }), '复合')
})

test('removal prompts mention child settings when the value is non-empty', () => {
  assert.equal(removalPrompt('model', undefined, false).title, '移除此设置？')
  assert.equal(removalPrompt('model', 'sonnet', false).title, '移除此设置？')
  assert.equal(removalPrompt('permissions', { allow: ['Read'] }, false).title, '同时移除所有子项？')
  assert.equal(removalPrompt('permissions', {}, true).title, '同时移除所有子项？')
  assert.match(removalPrompt('permissions', {}, true).body, /恢复为未设置/)
})
