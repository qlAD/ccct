import React, { useMemo, useState } from 'react'
import {
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Copy as CopyIcon,
  FolderCode,
  MessageSquareText,
  Plug,
  RotateCcw,
  Search,
  SquareTerminal,
  Terminal,
  Wrench,
  X,
} from 'lucide-react'
import {
  builderDefaults,
  builderPresets,
  envEntries,
  filterEntries,
  groupsOf,
  guideData,
  isDangerous,
  listForTab,
  makeLaunchCommand,
  recipes,
  tabs,
  tips,
} from './guide.mjs'

const recipeIcons = {
  首次启动: SquareTerminal,
  熟悉项目: FolderCode,
  管理上下文: MessageSquareText,
  '连接 MCP': Plug,
  配置排错: Wrench,
}

function CopyButton({ value, notify, primary = false }) {
  async function copy() {
    let ok = false
    try {
      await navigator.clipboard.writeText(value)
      ok = true
    } catch {
      try {
        const ta = document.createElement('textarea')
        ta.value = value
        ta.setAttribute('readonly', '')
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        ok = document.execCommand('copy')
        ta.remove()
      } catch {
        ok = false
      }
    }
    notify(ok ? '已复制到剪贴板' : '无法写入剪贴板，请选中文字后手动复制')
  }
  return (
    <button
      type="button"
      className={primary ? 'btn primary' : 'iconBtn'}
      aria-label={primary ? '复制命令' : '复制 ' + value}
      title={primary ? '复制命令' : '复制 ' + value}
      onClick={copy}
      disabled={!value}
    >
      <CopyIcon size={15} />
      {primary && '复制命令'}
    </button>
  )
}

function DocLink({ page, title = '官方文档' }) {
  return (
    <a
      className="guideDocLink"
      target="_blank"
      rel="noreferrer"
      href={'https://code.claude.com/docs/en/' + page}
    >
      {title}
      <ArrowUpRight size={14} />
    </a>
  )
}

function Lessons({ notify }) {
  const [lesson, setLesson] = useState(null)
  return (
    <section className="card guideLessons">
      <div className="guideLessonHead">
        <BookOpen size={18} />
        <h2>操作指南</h2>
        {lesson && <DocLink page={lesson.page} />}
      </div>
      <div className="guideTopics">
        {recipes.map((recipe) => {
          const Icon = recipeIcons[recipe.title] || BookOpen
          const active = lesson === recipe
          return (
            <button
              key={recipe.title}
              type="button"
              aria-expanded={active}
              onClick={() => setLesson(active ? null : recipe)}
            >
              <Icon size={16} />
              {recipe.title}
              {active ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          )
        })}
      </div>
      {lesson && (
        <ol className="guideSteps">
          {lesson.steps.map(([text, place, cmd], i) => (
            <li key={i}>
              <span className="guideNumber">{i + 1}</span>
              <div>
                {text}
                {cmd && (
                  <div className="guideExample">
                    <span>{place}</span>
                    <code>{cmd}</code>
                    <CopyButton value={cmd} notify={notify} />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

function CommandBuilder({ notify }) {
  const [o, set] = useState(builderDefaults)
  const [shell, setShell] = useState('Bash')
  const { command, error } = makeLaunchCommand(o, shell)
  const choose = (name, title, choices) => (
    <label>
      {title}
      <select value={o[name]} onChange={(e) => set({ ...o, [name]: e.target.value })}>
        {choices.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <section className="card guideBuilderCard">
      <div className="guideLessonHead">
        <Terminal size={18} />
        <h2>生成启动命令</h2>
        <DocLink page="cli-reference" title="CLI 参考" />
      </div>
      <div className="guideBuilder">
        <p className="guideText">
          选择参数后，将命令复制到终端，在项目目录手动运行。生成器不会执行命令或写入设置。
        </p>
        <div className="guidePresets">
          {builderPresets.map(([label, patch]) => (
            <button
              key={label}
              type="button"
              className="btn small"
              onClick={() => set({ ...builderDefaults, ...patch })}
            >
              {label}
            </button>
          ))}
          <button type="button" className="btn small" onClick={() => set(builderDefaults)}>
            <RotateCcw size={14} />
            重置
          </button>
        </div>
        <div className="guideFields">
          {choose('session', '会话', [
            ['', '新会话'],
            ['continue', '继续最近的会话'],
          ])}
          {choose('output', '运行方式', [
            ['', '交互式对话'],
            ['text', '单次输出 · 文本'],
            ['json', '单次输出 · JSON'],
            ['stream-json', '单次输出 · 流式 JSON'],
          ])}
          {choose('model', '模型', [
            ['', '沿用配置'],
            ['opus', 'Opus'],
            ['sonnet', 'Sonnet'],
            ['haiku', 'Haiku'],
            ['fable', 'Fable'],
            ['opusplan', 'Opus Plan'],
          ])}
          {choose('effort', '思考强度', [
            ['', '沿用配置'],
            ['low', '低'],
            ['medium', '中'],
            ['high', '高'],
            ['xhigh', '超高'],
            ['max', '最高'],
          ])}
          {choose('permission', '权限模式', [
            ['', '沿用配置'],
            ['default', '常规模式'],
            ['plan', '计划模式'],
          ])}
          <label>
            目标终端
            <select value={shell} onChange={(e) => setShell(e.target.value)}>
              <option>Bash</option>
              <option>PowerShell</option>
            </select>
          </label>
          {o.output && (
            <>
              <label>
                最大轮次
                <input
                  inputMode="numeric"
                  value={o.turns}
                  onChange={(e) => set({ ...o, turns: e.target.value })}
                  placeholder="不指定"
                />
              </label>
              <label>
                预算上限（美元）
                <input
                  inputMode="decimal"
                  value={o.budget}
                  onChange={(e) => set({ ...o, budget: e.target.value })}
                  placeholder="不指定"
                />
              </label>
            </>
          )}
          <label className="guideWide">
            提示词{!o.output && '（可选）'}
            <input
              type="text"
              value={o.prompt}
              onChange={(e) => set({ ...o, prompt: e.target.value })}
              placeholder="用自然语言描述任务，避免输入密钥等敏感信息"
            />
          </label>
        </div>
        <div className="guidePreview">
          <div aria-live="polite" className="guidePreviewText">
            {error ? <span className="guideError">{error}</span> : <code>{command}</code>}
          </div>
          <CopyButton value={command} notify={notify} primary />
        </div>
        <p className="guideText">
          模型和思考强度的可用性取决于账号、版本及服务商。
          {o.output && '单次输出会直接处理任务并退出，预算依据估算费用，实际支出可能更高。'}
        </p>
      </div>
    </section>
  )
}

function Result({ item, tab, notify }) {
  const isDoc = tab === 'docs'
  const removed = item.readOnly && (tab === 'commands' || tab === 'flags')
  const alert = !isDoc && isDangerous(item)
  const title = item.title || item.name
  return (
    <li className="guideItem">
      <div className="guideItemMain">
        <div className="guideTitle">
          {item.url ? (
            <a href={item.url} target="_blank" rel="noreferrer">
              {title}
              <ArrowUpRight size={14} />
            </a>
          ) : (
            <strong>{title}</strong>
          )}
          {item.group && <span className="guideBadge">{item.group}</span>}
          {!isDoc && item.title && item.title !== item.name && (
            <code>{item.syntax || item.name}</code>
          )}
        </div>
        {item.description && <p className="guideDesc">{item.description}</p>}
        {removed && <p className="guideText">此命令已移除，仅供迁移旧配置时参考。</p>}
        {!removed && item.example && (
          <div className="guideExample">
            <span>示例</span>
            <code>{item.example}</code>
            {!alert && <CopyButton value={item.example} notify={notify} />}
          </div>
        )}
        {alert && <p className="guideAlert">可能影响权限或现有数据，请先查看官方说明。</p>}
      </div>
      {!isDoc && !removed && !item.example && !alert && (
        <CopyButton value={item.name} notify={notify} />
      )}
    </li>
  )
}

function ReferenceList({ tab, notify, initialQuery = '' }) {
  const [query, setQuery] = useState(initialQuery)
  const [group, setGroup] = useState('')
  const [limit, setLimit] = useState(20)
  const all = useMemo(() => listForTab(tab), [tab])
  const groups = useMemo(() => groupsOf(all), [all])
  const results = useMemo(() => filterEntries(all, query, group), [all, query, group])
  function search(value, filter = group) {
    setQuery(value)
    setGroup(filter)
    setLimit(20)
  }
  return (
    <>
      {tab === 'docs' && <Lessons notify={notify} />}
      <section className="card guideCard">
        <div className="guideToolbar">
          <div className="guideSearch">
            <Search size={16} />
            <input
              type="text"
              aria-label="搜索参考目录"
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder={tab === 'docs' ? '搜索文档、功能或关键字…' : '按名称或功能搜索…'}
            />
            {query && (
              <button
                type="button"
                className="iconBtn"
                aria-label="清空搜索"
                onClick={() => search('')}
              >
                <X size={14} />
              </button>
            )}
          </div>
          {groups.length > 0 && (
            <select
              className="guideGroup"
              aria-label="筛选主题"
              value={group}
              onChange={(e) => search(query, e.target.value)}
            >
              <option value="">全部主题</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          )}
          <span className="guideMeta" role="status">
            {query || group ? '匹配 ' : '共 '}
            {results.length} 项
          </span>
        </div>
        <p className="guideTip">{tips[tab]}</p>
        {results.length ? (
          <ul className="guideList">
            {results
              .slice(0, limit)
              .map((item) => (
                <Result key={item.name} item={item} tab={tab} notify={notify} />
              ))}
          </ul>
        ) : (
          <div className="guideEmpty">
            没有匹配的内容
            <button type="button" className="btn small" onClick={() => search('', '')}>
              清空筛选
            </button>
          </div>
        )}
        {limit < results.length && (
          <div className="guideMore">
            <button type="button" className="btn" onClick={() => setLimit((n) => n + 20)}>
              加载更多（{limit} / {results.length}）
              <ChevronDown size={15} />
            </button>
          </div>
        )}
      </section>
    </>
  )
}

export function Guide({ notify, initial }) {
  const first = tabs.find(([key]) => key === initial?.tab)?.[0] || 'docs'
  const [tab, setTab] = useState(first)
  const [seed, setSeed] = useState(initial?.tab === first ? initial?.q || '' : '')
  function choose(next) {
    setSeed('')
    setTab(next)
  }
  return (
    <div className="guidePage">
      <div className="pageTitle">
        <div className="headline">
          <h1>参考中心</h1>
          <div className="byline">
            离线浏览 {guideData.docs.length} 个文档主题、{guideData.commands.length} 条会话命令、
            {guideData.cli.length} 条终端命令、{guideData.flags.length} 个 CLI 参数、
            {guideData.events.length} 个 Hook 事件与 {envEntries().length} 个环境变量
          </div>
        </div>
      </div>
      <nav className="guideTabs" aria-label="选择参考目录">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => choose(key)}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === 'builder' ? (
        <CommandBuilder notify={notify} />
      ) : (
        <ReferenceList
          key={tab}
          tab={tab}
          notify={notify}
          initialQuery={tab === first ? seed : ''}
        />
      )}
    </div>
  )
}
