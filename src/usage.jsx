import React, { useState } from 'react'
import { Activity, ChevronLeft, ChevronRight, Flame, RefreshCw } from 'lucide-react'
import {
  buildHeatmapWeeks,
  buildTrend,
  formatExact,
  formatPercent,
  formatTokens,
  heatLevel,
  paginate,
} from './usage.mjs'

const RANGES = [
  [7, '近 7 天'],
  [30, '近 30 天'],
  [90, '近 90 天'],
  [365, '近 12 个月'],
  [0, '全部时间'],
]

const TOKEN_PARTS = [
  ['input', '输入', 'inputTokens'],
  ['output', '输出', 'outputTokens'],
  ['cache-write', '缓存写入', 'cacheCreationTokens'],
  ['cache-read', '缓存读取', 'cacheReadTokens'],
]

function num(value) {
  return Number(value) || 0
}

function formatTime(ms) {
  if (!ms) return '—'
  const d = new Date(Number(ms))
  if (Number.isNaN(d.getTime())) return '—'
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function positionTip(el) {
  if (typeof window === 'undefined' || !el) return { x: 160, y: 0 }
  const rect = el.getBoundingClientRect()
  const width = 260
  const x = Math.min(Math.max(rect.left + rect.width / 2, width / 2 + 8), window.innerWidth - width / 2 - 8)
  return { x, y: rect.top - 8 }
}

function FloatTip({ tip, children }) {
  if (!tip) return null
  return (
    <div className="usageTip" role="tooltip" style={{ left: tip.x, top: tip.y }}>
      {children}
    </div>
  )
}

function StateBlock({ loading, error, onRetry }) {
  if (loading) {
    return (
      <div className="usageState" role="status">
        <span className="usageSpinner" aria-hidden="true" />
        <p>正在扫描本地会话记录…</p>
      </div>
    )
  }
  if (error) {
    return (
      <div className="usageState usageError" role="alert">
        <p>{error}</p>
        <button type="button" className="btn" onClick={onRetry}>
          重试
        </button>
      </div>
    )
  }
  return null
}

function EmptyState({
  title = '尚未在本机找到 Claude Code 会话记录',
  hint = '已扫描 ~/.claude/projects（或 CLAUDE_CONFIG_DIR 下的 projects 目录）。开始使用 Claude Code 后，这里会自动汇总 token 与请求统计。数据只保存在本机。',
}) {
  return (
    <div className="usageState usageEmpty">
      <p>{title}</p>
      <p className="muted">{hint}</p>
    </div>
  )
}

function ErrorBanner({ error, onRetry }) {
  if (!error) return null
  return (
    <div className="usageState usageError" role="alert">
      <p>{error}</p>
      <button type="button" className="btn" onClick={onRetry}>
        重试
      </button>
    </div>
  )
}

function MetricCards({ summary }) {
  const s = summary || {}
  const items = [
    {
      label: '总 Token',
      value: formatTokens(num(s.totalTokens)),
      title: `精确值：${formatExact(num(s.totalTokens))}`,
      sub: `输入 ${formatTokens(num(s.inputTokens))} · 输出 ${formatTokens(num(s.outputTokens))} · 缓存写入 ${formatTokens(num(s.cacheCreationTokens))} · 缓存读取 ${formatTokens(num(s.cacheReadTokens))}`,
    },
    {
      label: '请求数',
      value: formatTokens(num(s.requests)),
      title: `精确值：${formatExact(num(s.requests))}`,
      sub: '去重后的模型响应次数',
    },
    {
      label: '会话数',
      value: formatTokens(num(s.sessions)),
      title: `精确值：${formatExact(num(s.sessions))}`,
      sub: '按会话 ID 去重',
    },
    {
      label: '缓存命中率',
      value: formatPercent(s.cacheHitRate),
      title: s.cacheHitRate == null ? '暂无缓存读取' : `缓存命中率 ${formatPercent(s.cacheHitRate)}`,
      sub: '缓存读取 /（输入 + 缓存写入 + 缓存读取）',
    },
  ]
  return (
    <section className="metricGrid" aria-label="核心指标">
      {items.map((item) => (
        <div className="card metricCard" key={item.label} title={item.title}>
          <span className="metricLabel">{item.label}</span>
          <strong className="metricValue">{item.value}</strong>
          <span className="metricSub">{item.sub}</span>
        </div>
      ))}
    </section>
  )
}

function Heatmap({ heatmap }) {
  const days = heatmap?.days || []
  const { weeks, monthLabels, max } = buildHeatmapWeeks(days)
  const [tip, setTip] = useState(null)
  const show = (day, el) => setTip({ day, ...positionTip(el) })
  const active = days.filter((d) => num(d.totalTokens) > 0 || num(d.requests) > 0)
  return (
    <div className="hmWrap">
      <div className="hmBody">
        <div className="hmWeekdays" aria-hidden="true">
          <span>一</span>
          <span />
          <span>三</span>
          <span />
          <span>五</span>
          <span />
          <span>日</span>
        </div>
        <div className="hmScroll">
          <div
            className="hmMonths"
            style={{ gridTemplateColumns: `repeat(${weeks.length}, 13px)` }}
            aria-hidden="true"
          >
            {monthLabels.map(({ week, label }) => (
              <span key={week} style={{ gridColumn: week + 1 }}>
                {label}
              </span>
            ))}
          </div>
          <div className="hmGrid" role="grid" aria-label="每日 Token 热力图">
            {weeks.map((week, wi) => (
              <React.Fragment key={wi}>
                {week.map((day, di) =>
                  day ? (
                    <button
                      type="button"
                      key={day.date}
                      className={`hmCell lvl-${heatLevel(num(day.totalTokens), max)}`}
                      aria-label={`${day.date}：总 Token ${formatExact(num(day.totalTokens))}，请求 ${formatExact(num(day.requests))} 次`}
                      onMouseEnter={(e) => show(day, e.currentTarget)}
                      onMouseLeave={() => setTip(null)}
                      onFocus={(e) => show(day, e.currentTarget)}
                      onBlur={() => setTip(null)}
                    />
                  ) : (
                    <span key={`pad-${wi}-${di}`} className="hmPad" aria-hidden="true" />
                  ),
                )}
              </React.Fragment>
            ))}
          </div>
        </div>
      </div>
      <div className="hmLegend">
        <span>少</span>
        {[0, 1, 2, 3, 4].map((level) => (
          <span key={level} className={`hmSwatch lvl-${level}`} aria-hidden="true" />
        ))}
        <span>多</span>
        <span className="hmLegendNote">按每日总 Token 分档</span>
      </div>
      {active.length > 0 && (
        <details className="usageTableDetails">
          <summary>查看每日数值</summary>
          <div className="usageTableScroll">
            <table className="usageTable">
              <thead>
                <tr>
                  <th>日期</th>
                  <th>总 Token</th>
                  <th>请求</th>
                  <th>输入</th>
                  <th>输出</th>
                  <th>缓存写入</th>
                  <th>缓存读取</th>
                </tr>
              </thead>
              <tbody>
                {active.map((d) => (
                  <tr key={d.date}>
                    <td>{d.date}</td>
                    <td>{formatExact(num(d.totalTokens))}</td>
                    <td>{formatExact(num(d.requests))}</td>
                    <td>{formatExact(num(d.inputTokens))}</td>
                    <td>{formatExact(num(d.outputTokens))}</td>
                    <td>{formatExact(num(d.cacheCreationTokens))}</td>
                    <td>{formatExact(num(d.cacheReadTokens))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <FloatTip tip={tip}>
        {tip && (
          <>
            <div className="tipDate">{tip.day.date}</div>
            <div className="tipMain">
              <strong>{formatExact(num(tip.day.totalTokens))}</strong> Token ·{' '}
              <strong>{formatExact(num(tip.day.requests))}</strong> 次请求
            </div>
            <div className="tipRows">
              <span>输入 {formatExact(num(tip.day.inputTokens))}</span>
              <span>输出 {formatExact(num(tip.day.outputTokens))}</span>
              <span>缓存写入 {formatExact(num(tip.day.cacheCreationTokens))}</span>
              <span>缓存读取 {formatExact(num(tip.day.cacheReadTokens))}</span>
            </div>
          </>
        )}
      </FloatTip>
    </div>
  )
}

function TrendChart({ days }) {
  const bars = buildTrend(days)
  const max = bars.reduce((m, b) => Math.max(m, num(b.totalTokens)), 0)
  const [tip, setTip] = useState(null)
  const show = (bar, el) => setTip({ bar, ...positionTip(el) })
  if (!bars.length) return <p className="muted">暂无每日数据</p>
  return (
    <div className="trendWrap">
      <div className="trendScroll">
        <div
          className="trendPlot"
          aria-label="每日总 Token 趋势"
          style={bars.length > 30 ? { minWidth: `${bars.length * 5}px` } : undefined}
        >
          {bars.map((bar) => (
            <button
              type="button"
              key={bar.key}
              className="trendBar"
              aria-label={`${bar.startDate === bar.endDate ? bar.startDate : `${bar.startDate} 至 ${bar.endDate}`}：总 Token ${formatExact(num(bar.totalTokens))}，请求 ${formatExact(num(bar.requests))} 次`}
              onMouseEnter={(e) => show(bar, e.currentTarget)}
              onMouseLeave={() => setTip(null)}
              onFocus={(e) => show(bar, e.currentTarget)}
              onBlur={() => setTip(null)}
            >
              <span
                className="trendFill"
                style={{ height: `${max ? (num(bar.totalTokens) / max) * 100 : 0}%` }}
              />
            </button>
          ))}
        </div>
      </div>
      <div className="trendAxis" aria-hidden="true">
        <span>{bars[0].startDate}</span>
        <span>{bars[bars.length - 1].endDate}</span>
      </div>
      <FloatTip tip={tip}>
        {tip && (
          <>
            <div className="tipDate">
              {tip.bar.startDate === tip.bar.endDate
                ? tip.bar.startDate
                : `${tip.bar.startDate} 至 ${tip.bar.endDate}`}
            </div>
            <div className="tipMain">
              <strong>{formatExact(num(tip.bar.totalTokens))}</strong> Token ·{' '}
              <strong>{formatExact(num(tip.bar.requests))}</strong> 次请求
            </div>
          </>
        )}
      </FloatTip>
    </div>
  )
}

function TokenMix({ summary }) {
  const s = summary || {}
  const total = num(s.totalTokens)
  return (
    <div className="tokenMix">
      <div
        className={`mixBar${total ? '' : ' is-empty'}`}
        role="img"
        aria-label={TOKEN_PARTS.map(([, label, field]) => {
          const value = num(s[field])
          return `${label} ${formatExact(value)}`
        }).join('，')}
      >
        {total > 0 &&
          TOKEN_PARTS.map(([key, label, field]) => {
            const value = num(s[field])
            if (!(value > 0)) return null
            const share = value / total
            const text = `${label}：${formatExact(value)}（${formatPercent(share)}）`
            return (
              <span
                key={key}
                className={`mixSeg mix-${key}`}
                style={{ flexGrow: value }}
                title={text}
                aria-label={text}
              />
            )
          })}
      </div>
      <div className="mixLegend">
        {TOKEN_PARTS.map(([key, label, field]) => {
          const value = num(s[field])
          const share = total > 0 ? value / total : null
          return (
            <div className="mixItem" key={key}>
              <span className={`mixSwatch mix-${key}`} aria-hidden="true" />
              <span className="mixName">{label}</span>
              <strong className="mixValue">{formatTokens(value)}</strong>
              <span className="mixPercent">{formatPercent(share)}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function BreakdownTable({ title, rows, summary }) {
  const list = rows || []
  const total = num(summary?.totalTokens)
  return (
    <section className="card breakdownCard">
      <div className="cardTitle">
        <Activity size={18} />
        <h2>{title}</h2>
        <span className="muted usageCount">{list.length} 项</span>
      </div>
      <div className="usageCardBody">
        {list.length === 0 ? (
          <p className="muted">暂无数据</p>
        ) : (
          <div className="usageTableScroll">
            <table className="usageTable">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>请求</th>
                  <th>总 Token</th>
                  <th>输入</th>
                  <th>输出</th>
                  <th>缓存写入</th>
                  <th>缓存读取</th>
                  <th>占比</th>
                </tr>
              </thead>
              <tbody>
                {list.map((row) => {
                  const share = total > 0 ? num(row.totalTokens) / total : null
                  return (
                    <tr key={row.name}>
                      <td className="usageName" title={row.name}>
                        {row.name}
                      </td>
                      <td>{formatExact(num(row.requests))}</td>
                      <td>{formatExact(num(row.totalTokens))}</td>
                      <td>{formatExact(num(row.inputTokens))}</td>
                      <td>{formatExact(num(row.outputTokens))}</td>
                      <td>{formatExact(num(row.cacheCreationTokens))}</td>
                      <td>{formatExact(num(row.cacheReadTokens))}</td>
                      <td>
                        <div className="shareCell">
                          <span className="shareTrack" aria-hidden="true">
                            <span
                              className="shareFill"
                              style={{ width: `${share == null ? 0 : Math.round(share * 100)}%` }}
                            />
                          </span>
                          <span className="shareText">{formatPercent(share)}</span>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}

const SESSION_PAGE_SIZE = 20

function SessionsTable({ sessions, totalSessions }) {
  const list = sessions || []
  const [page, setPage] = useState(0)
  const [source, setSource] = useState(sessions)
  if (source !== sessions) {
    setSource(sessions)
    setPage(0)
  }
  const view = paginate(list, page, SESSION_PAGE_SIZE)
  return (
    <section className="card sessionsCard">
      <div className="cardTitle">
        <Activity size={18} />
        <h2>最近会话</h2>
        <span className="muted usageCount">
          共 {formatExact(num(totalSessions))} 个会话，显示最近 {list.length} 个
        </span>
      </div>
      <div className="usageCardBody">
        {list.length === 0 ? (
          <p className="muted">暂无会话记录</p>
        ) : (
          <>
            <div className="usageTableScroll">
              <table className="usageTable">
                <thead>
                  <tr>
                    <th>会话</th>
                    <th>项目</th>
                    <th>最近活跃</th>
                    <th>请求</th>
                    <th>总 Token</th>
                    <th>输入</th>
                    <th>输出</th>
                    <th>缓存写入</th>
                    <th>缓存读取</th>
                  </tr>
                </thead>
                <tbody>
                  {view.items.map((row) => (
                    <tr key={row.sessionId}>
                      <td className="usageSession" title={row.sessionId}>
                        {String(row.sessionId || '').slice(0, 8)}
                      </td>
                      <td className="usageName" title={row.project}>
                        {row.project}
                      </td>
                      <td>{formatTime(row.lastAt)}</td>
                      <td>{formatExact(num(row.requests))}</td>
                      <td>{formatExact(num(row.totalTokens))}</td>
                      <td>{formatExact(num(row.inputTokens))}</td>
                      <td>{formatExact(num(row.outputTokens))}</td>
                      <td>{formatExact(num(row.cacheCreationTokens))}</td>
                      <td>{formatExact(num(row.cacheReadTokens))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {view.pages > 1 && (
              <nav className="usagePager" aria-label="最近会话分页">
                <span className="usagePagerInfo">
                  第 {view.start + 1}–{view.end} 条 · 共 {view.total} 条
                </span>
                <div className="usagePagerControls">
                  <button
                    type="button"
                    className="iconBtn"
                    aria-label="上一页会话"
                    title="上一页"
                    disabled={view.page <= 0}
                    onClick={() => setPage(view.page - 1)}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  {Array.from({ length: view.pages }, (_, index) => index).map((index) => (
                    <button
                      key={index}
                      type="button"
                      className={`usagePageNum${index === view.page ? ' active' : ''}`}
                      aria-label={`第 ${index + 1} 页`}
                      aria-current={index === view.page ? 'page' : undefined}
                      onClick={() => setPage(index)}
                    >
                      {index + 1}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="iconBtn"
                    aria-label="下一页会话"
                    title="下一页"
                    disabled={view.page + 1 >= view.pages}
                    onClick={() => setPage(view.page + 1)}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </nav>
            )}
          </>
        )}
      </div>
    </section>
  )
}

export function UsagePage({
  data,
  loading,
  error,
  days,
  onDays = () => {},
  onRefresh = () => {},
}) {
  const refreshing = loading && data
  const warnings = data?.warnings || []
  const hasUsage = num(data?.summary?.requests) > 0
  return (
    <div className={'usagePage' + (refreshing ? ' refreshing' : '')}>
      <div className="pageTitle">
        <div className="headline">
          <h1>概览</h1>
          <div className="byline">本机 Claude Code 会话记录 · 用量统计与 Token 热力图</div>
        </div>
        <button
          type="button"
          className="iconBtn"
          aria-label="重新扫描本地记录"
          title="重新扫描本地记录"
          onClick={onRefresh}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      <div className="usageRange" role="group" aria-label="时间范围">
        {RANGES.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={days === value ? 'selected' : ''}
            aria-pressed={days === value}
            onClick={() => onDays(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {!data && <StateBlock loading={loading} error={error} onRetry={onRefresh} />}
      {data && warnings.length > 0 && <p className="hint">{warnings.join(' ')}</p>}
      {data && (
        <div className="usageContent">
          <ErrorBanner error={error} onRetry={onRefresh} />
          <MetricCards summary={data.summary} />
          <section className="card usageHeatmapCard">
            <div className="cardTitle">
              <Flame size={18} />
              <h2>Token 热力图</h2>
              <span className="muted usagePeriod">
                {data.heatmap?.start} 至 {data.heatmap?.end}
              </span>
            </div>
            <div className="usageCardBody">
              <Heatmap heatmap={data.heatmap} />
            </div>
          </section>
          {!hasUsage ? (
            data.range?.days == null ? (
              <EmptyState />
            ) : (
              <EmptyState
                title="该时间范围内暂无用量记录"
                hint="可切换更长的时间范围，或点击刷新重新扫描本地会话记录；热力图仍显示最近 12 个月的记录。"
              />
            )
          ) : (
            <>
              <section className="card mixCard">
                <div className="cardTitle">
                  <Activity size={18} />
                  <h2>Token 构成</h2>
                  <span className="muted usagePeriod">
                    {data.range?.start} 至 {data.range?.end}
                  </span>
                </div>
                <div className="usageCardBody">
                  <TokenMix summary={data.summary} />
                </div>
              </section>
              <section className="card trendCard">
                <div className="cardTitle">
                  <Activity size={18} />
                  <h2>按日趋势</h2>
                  <span className="muted usagePeriod">
                    {(data.daily?.length || 0) > 92 ? '按周聚合' : '按日聚合'} · 总 Token
                  </span>
                </div>
                <div className="usageCardBody">
                  <TrendChart days={data.daily} />
                </div>
              </section>
              <div className="usageBreakdowns">
                <BreakdownTable title="按模型" rows={data.models} summary={data.summary} />
                <BreakdownTable title="按项目" rows={data.projects} summary={data.summary} />
              </div>
              <SessionsTable sessions={data.sessions} totalSessions={data.summary?.sessions} />
            </>
          )}
        </div>
      )}
    </div>
  )
}
