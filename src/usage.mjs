export function formatTokens(value) {
  const n = Number(value) || 0
  if (Math.abs(n) < 1000) return String(Math.round(n))
  const units = ['K', 'M', 'B', 'T']
  let scaled = n
  let index = -1
  do {
    scaled /= 1000
    index += 1
  } while (Math.abs(scaled) >= 1000 && index < units.length - 1)
  let rounded = Number(scaled.toFixed(1))
  if (Math.abs(rounded) >= 1000 && index < units.length - 1) {
    index += 1
    rounded = Number((scaled / 1000).toFixed(1))
  }
  const text = String(rounded).replace(/\.0$/, '')
  return text + units[index]
}

export function formatExact(value) {
  const n = Math.round(Number(value) || 0)
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

export function formatPercent(rate) {
  if (rate == null || Number.isNaN(Number(rate))) return '—'
  const text = (Number(rate) * 100).toFixed(1).replace(/\.0$/, '')
  return text + '%'
}

export function heatLevel(totalTokens, maxTokens) {
  if (!(totalTokens > 0) || !(maxTokens > 0)) return 0
  return Math.min(4, Math.ceil((4 * totalTokens) / maxTokens))
}

function parseDate(date) {
  return new Date(date + 'T00:00:00Z')
}

function mondayIndex(date) {
  return (parseDate(date).getUTCDay() + 6) % 7
}

export function buildHeatmapWeeks(days) {
  const list = Array.isArray(days) ? days : []
  const max = list.reduce((m, d) => Math.max(m, Number(d?.totalTokens) || 0), 0)
  if (!list.length) return { weeks: [], monthLabels: [], max: 0 }
  const padStart = mondayIndex(list[0].date)
  const cells = Array.from({ length: padStart }, () => null).concat(list)
  while (cells.length % 7) cells.push(null)
  const weeks = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  const monthLabels = []
  const labeledWeeks = new Set()
  list.forEach((day, i) => {
    const week = Math.floor((padStart + i) / 7)
    const month = day.date.slice(5, 7)
    const isFirst = i === 0
    const isMonthStart = day.date.slice(8, 10) === '01'
    if ((isFirst || isMonthStart) && !labeledWeeks.has(week)) {
      labeledWeeks.add(week)
      monthLabels.push({ week, label: `${Number(month)}月` })
    }
  })
  return { weeks, monthLabels, max }
}

export function buildTrend(days, maxBars = 92) {
  const list = Array.isArray(days) ? days : []
  if (!list.length) return []
  if (list.length <= maxBars) {
    return list.map((d) => ({
      key: d.date,
      label: d.date.slice(5),
      startDate: d.date,
      endDate: d.date,
      requests: Number(d.requests) || 0,
      totalTokens: Number(d.totalTokens) || 0,
    }))
  }
  const bars = []
  let current = null
  for (const d of list) {
    const monday = mondayIndex(d.date) === 0
    if (!current || monday) {
      current = {
        key: d.date,
        label: d.date.slice(5),
        startDate: d.date,
        endDate: d.date,
        requests: 0,
        totalTokens: 0,
      }
      bars.push(current)
    }
    current.endDate = d.date
    current.requests += Number(d.requests) || 0
    current.totalTokens += Number(d.totalTokens) || 0
  }
  return bars
}

export function paginate(items, page = 0, pageSize = 20) {
  const list = Array.isArray(items) ? items : []
  const size = Math.max(1, Math.trunc(Number(pageSize)) || 1)
  const total = list.length
  const pages = Math.max(1, Math.ceil(total / size))
  const requested = Math.trunc(Number(page)) || 0
  const current = Math.min(Math.max(0, requested), pages - 1)
  const start = current * size
  const end = Math.min(start + size, total)
  return { items: list.slice(start, end), page: current, pages, total, start, end }
}

export function createUsageCache(fetcher) {
  const cache = new Map()
  let epoch = 0
  return {
    peek(days) {
      const key = days || 0
      return cache.has(key) ? cache.get(key) : undefined
    },
    async fetch(days, { force = false } = {}) {
      const key = days || 0
      if (!force && cache.has(key)) return cache.get(key)
      if (force) epoch += 1
      const myEpoch = epoch
      const data = await fetcher(key === 0 ? null : key)
      if (myEpoch === epoch) {
        if (force) cache.clear()
        cache.set(key, data)
      }
      return data
    },
  }
}
