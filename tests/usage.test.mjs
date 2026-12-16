import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildHeatmapWeeks,
  buildTrend,
  createUsageCache,
  formatExact,
  formatPercent,
  formatTokens,
  heatLevel,
} from '../src/usage.mjs'

test('formatTokens / formatExact / formatPercent', () => {
  assert.equal(formatTokens(0), '0')
  assert.equal(formatTokens(999), '999')
  assert.equal(formatTokens(1000), '1K')
  assert.equal(formatTokens(1234), '1.2K')
  assert.equal(formatTokens(1234567), '1.2M')
  assert.equal(formatTokens(1e9), '1B')
  assert.equal(formatExact(1234567), '1,234,567')
  assert.equal(formatPercent(null), '—')
  assert.equal(formatPercent(0.5), '50%')
  assert.equal(formatPercent(0.1234), '12.3%')
})

test('heatLevel maps to 0..4', () => {
  assert.equal(heatLevel(0, 100), 0)
  assert.equal(heatLevel(10, 0), 0)
  assert.equal(heatLevel(1, 100), 1)
  assert.equal(heatLevel(25, 100), 1)
  assert.equal(heatLevel(26, 100), 2)
  assert.equal(heatLevel(50, 100), 2)
  assert.equal(heatLevel(100, 100), 4)
})

test('buildHeatmapWeeks aligns Monday-first columns and month labels', () => {
  const days = ['2026-12-14', '2026-12-15', '2026-12-16'].map((date, i) => ({
    date,
    totalTokens: i * 5,
  }))
  const { weeks, monthLabels, max } = buildHeatmapWeeks(days)
  assert.equal(weeks.length, 1)
  assert.equal(weeks[0][0].date, '2026-12-14')
  assert.equal(weeks[0][2].date, '2026-12-16')
  assert.equal(weeks[0][3], null)
  assert.equal(max, 10)
  assert.deepEqual(monthLabels, [{ week: 0, label: '12月' }])
  const single = buildHeatmapWeeks([{ date: '2026-12-16', totalTokens: 3 }])
  assert.equal(single.weeks.length, 1)
  assert.equal(single.weeks[0][2].date, '2026-12-16')
  assert.equal(single.weeks[0][0], null)
})

test('createUsageCache clears other ranges after a forced refresh and ignores stale in-flight responses', async () => {
  const pending = []
  const fetcher = (days) =>
    new Promise((resolve, reject) => {
      pending.push({ days, resolve, reject })
    })
  const cache = createUsageCache(fetcher)
  const p1 = cache.fetch(365)
  assert.equal(pending.length, 1)
  const p2 = cache.fetch(30, { force: true })
  assert.equal(pending.length, 2)
  pending[1].resolve({ tag: 'fresh30' })
  assert.deepEqual(await p2, { tag: 'fresh30' })
  pending[0].resolve({ tag: 'stale365' })
  assert.deepEqual(await p1, { tag: 'stale365' })
  const p3 = cache.fetch(365)
  assert.equal(pending.length, 3)
  pending[2].resolve({ tag: 'new365' })
  assert.deepEqual(await p3, { tag: 'new365' })
  assert.deepEqual(await cache.fetch(30), { tag: 'fresh30' })
  assert.equal(pending.length, 3)
  assert.deepEqual(cache.peek(30), { tag: 'fresh30' })
  assert.equal(cache.peek(90), undefined)
})

test('buildTrend keeps short ranges daily and aggregates long ranges weekly', () => {
  const daily = Array.from({ length: 10 }, (_, i) => ({
    date: `2026-12-${String(i + 1).padStart(2, '0')}`,
    requests: 1,
    totalTokens: 10,
  }))
  const short = buildTrend(daily)
  assert.equal(short.length, 10)
  assert.deepEqual(short[0], {
    key: '2026-12-01',
    label: '12-01',
    startDate: '2026-12-01',
    endDate: '2026-12-01',
    requests: 1,
    totalTokens: 10,
  })
  const long = Array.from({ length: 30 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10),
    requests: 1,
    totalTokens: 10,
  }))
  const weekly = buildTrend(long, 7)
  assert.ok(weekly.length <= 7 && weekly.length >= 4)
  assert.equal(
    weekly.reduce((s, b) => s + b.totalTokens, 0),
    300,
  )
  assert.equal(
    weekly.reduce((s, b) => s + b.requests, 0),
    30,
  )
})

import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/usage.jsx', import.meta.url))],
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
  loader: { '.css': 'empty' },
  plugins: [
    {
      name: 'external-ui',
      setup(b) {
        b.onResolve({ filter: /^(react|react-dom|lucide-react)$/ }, ({ path }) => ({
          path: import.meta.resolve(path),
          external: true,
        }))
      },
    },
  ],
})
const { Overview, UsagePage } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)

function dates(count, end = '2026-12-16') {
  const endMs = Date.parse(end + 'T00:00:00Z')
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(endMs - (count - 1 - i) * 86400000).toISOString().slice(0, 10)
    return {
      date: d,
      requests: 2,
      sessions: 1,
      inputTokens: 10,
      outputTokens: 5,
      cacheCreationTokens: 1,
      cacheReadTokens: 4,
      totalTokens: 20,
    }
  })
}
function sample(overrides = {}) {
  return {
    range: { days: 30, start: '2026-11-17', end: '2026-12-16' },
    summary: {
      requests: 7,
      sessions: 3,
      inputTokens: 100,
      outputTokens: 50,
      cacheCreationTokens: 10,
      cacheReadTokens: 400,
      totalTokens: 560,
      cacheHitRate: 0.4,
    },
    daily: dates(30),
    heatmap: { start: '2025-12-11', end: '2026-12-16', days: dates(371) },
    models: [
      {
        name: 'claude-sonnet-4',
        requests: 4,
        sessions: 2,
        inputTokens: 60,
        outputTokens: 30,
        cacheCreationTokens: 5,
        cacheReadTokens: 250,
        totalTokens: 345,
      },
    ],
    projects: [
      {
        name: '/work/app',
        requests: 4,
        sessions: 2,
        inputTokens: 60,
        outputTokens: 30,
        cacheCreationTokens: 5,
        cacheReadTokens: 250,
        totalTokens: 345,
      },
    ],
    sessions: [
      {
        sessionId: 'abc12345-0000-4000-8000-000000000000',
        project: '/work/app',
        firstAt: 1765900000000,
        lastAt: 1765903600000,
        requests: 4,
        inputTokens: 60,
        outputTokens: 30,
        cacheCreationTokens: 5,
        cacheReadTokens: 250,
        totalTokens: 345,
      },
    ],
    warnings: [],
    ...overrides,
  }
}
function emptySample() {
  const zeroDay = { ...dates(1)[0], requests: 0, sessions: 0, inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, totalTokens: 0 }
  return sample({
    summary: {
      requests: 0,
      sessions: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      totalTokens: 0,
      cacheHitRate: null,
    },
    daily: [zeroDay],
    heatmap: { start: '2025-12-11', end: '2026-12-16', days: dates(371).map((d) => ({ ...d, requests: 0, sessions: 0, inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, totalTokens: 0 })) },
    models: [],
    projects: [],
    sessions: [],
  })
}

test('Overview renders metrics, heatmap cells, detail entry and empty/loading/error states', () => {
  const html = renderToStaticMarkup(createElement(Overview, { data: sample(), loading: false, error: '' }))
  for (const text of ['概览', 'Token 热力图', '560', '请求数', '会话数', '缓存命中率', '查看用量明细']) {
    assert.ok(html.includes(text), text)
  }
  assert.equal((html.match(/class="hmCell/g) || []).length, 371)
  assert.match(html, /aria-label="2026-12-16：[^"]*20/)
  const empty = renderToStaticMarkup(createElement(Overview, { data: emptySample(), loading: false, error: '' }))
  assert.ok(empty.includes('尚未在本机找到 Claude Code 会话记录'))
  assert.ok(empty.includes('~/.claude/projects'))
  const rangeEmpty = emptySample()
  rangeEmpty.heatmap.days = rangeEmpty.heatmap.days.map((d, i) =>
    i === 0 ? { ...d, totalTokens: 20, requests: 2 } : d,
  )
  const scoped = renderToStaticMarkup(createElement(Overview, { data: rangeEmpty, loading: false, error: '' }))
  assert.ok(scoped.includes('近 12 个月暂无用量记录'))
  assert.ok(!scoped.includes('尚未在本机找到 Claude Code 会话记录'))
  const loading = renderToStaticMarkup(createElement(Overview, { data: null, loading: true, error: '' }))
  assert.ok(loading.includes('正在扫描本地会话记录'))
  const error = renderToStaticMarkup(createElement(Overview, { data: null, loading: false, error: '读取失败' }))
  assert.ok(error.includes('读取失败'))
  assert.ok(error.includes('重试'))
  const refreshError = renderToStaticMarkup(
    createElement(Overview, { data: sample(), loading: false, error: '刷新失败', onRefresh() {} }),
  )
  assert.ok(refreshError.includes('刷新失败'))
  assert.ok(refreshError.includes('重试'))
})

test('UsagePage renders range controls and breakdowns; only selected range is aria-pressed', () => {
  const html = renderToStaticMarkup(
    createElement(UsagePage, { data: sample(), loading: false, error: '', days: 30, onDays() {}, onRefresh() {} }),
  )
  for (const text of [
    '用量统计',
    '近 7 天',
    '近 30 天',
    '近 90 天',
    '近 12 个月',
    '全部时间',
    'Token 构成',
    '按日趋势',
    '按模型',
    '按项目',
    '最近会话',
    'claude-sonnet-4',
    '/work/app',
    'abc12345',
  ]) {
    assert.ok(html.includes(text), text)
  }
  assert.equal((html.match(/aria-pressed="true"/g) || []).length, 1)
  assert.match(html, /aria-pressed="true">近 30 天/)
  const empty = renderToStaticMarkup(
    createElement(UsagePage, { data: emptySample(), loading: false, error: '', days: 30, onDays() {}, onRefresh() {} }),
  )
  assert.ok(empty.includes('该时间范围内暂无用量记录'))
  assert.ok(empty.includes('请求数'))
  const allTimeEmpty = emptySample()
  allTimeEmpty.range = { days: null, start: '2026-12-16', end: '2026-12-16' }
  const machineEmpty = renderToStaticMarkup(
    createElement(UsagePage, { data: allTimeEmpty, loading: false, error: '', days: 0, onDays() {}, onRefresh() {} }),
  )
  assert.ok(machineEmpty.includes('尚未在本机找到 Claude Code 会话记录'))
  assert.ok(machineEmpty.includes('~/.claude/projects'))
  const error = renderToStaticMarkup(
    createElement(UsagePage, { data: null, loading: false, error: '读取失败', days: 30, onDays() {}, onRefresh() {} }),
  )
  assert.ok(error.includes('读取失败'))
  assert.ok(error.includes('重试'))
  const refreshError = renderToStaticMarkup(
    createElement(UsagePage, {
      data: sample(),
      loading: false,
      error: '刷新失败',
      days: 30,
      onDays() {},
      onRefresh() {},
    }),
  )
  assert.ok(refreshError.includes('刷新失败'))
  assert.ok(refreshError.includes('重试'))
})
