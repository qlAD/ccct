import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowUpRight,
  BookOpen,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  FileJson,
  FileText,
  Folder,
  FolderCog,
  FolderLock,
  Globe,
  Keyboard,
  LayoutDashboard,
  Layers3,
  LockKeyhole,
  Menu,
  Moon,
  Plug,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Sun,
  Upload,
  Download,
  UserRound,
  X,
  Eye,
  RefreshCw,
} from 'lucide-react'
import { validate } from '../shared/catalog.mjs'
import { navSections, navTop, pageTitles } from './navigation.mjs'
import { navIcons } from './navIcons.jsx'
import { validateMcp } from '../server/mcp.mjs'
import { validateInstructions } from '../server/instructions.mjs'
import { validateKeys } from './keybindings.mjs'
import {
  CONFIG_SOURCE_LABELS,
  configDirLabel,
  configEnvironment,
  scopeTitles,
  standard,
  mcpScopes,
  instructions,
  request,
  parse,
  pretty,
  changes,
  starter,
  chooseProject,
  openExternal,
  desktopReady,
  getUsageStats,
} from './core.mjs'
import { Form, fields, queryFields } from './fields.jsx'
import { Command, Operations } from './secondary.jsx'
import { Preview, Tips, IconBtn, Issues } from './ui.jsx'
import { UsagePage } from './usage.jsx'
import { createUsageCache } from './usage.mjs'
import { WindowControls } from './window.jsx'
import { Guide } from './guide.jsx'
import { SearchDialog } from './search.jsx'
import { Extensions } from './extensions.jsx'
import './styles.css'

const initialDark = (() => {
  try {
    return localStorage.getItem('theme') === 'dark'
  } catch {
    return false
  }
})()
document.documentElement.dataset.theme = initialDark ? 'dark' : 'light'

const icons = {
  user: UserRound,
  project: Folder,
  local: FolderLock,
  managed: LockKeyhole,
  global: Globe,
  mcp: Plug,
  userMcp: Plug,
  localMcp: Plug,
  managedMcp: LockKeyhole,
  keybindings: Keyboard,
}
const hints = {
  user: '~/.claude/settings.json',
  project: '.claude/settings.json',
  local: '.claude/settings.local.json',
  managed: 'managed-settings.json',
  global: '~/.claude.json',
  mcp: '.mcp.json',
  userMcp: '~/.claude.json · mcpServers',
  localMcp: '~/.claude.json · projects',
  managedMcp: 'managed-mcp.json',
  keybindings: '~/.claude/keybindings.json',
}
Object.assign(hints, {
  userMd: '~/.claude/CLAUDE.md',
  projectMd: './CLAUDE.md',
  dotMd: '.claude/CLAUDE.md',
  localMd: './CLAUDE.local.md',
  managedMd: 'CLAUDE.md',
})
const pages = { ...pageTitles, servers: 'MCP 服务器' }
const startPage = (scope) =>
  instructions.includes(scope)
    ? 'instructions'
    : mcpScopes.includes(scope)
      ? 'servers'
      : standard.includes(scope)
        ? 'common'
        : scope
const check = (data, scope) =>
  instructions.includes(scope)
    ? validateInstructions(data, scope)
    : scope === 'keybindings'
      ? validateKeys(data)
      : mcpScopes.includes(scope)
        ? validateMcp(data)
        : validate(data, scope)
const init = (disk, useStarter = false) => ({
  name: useStarter ? '入门方案' : disk.exists ? '当前文件' : '空白配置',
  raw: disk.raw ?? pretty(useStarter ? starter : disk.value),
  modified: false,
  origin: disk.revision,
})
function Side({ page, go, show, onSearch, menu, close, profiles, environment, dark, onTheme }) {
  const row = (item) => {
    const Icon = navIcons[item.id]
    if (item.kind === 'action') {
      if (item.id === 'docs')
        return (
          <a key={item.id} className="navItem" href={item.href} target="_blank" rel="noreferrer">
            <Icon />
            {item.title}
            <div className="spacer" />
            <ArrowUpRight />
          </a>
        )
      return (
        <button
          key={item.id}
          className="navItem"
          aria-label={item.id === 'profiles' ? '方案管理' : undefined}
          onClick={() => show({ type: item.id })}
        >
          <Icon />
          {item.title}
          {item.id === 'profiles' && profiles.length > 0 && <small>{profiles.length}</small>}
        </button>
      )
    }
    return (
      <button
        key={item.id}
        className={
          'navItem ' +
          (page === item.id || (item.id === 'mcp' && page === 'servers') ? 'current' : '')
        }
        onClick={() => go(item.id)}
      >
        <Icon />
        {item.title}
      </button>
    )
  }
  return (
    <>
      {menu && <div className="shade" onClick={close} />}
      <aside className={menu ? 'opened' : ''}>
        <header className="brand" data-tauri-drag-region="">
          <img src="/mark.svg" alt="" />
          <div>
            <strong>Claude Code</strong>
            <div>Configure Tool</div>
          </div>
          <IconBtn icon={X} label="收起导航" onClick={close} />
        </header>
        <button type="button" className="quickFind" onClick={onSearch}>
          <Search size={16} />
          搜索设置
          <kbd>Ctrl K</kbd>
        </button>
        <nav>
          {navTop.length > 0 && <div className="navTop">{navTop.map(row)}</div>}
          {navSections.map((section) => (
            <section key={section.label}>
              <h3>{section.label}</h3>
              {section.items.map(row)}
            </section>
          ))}
        </nav>
        <div className="navBottom">
          <button
            type="button"
            className={
              'configSwitch' +
              (environment.projectConflict
                ? ' conflict'
                : environment.configDir.exists
                  ? ' online'
                  : '')
            }
            aria-label="配置目录检测"
            title={`${CONFIG_SOURCE_LABELS[environment.configSource] || '配置目录'} · ${
              environment.configDir.exists ? '已检测到' : '尚未创建'
            } · ${environment.configDir.path}`}
            onClick={() => show({ type: 'location' })}
          >
            <i />
            <span>{configDirLabel(environment)}</span>
            <ChevronRight size={14} />
          </button>
          <button
            type="button"
            className="iconBtn"
            onClick={onTheme}
            title={dark ? '浅色模式' : '深色模式'}
            aria-label={dark ? '浅色模式' : '深色模式'}
          >
            {dark ? <Sun size={17} /> : <Moon size={17} />}
          </button>
        </div>
      </aside>
    </>
  )
}
function Top({
  scope,
  navigate,
  disk,
  show,
  openMenu,
  error,
  apply,
  busy,
  scopes,
  profile,
  page,
  special,
  refreshing,
  onRefresh,
}) {
  const [open, set] = useState(false)
  const box = useRef()
  const I = icons[scope] || FileText
  useEffect(() => {
    const hide = (e) => {
      if (!box.current?.contains(e.target) || e.key === 'Escape') set(false)
    }
    window.addEventListener('pointerdown', hide)
    window.addEventListener('keydown', hide)
    return () => {
      window.removeEventListener('pointerdown', hide)
      window.removeEventListener('keydown', hide)
    }
  }, [])
  if (special) {
    const PageIcon =
      page === 'guide' ? BookOpen : page === 'extensions' ? FolderCog : LayoutDashboard
    return (
      <header className="top" data-tauri-drag-region="">
        <button className="mobileMenu iconBtn" aria-label="打开导航" onClick={openMenu}>
          <Menu size={20} />
        </button>
        <span className="topContext" data-tauri-drag-region="">
          <PageIcon size={16} />
          {pages[page]}
        </span>
        <div className="spacer" data-tauri-drag-region="" />
        {page !== 'guide' && (
          <button
            type="button"
            className={'iconBtn' + (refreshing ? ' spinning' : '')}
            aria-label={page === 'extensions' ? '重新读取扩展文件' : '重新扫描本地记录'}
            title={page === 'extensions' ? '重新读取扩展文件' : '重新扫描本地记录'}
            disabled={refreshing}
            onClick={onRefresh}
          >
            <RefreshCw size={17} />
          </button>
        )}
        <WindowControls />
      </header>
    )
  }
  return (
    <header className="top" data-tauri-drag-region="">
      <button className="mobileMenu iconBtn" aria-label="打开导航" onClick={openMenu}>
        <Menu size={20} />
      </button>
      <div className="scopeBox" ref={box}>
        <button className="scope" aria-label="切换作用域" aria-expanded={open} onClick={() => set(!open)}>
          <I size={17} />
          {scopeTitles[scope]}
          <ChevronDown size={15} />
        </button>
        {open && (
          <div className="scopeList">
            {Object.entries(scopeTitles).map(([s, t]) => {
              const Ic = icons[s] || FileText
              return (
                <button
                  className={s === scope ? 'chosen' : ''}
                  key={s}
                  onClick={() => {
                    navigate(s, startPage(s))
                    set(false)
                  }}
                >
                  <Ic size={16} />
                  <div>
                    {t}
                    {s.startsWith('managed') ? ' · 仅导出' : ''}
                    <span title={scopes[s].path}>{hints[s]}</span>
                  </div>
                  {s === scope && <Check size={16} />}
                </button>
              )
            })}
          </div>
        )}
      </div>
      <button className="filePath" title={disk.path} onClick={() => show({ type: 'location' })}>
        {hints[scope]}
      </button>
      <div className="spacer" data-tauri-drag-region="" />
      <div className="buttons">
        <button className="btn plain" title="导入" onClick={() => show({ type: 'import' })}>
          <Download />
          <span>导入</span>
        </button>
        <button
          className="btn plain"
          title="导出"
          disabled={!!error}
          onClick={() => show({ type: 'export' })}
        >
          <Upload />
          <span>导出</span>
        </button>
        <span className="rule" />
        <button
          className="btn save"
          disabled={!!error}
          title="保存方案"
          onClick={() => show({ type: 'save', id: profile?.id, name: profile?.name })}
        >
          <Save />
          <span>保存方案</span>
        </button>
        <button
          className="btn primary"
          disabled={busy || (!!disk.readonly && !scope.startsWith('managed'))}
          onClick={apply}
        >
          <Check />
          {scope.startsWith('managed') ? '导出策略' : '应用配置'}
        </button>
      </div>
      <WindowControls />
    </header>
  )
}
function JsonEditor({ draft, edit, error, data, show, issues, reset, notify }) {
  const lines = draft.raw.split('\n').length
  const gutter = useRef()
  return (
    <section className="card jsonEditor">
      <div className="cardTitle">
        <FileJson size={18} />
        <h2>JSON 编辑器</h2>
        <div className="spacer" />
        <button
          className="btn small"
          disabled={!!error}
          onClick={() => {
            edit(pretty(data))
            notify('已格式化')
          }}
        >
          格式化
        </button>
        <IconBtn icon={RotateCcw} label="重新读取磁盘" onClick={reset} />
      </div>
      <div className="editorWrap">
        <pre ref={gutter}>{Array.from({ length: Math.min(lines, 50000) }, (_, i) => i + 1).join('\n')}</pre>
        <textarea
          wrap="off"
          spellCheck="false"
          autoCapitalize="off"
          aria-label="JSON 编辑器"
          value={draft.raw}
          onChange={(e) => edit(e.target.value)}
          onScroll={(e) => (gutter.current.scrollTop = e.target.scrollTop)}
          onKeyDown={(e) => {
            if (e.key === 'Tab' && !e.shiftKey) {
              e.preventDefault()
              const el = e.target
              el.setRangeText('  ', el.selectionStart, el.selectionEnd, 'end')
              edit(el.value)
            }
          }}
        />
      </div>
      <div className="previewFoot">
        {error ? (
          <span className="bad">{error}</span>
        ) : (
          <span className="muted">{lines} 行 · 严格 JSON · 含明文值</span>
        )}
      </div>
    </section>
  )
}
function App({ initial }) {
  const [state, setState] = useState(initial)
  const [scope, setScope] = useState('user')
  const [drafts, updateDrafts] = useState(() => ({
    user: init(initial.scopes.user, !initial.scopes.user.exists && !initial.scopes.user.error),
  }))
  const [page, setPage] = useState('overview')
  const special = ['overview', 'guide', 'extensions'].includes(page)
  const [extTick, setExtTick] = useState(0)
  const [last, lastScope] = useState('user')
  const [mode, setMode] = useState(initial.scopes.user.raw != null ? 'json' : 'form')
  const [modal, showModal] = useState(null)
  const [flags, setFlags] = useState([])
  const [expand, expandPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const [search, searchText] = useState('')
  const [guideInitial, setGuideInitial] = useState()
  const [focus, setFocus] = useState('')
  const [menu, openMenu] = useState(false)
  const [toast, message] = useState('')
  const [usageDays, setUsageDays] = useState(365)
  const [usage, setUsage] = useState({ key: null, data: null, loading: false, error: '' })
  const [dark, setDark] = useState(initialDark)
  useEffect(() => {
    const theme = dark ? 'dark' : 'light'
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('theme', theme)
    } catch {}
  }, [dark])
  const usageCache = useRef(null)
  if (!usageCache.current) usageCache.current = createUsageCache(getUsageStats)
  const usageSeq = useRef(0)
  const guideSeq = useRef(0)
  const delay = useRef()
  function loadUsage(days, force = false) {
    const key = days || 0
    const seq = ++usageSeq.current
    if (!force) {
      const cached = usageCache.current.peek(key)
      if (cached !== undefined) {
        setUsage({ key, data: cached, loading: false, error: '' })
        return
      }
    }
    setUsage((prev) => ({
      key,
      data: prev.key === key ? prev.data : null,
      loading: true,
      error: '',
    }))
    usageCache.current
      .fetch(days, { force })
      .then((data) => {
        if (usageSeq.current === seq) setUsage({ key, data, loading: false, error: '' })
      })
      .catch((err) => {
        if (usageSeq.current === seq)
          setUsage((prev) => ({
            key,
            data: prev.key === key ? prev.data : null,
            loading: false,
            error: err?.message || String(err),
          }))
      })
  }
  useEffect(() => {
    if (page === 'overview') loadUsage(usageDays)
  }, [page, usageDays])
  const disk = state.scopes[scope]
  const environment = configEnvironment(state)
  const draft = drafts[scope] || init(disk)
  const { data, error } = parse(draft.raw)
  const issues = error ? [{ path: '', level: 'error', message: error }] : check(data, scope)
  const diff = error ? [] : changes(disk.value, data)
  const profile = state.profiles.find((p) => p.id === draft.id)
  const q = search.trim()
  const notify = (text) => {
    clearTimeout(delay.current)
    message(text)
    delay.current = setTimeout(() => message(''), 4200)
  }
  function show(m) {
    openMenu(false)
    showModal(m)
  }
  async function switchProject() {
    if (busy) return
    setBusy(true)
    try {
      const project = await chooseProject()
      if (project) location.reload()
    } catch (err) {
      notify(err?.message || String(err))
    } finally {
      setBusy(false)
    }
  }
  function close() {
    if (!busy) show(null)
  }
  function edit(raw) {
    updateDrafts((prev) => ({ ...prev, [scope]: { ...draft, raw, modified: true } }))
  }
  function setSearch(v) {
    searchText(v)
    setFocus('')
    if (!error) setMode('form')
    window.scrollTo(0, 0)
  }
  function openDocs(href) {
    if (!href) return
    if (window.__TAURI_INTERNALS__)
      openExternal(href).catch((err) => notify(err?.message || String(err)))
    else window.open(href, '_blank', 'noopener,noreferrer')
  }
  function runSearchAction(action) {
    if (action.type === 'page') {
      go(action.page)
      return
    }
    if (action.type === 'action') {
      if (action.action === 'docs') openDocs(action.href)
      else show({ type: action.action })
      return
    }
    if (action.type === 'setting') {
      const target = standard.includes(scope) ? scope : last
      setScope(target)
      if (standard.includes(target)) lastScope(target)
      setPage('all')
      setFocus('')
      setSearch(action.key.split('.')[0])
      setMode('form')
      openMenu(false)
      window.scrollTo(0, 0)
      return
    }
    if (action.type === 'guide') {
      guideSeq.current += 1
      setGuideInitial({ tab: action.tab, q: action.q, seq: guideSeq.current })
      setPage('guide')
      setSearch('')
      setFocus('')
      openMenu(false)
      window.scrollTo(0, 0)
    }
  }
  function navigate(s, p, k = '') {
    setGuideInitial(undefined)
    setScope(s)
    if (standard.includes(s)) lastScope(s)
    setPage(p)
    setSearch('')
    setFocus(k)
    openMenu(false)
    const raw = drafts[s]?.raw ?? state.scopes[s].raw
    setMode(raw != null && parse(raw).error ? 'json' : 'form')
    if (k) setTimeout(() => document.getElementById('field-' + k)?.scrollIntoView({ block: 'center' }), 70)
  }
  function go(p) {
    setGuideInitial(undefined)
    if (p === 'overview' || p === 'guide' || p === 'extensions') {
      setPage(p)
      searchText('')
      setFocus('')
      openMenu(false)
      return
    }
    if (p === 'instructions') navigate('projectMd', p)
    else if (['keybindings', 'global'].includes(p)) navigate(p, p)
    else if (p === 'mcp' && mcpScopes.includes(scope)) navigate(last, p)
    else navigate(standard.includes(scope) ? scope : last, p)
  }
  function jump(path) {
    expandPreview(null)
    const k = path.split('.')[0]
    const f = fields.find((f) => f.key === k)
    if (!k || error || (!f && standard.includes(scope))) setMode('json')
    else navigate(scope, standard.includes(scope) ? f.category : startPage(scope), k)
  }
  function load(p, force = false) {
    if (!force && drafts[p.scope]?.modified) {
      show({ type: 'replace', record: p })
      return
    }
    const raw = pretty(p.value)
    const current = state.scopes[p.scope]
    updateDrafts((prev) => ({
      ...prev,
      [p.scope]: { name: p.name, id: p.id, raw, origin: current.revision, modified: !p.id, review: true },
    }))
    close()
    navigate(p.scope, startPage(p.scope))
    setMode('form')
    notify('已载入「' + p.name + '」，尚未应用')
  }
  async function submit(action, payload, cb) {
    if (busy) return
    setBusy(true)
    try {
      const res = await request(action, payload)
      // Never adopt newer disk revisions for uncommitted drafts on an unrelated save.
      if (['profiles', 'delete-profile', 'extensions-restore'].includes(action)) {
        setState((prev) => ({
          ...prev,
          profiles: res.profiles,
          backups: res.backups,
          warnings: res.warnings,
        }))
      } else {
        const target = payload?.scope || scope
        setState((prev) => ({
          ...res,
          scopes: Object.fromEntries(
            Object.entries(res.scopes).map(([s, f]) => [
              s,
              s === target ||
              !drafts[s] ||
              (!drafts[s].modified && !drafts[s].review) ||
              (!changes(prev.scopes[s].value, f.value).length && f.path === res.scopes[target].path)
                ? f
                : prev.scopes[s],
            ]),
          ),
        }))
      }
      cb(res)
    } catch (err) {
      notify(err.message)
    } finally {
      setBusy(false)
    }
  }
  function save(payload, editing) {
    submit('profiles', payload, (res) => {
      if (editing) {
        show({ type: 'profiles' })
        return
      }
      const p = res.profiles.find((p) => p.name === payload.name && p.scope === scope)
      updateDrafts((prev) => ({
        ...prev,
        [scope]: { ...draft, name: p.name, id: p.id, modified: false, review: true },
      }))
      show(null)
      notify('方案「' + payload.name + '」已保存到本机')
    })
  }
  function refresh(target, action, res) {
    const current = res.scopes[target]
    const fresh = init(current)
    updateDrafts((prev) => {
      const next = { ...prev, [target]: fresh }
      for (const [k, d] of Object.entries(prev)) {
        if (k === target || res.scopes[k].revision === d.origin) continue
        if (!d.modified && !d.review) next[k] = init(res.scopes[k])
        else if (
          res.scopes[k].path === current.path &&
          changes(state.scopes[k].value, res.scopes[k].value).length === 0
        )
          next[k] = { ...d, origin: res.scopes[k].revision }
      }
      return next
    })
    show(null)
    if (action === 'restore' || target !== scope) navigate(target, startPage(target))
    setMode(current.raw != null ? 'json' : 'form')
    notify(
      action === 'restore'
        ? '已恢复备份'
        : action === 'apply'
          ? '已应用配置，可在备份记录中恢复'
          : '已从磁盘重新读取',
    )
  }
  function mergeAux(res) {
    setState((prev) => ({
      ...prev,
      profiles: res.profiles,
      backups: res.backups,
      warnings: res.warnings,
    }))
  }
  function apply(backup) {
    if (backup?.scope?.startsWith('ext:')) {
      const base = backup.scope.split(':')[1]
      request('extensions-read', { base, path: backup.path })
        .then((current) =>
          submit(
            'extensions-restore',
            { base, path: backup.path, revision: current.revision, id: backup.id },
            () => {
              setExtTick((n) => n + 1)
              show(null)
              notify('已恢复扩展文件备份')
            },
          ),
        )
        .catch((err) => notify(err?.message || String(err)))
      return
    }
    const target = backup?.scope || scope
    const action = backup ? 'restore' : 'apply'
    submit(
      action,
      {
        scope: target,
        revision: backup ? state.scopes[target].revision : draft.origin,
        id: backup?.id,
        value: backup ? undefined : data,
      },
      (res) => refresh(target, action, res),
    )
  }
  function beginApply() {
    if (issues.some((i) => i.level === 'error')) {
      expandPreview('issues')
      return
    }
    if (scope.startsWith('managed')) {
      show({ type: 'export' })
      return
    }
    if (!diff.length && disk.exists && disk.raw == null) {
      notify('已与磁盘配置一致')
      return
    }
    const review =
      instructions.includes(scope) ||
      !!disk.error ||
      draft.review ||
      issues.length ||
      diff.some(
        (d) =>
          d.to === undefined ||
          /env|hook|Helper|command|permissions|sandbox|mcp|plugins|statusLine|processWrapper|Refresh|Credential|suggestion|ssh/i.test(
            d.path,
          ),
      ) ||
      ['local', 'project', 'global'].includes(scope)
    if (review) show({ type: 'apply' })
    else apply()
  }
  const reset = () => show({ type: 'reset' })
  useEffect(() => {
    const shortcuts = (e) => {
      const input = ['TEXTAREA', 'INPUT', 'SELECT'].includes(e.target.tagName)
      if (modal || expand) return
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        switchProject()
        return
      }
      if ((e.key === '/' && !input) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault()
        show({ type: 'search' })
      } else if (e.key === 'Escape') {
        openMenu(false)
        if (!input) setSearch('')
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        if (!error && !special) show({ type: 'save', id: profile?.id, name: profile?.name })
      }
    }
    const unload = (e) => {
      if (Object.values(drafts).some((d) => d.modified)) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('keydown', shortcuts)
    window.addEventListener('beforeunload', unload)
    return () => {
      window.removeEventListener('keydown', shortcuts)
      window.removeEventListener('beforeunload', unload)
    }
  })
  useEffect(() => {
    if (!window.__TAURI_INTERNALS__) return
    const intercept = (e) => {
      const link = e.target?.closest?.('a[href]')
      if (!link) return
      const href = link.getAttribute('href') || ''
      if (/^(https?:|mailto:)/i.test(href)) {
        e.preventDefault()
        openExternal(href).catch((err) => notify(err?.message || String(err)))
      }
    }
    document.addEventListener('click', intercept, true)
    return () => document.removeEventListener('click', intercept, true)
  }, [])
  const title = q ? '搜索结果' : pages[page]
  const toastBox = toast && (
    <div className={'toast' + (modal ? ' inModal' : '')} role="status">
      {toast}
      <IconBtn icon={X} label="关闭提示" onClick={() => message('')} />
    </div>
  )
  useEffect(() => {
    const dialog = document.querySelector('dialog[open]')
    if (dialog && toast) {
      const notice = document.createElement('p')
      notice.className = 'flash'
      notice.innerText = toast
      dialog.querySelector('.dialogHead')?.after(notice)
      return () => notice.remove()
    }
  }, [toast])
  const commonProps = { scope, disk, show, error, busy, profile, navigate }
  return (
    <>
      <Side
        {...{
          page,
          go,
          show,
          onSearch: () => show({ type: 'search' }),
          menu,
          profiles: state.profiles,
          environment,
          dark,
          onTheme: () => setDark((v) => !v),
        }}
        close={() => openMenu(false)}
      />
      <div className="workspace">
        <Top
          {...commonProps}
          page={page}
          scopes={state.scopes}
          openMenu={() => openMenu(true)}
          apply={beginApply}
          special={special}
          refreshing={
            special &&
            page !== 'guide' &&
            page !== 'extensions' &&
            usage.key === (usageDays || 0) &&
            usage.loading
          }
          onRefresh={() =>
            page === 'extensions'
              ? setExtTick((n) => n + 1)
              : loadUsage(usageDays, true)
          }
        />
        <main>
          {special ? (
            page === 'guide' ? (
              <Guide
                key={
                  guideInitial
                    ? `${guideInitial.tab}|${guideInitial.q}|${guideInitial.seq}`
                    : 'default'
                }
                notify={notify}
                initial={guideInitial}
              />
            ) : page === 'extensions' ? (
              <Extensions notify={notify} mergeState={mergeAux} tick={extTick} />
            ) : (
              <UsagePage
                data={usage.key === (usageDays || 0) ? usage.data : null}
                loading={usage.key === (usageDays || 0) && usage.loading}
                error={usage.key === (usageDays || 0) ? usage.error : ''}
                days={usageDays}
                onDays={setUsageDays}
                onRefresh={() => loadUsage(usageDays, true)}
              />
            )
          ) : (
            <>
          <div className="pageTitle">
            <div className="headline">
              <h1>{title}</h1>
              <div className="byline">
                {q ? (
                  <button className="textBtn" onClick={() => setSearch('')}>
                    “{q}” · {queryFields(q.toLowerCase()).length} 项 <X size={14} />
                  </button>
                ) : (
                  <>
                    <button className="textBtn" onClick={() => show({ type: 'profiles' })}>
                      <Layers3 size={15} />
                      {profile?.name || draft.name}
                      <ChevronDown size={13} />
                    </button>
                    <span className="dividerDot" />
                    <button className="textBtn" onClick={() => expandPreview('diff')}>
                      {error
                        ? '待修复'
                        : diff.length
                          ? diff.length + ' 项待应用'
                          : disk.exists
                            ? '已同步'
                            : '尚未创建'}
                    </button>
                    <IconBtn icon={RotateCcw} label="重新读取磁盘" onClick={reset} />
                  </>
                )}
              </div>
            </div>
            {instructions.includes(scope) ? (
              <a
                className="textBtn"
                href="https://code.claude.com/docs/en/memory"
                rel="noreferrer"
                target="_blank"
              >
                指令文件说明 <ArrowUpRight size={15} />
              </a>
            ) : (
              <div className="modes">
                <button
                  className={mode === 'form' ? 'selected' : ''}
                  onClick={() => {
                    if (error) {
                      notify('请先修正 JSON 语法')
                      return
                    }
                    setMode('form')
                  }}
                >
                  <SlidersHorizontal size={15} />
                  可视化
                </button>
                <button
                  className={mode === 'json' ? 'selected' : ''}
                  onClick={() => {
                    setMode('json')
                    searchText('')
                  }}
                >
                  <Braces size={15} />
                  JSON<span> 编辑</span>
                </button>
              </div>
            )}
          </div>
          {disk.error && <p className="hint bad">{disk.error}</p>}
          {scope.startsWith('managed') && (
            <p className="hint">
              托管策略由组织部署。这里仅编辑导出草稿，无法直接修改系统策略。
              {disk.sources?.length ? '读取自 ' + disk.sources.join('、') : ''}
            </p>
          )}
          {scope === 'global' && (
            <p className="hint">仅编辑官方列出的全局偏好。写入时保留账户、MCP 和其他应用状态。</p>
          )}
          <div className="columns">
            <section className="mainColumn">
              {mode === 'json' || error ? (
                <JsonEditor {...{ draft, edit, error, data, show, issues, reset, notify }} />
              ) : (
                <Form
                  key={scope + '-' + page + '-' + !!q}
                  {...{ page, scope, data, issues, navigate, focus, search, notify }}
                  setData={(v) => edit(pretty(v))}
                />
              )}
            </section>
            <div className="rail">
              <Preview
                key={scope}
                {...{ data, error, issues, scope, notify, jump, expand }}
                changes={diff}
                scopes={state.scopes}
                setExpand={expandPreview}
              />
              <Tips />
            </div>
          </div>
          <button className="mobilePreview btn" onClick={() => expandPreview('file')}>
            <Eye size={16} />
            预览{issues.length ? ' · ' + issues.length + ' 条提示' : ''}
          </button>
            </>
          )}
        </main>
      </div>
      {modal &&
        (modal.type === 'search' ? (
          <SearchDialog close={close} run={runSearchAction} />
        ) : modal.type === 'command' ? (
          <Command
            {...{ notify, close, flags, setFlags }}
            path={standard.includes(scope) && disk.exists && !disk.readonly ? disk.path : ''}
          />
        ) : (
          <Operations
            key={modal.type + (modal.id || '')}
            {...{
              modal,
              show,
              state,
              scope,
              profile,
              data,
              error,
              issues,
              close,
              submit,
              load,
              save,
              apply,
              check,
              notify,
              chooseProject: switchProject,
              environment,
            }}
            changes={diff}
            reset={() => submit('state', undefined, (res) => refresh(scope, 'reset', res))}
          />
        ))}
      {toastBox}
    </>
  )
}
const root = createRoot(document.getElementById('root'))
request()
  .then((initial) => {
    root.render(<App initial={initial} />)
    desktopReady({
      title: document.title,
      project: initial.project,
      scopes: Object.keys(initial.scopes).length,
      profiles: initial.profiles.length,
    })
  })
  .catch((err) =>
    root.render(
      <div className="empty errorScreen">
        <div className="windowDrag" data-tauri-drag-region="" />
        <WindowControls />
        <h2>无法读取配置工作区</h2>
        <p>{err.message}</p>
        <button className="btn" onClick={() => location.reload()}>
          重试
        </button>
      </div>,
    ),
  )
