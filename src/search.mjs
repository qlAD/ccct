import { entries, envVars } from '../shared/catalog.mjs'
import { guideData } from './guide.mjs'
import { navSections } from './navigation.mjs'

export const SEARCH_LIMIT = 80

const GUIDE_SOURCES = [
  ['docs', '文档'],
  ['commands', '会话命令'],
  ['cli', '终端命令'],
  ['flags', 'CLI 参数'],
  ['events', 'Hook 事件'],
]

export function buildSearchIndex() {
  const index = []
  for (const section of navSections) {
    for (const item of section.items) {
      if (item.kind === 'page') {
        index.push({
          type: '功能',
          label: item.title,
          detail: '',
          description: item.description || '',
          action: { type: 'page', page: item.id },
        })
      } else {
        index.push({
          type: '操作',
          label: item.title,
          detail: '',
          description: item.description || '',
          action:
            item.id === 'docs'
              ? { type: 'action', action: 'docs', href: item.href }
              : { type: 'action', action: item.id },
        })
      }
    }
  }
  for (const entry of entries) {
    index.push({
      type: '设置',
      label: entry.title,
      detail: entry.key,
      description: entry.description || '',
      action: { type: 'setting', key: entry.key },
    })
  }
  for (const item of envVars) {
    index.push({
      type: '变量',
      label: item.key,
      detail: '',
      description: item.description || '',
      action: { type: 'guide', tab: 'env', q: item.key },
    })
  }
  for (const [tab, type] of GUIDE_SOURCES) {
    for (const item of guideData[tab] || []) {
      index.push({
        type,
        label: item.title,
        detail: item.name,
        description: item.description || '',
        action: { type: 'guide', tab, q: item.name },
      })
    }
  }
  return index
}

function scoreItem(item, q, terms) {
  const label = (item.label || '').toLowerCase()
  const detail = (item.detail || '').toLowerCase()
  const text = [label, detail, (item.description || '').toLowerCase(), (item.type || '').toLowerCase()].join(' ')
  if (!terms.every((term) => text.includes(term))) return -1
  if (label === q || detail === q) return 0
  if (label.startsWith(q) || detail.startsWith(q)) return 1
  if (label.includes(q) || detail.includes(q)) return 2
  return 3
}

export function searchItems(index, query) {
  const q = (query || '').trim().toLowerCase()
  if (!q) return index.filter((item) => item.type === '功能' || item.type === '操作')
  const terms = q.split(/\s+/).filter(Boolean)
  const matched = []
  index.forEach((item, order) => {
    const score = scoreItem(item, q, terms)
    if (score >= 0) matched.push({ item, score, order })
  })
  matched.sort((a, b) => a.score - b.score || a.order - b.order)
  return matched.slice(0, SEARCH_LIMIT).map((entry) => entry.item)
}
