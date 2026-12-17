import React, { useEffect, useState } from 'react'
import {
  ArrowUpRight,
  FileText,
  ChevronDown,
  ChevronRight,
  Cpu,
  MessagesSquare,
  RotateCcw,
  ClipboardList,
  FileJson,
  FolderCog,
  ExternalLink,
  ChevronsUpDown,
  SlidersHorizontal,
} from 'lucide-react'
import { entries, categories, envVars, schema, resolveSchema } from '../shared/catalog.mjs'
import { standard, mcpScopes, scopeTitles, pretty, owns, instructions, object } from './core.mjs'
import { IconBtn, Modal, Code } from './ui.jsx'
import ComplexEditor from './editors/ComplexEditor.jsx'
import { ModelSettings, Plugins } from './editors/Builders.jsx'
import { KeyEditor } from './secondary.jsx'
import { removalPrompt, summaryValue, typeLabel } from './summary.mjs'

export const common = [
  ['模型与推理', Cpu, ['model', 'effortLevel', 'alwaysThinkingEnabled', 'fastMode']],
  ['交互偏好', MessagesSquare, ['language', 'outputStyle', 'theme', 'editorMode']],
  [
    '会话与记忆',
    ClipboardList,
    ['autoCompactEnabled', 'autoMemoryEnabled', 'cleanupPeriodDays', 'fileCheckpointingEnabled'],
  ],
]
const aliases = {
  model: ['默认模型', '选择新会话使用的 Claude 模型'],
  effortLevel: ['推理强度', '控制模型处理任务时的推理深度'],
  alwaysThinkingEnabled: ['扩展思考', '在支持的模型上启用扩展思考'],
  fastMode: ['快速模式', '加快响应速度，可能产生额外费用'],
  language: ['回复语言', '设置 Claude 的首选回复语言'],
  outputStyle: ['输出风格', '调整 Claude 的回答方式与详略程度'],
  theme: ['终端主题', '设置 Claude Code 的界面配色'],
  editorMode: ['编辑模式', '设置终端输入框的编辑方式'],
  autoCompactEnabled: ['自动压缩上下文', '接近上下文上限时自动压缩对话'],
  autoMemoryEnabled: ['自动记忆', '允许 Claude 跨会话记录项目经验'],
  cleanupPeriodDays: ['会话保留天数', '保留本地会话记录的时间，单位为天'],
  fileCheckpointingEnabled: ['文件检查点', '记录文件变更，便于回退编辑'],
}
const options = {
  model: {
    sonnet: 'Claude Sonnet',
    opus: 'Claude Opus',
    haiku: 'Claude Haiku',
    fable: 'Claude Fable',
    best: 'Best · Opus',
    opusplan: 'Opus Plan',
    'sonnet[1m]': 'Sonnet · 1M',
    'opus[1m]': 'Opus · 1M',
  },
  language: {
    chinese: '简体中文',
    'traditional chinese': '繁體中文',
    english: 'English',
    japanese: '日本語',
    korean: '한국어',
    french: 'Français',
    spanish: 'Español',
    german: 'Deutsch',
  },
  outputStyle: {
    Default: '默认风格',
    Proactive: '主动型',
    Concise: '精简型',
    Explanatory: '解释型',
    Learning: '学习型',
  },
  theme: {
    auto: '跟随终端',
    dark: '深色',
    light: '浅色',
    'dark-daltonized': '深色 · 色盲友好',
    'light-daltonized': '浅色 · 色盲友好',
    'dark-ansi': '深色 · ANSI',
    'light-ansi': '浅色 · ANSI',
  },
  editorMode: { normal: '标准', vim: 'Vim' },
}
const docs = 'https://code.claude.com/docs/en/'
export const fields = entries
  .filter((item) => !item.key.includes('.'))
  .map((f) => {
    const t = aliases[f.key]
    return t ? { ...f, title: t[0], description: t[1] } : f
  })
for (const [key, title, category, description] of [
  ['remote', '远程环境', 'remote', '设置远程会话的默认环境 ID'],
  ['$schema', '校验架构', 'tools', '为代码编辑器指定 JSON Schema 地址'],
  ['skippedMarketplaces', '跳过的插件市场', 'plugins', '兼容字段，记录已跳过的插件市场'],
  ['skippedPlugins', '跳过的插件', 'plugins', '兼容字段，记录已跳过的插件'],
  ['subagentStatusLine', '子智能体状态行', 'agents', '兼容字段，配置子智能体状态行'],
  ['requireCoworkFullVmSandbox', 'Cowork 完整虚拟机沙箱', 'enterprise', '仅适用于管理策略的兼容字段'],
]) {
  if (schema.properties[key] && !fields.some((e) => e.key === key))
    fields.push({
      key,
      title,
      category,
      description,
      schema: schema.properties[key],
      scopes: key === 'requireCoworkFullVmSandbox' ? ['managed'] : standard,
      url: docs + (key === 'remote' ? 'settings-reference#remote-defaultenvironmentid' : 'settings'),
    })
}
const byKey = new Map(fields.map((f) => [f.key, f]))
const order = [
  'model',
  'effortLevel',
  'alwaysThinkingEnabled',
  'fastMode',
  'language',
  'permissions',
  'sandbox',
  'hooks',
  'enabledPlugins',
  'theme',
  'editorMode',
  'autoMemoryEnabled',
  'autoCompactEnabled',
  'agent',
  'worktree',
]
const rank = (k) => (order.includes(k) ? order.indexOf(k) : 100)
fields.sort((a, b) => rank(a.key) - rank(b.key))
const matches = (x, q) =>
  [x.key, x.title, x.description, categories[x.category]].some((v) => v?.toLowerCase().includes(q))
export function queryFields(q) {
  const keys = new Set(entries.filter((x) => matches(x, q)).map((e) => e.key.split('.')[0]))
  if (envVars.some((e) => matches(e, q))) keys.add('env')
  if (
    Object.keys(resolveSchema(schema.properties.hooks)?.properties || {}).some((k) =>
      k.toLowerCase().includes(q),
    )
  )
    keys.add('hooks')
  return fields
    .filter((x) => keys.has(x.key) || matches(x, q))
    .sort((a, b) => Number(a.key.toLowerCase() !== q) - Number(b.key.toLowerCase() !== q))
}
function SelectField({ field, value, change, options: opts, free }) {
  const { key, title } = field
  const [custom, set] = useState(false)
  const isCustom = custom || (value != null && !Object.hasOwn(opts, value))
  if (isCustom && free)
    return (
      <div className="customBox">
        <input
          autoFocus={custom}
          className="input"
          aria-label={title}
          value={value ?? ''}
          placeholder="输入自定义值"
          onChange={(e) => change(e.target.value || undefined)}
        />
        <IconBtn
          icon={ChevronsUpDown}
          label="返回预设选项"
          onClick={() => {
            set(false)
            change(undefined)
          }}
        />
      </div>
    )
  const fallback =
    {
      theme: '深色（默认）',
      editorMode: '标准（默认）',
      language: '自动',
      model: '账户默认模型',
      outputStyle: '默认风格',
    }[key] || '未设置'
  return (
    <div className={'selectBox ' + key}>
      {key === 'model' && <img src="/mark.svg" alt="" />}
      <select
        aria-label={title}
        value={value ?? ''}
        onChange={(e) => {
          const v = e.target.value
          if (v === '--custom') {
            set(true)
            change(undefined)
          } else change(v === '' ? undefined : v)
        }}
      >
        <option value="">{fallback}</option>
        {isCustom && <option value={value}>{String(value)}</option>}
        {Object.entries(opts)
          .filter(([v]) => key !== 'outputStyle' || v !== 'Default' || value === 'Default')
          .map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        {free && <option value="--custom">自定义…</option>}
      </select>
      <ChevronDown size={15} />
    </div>
  )
}
function Basic({ field, value, change, s }) {
  const { key, title } = field
  if (key === 'effortLevel')
    return (
      <div role="group" aria-label={title} className="effort">
        {['low', 'medium', 'high', 'xhigh'].map((v, i) => (
          <button
            key={v}
            title={v}
            aria-pressed={value === v}
            className={value === v ? 'selected' : ''}
            onClick={() => change(value === v ? undefined : v)}
          >
            {['低', '中', '高', '极高'][i]}
          </button>
        ))}
      </div>
    )
  if (options[key])
    return (
      <SelectField
        field={field}
        options={options[key]}
        free={key !== 'editorMode'}
        value={value}
        change={change}
      />
    )
  if (s.enum)
    return (
      <SelectField
        field={field}
        options={Object.fromEntries(s.enum.map((v) => [v, v]))}
        value={value}
        change={(v) => change(s.enum.find((x) => String(x) === v))}
      />
    )
  if (s.type === 'boolean') {
    const effective = value ?? s.default ?? (key === 'alwaysThinkingEnabled' || field.defaultText === 'true')
    return (
      <button
        type="button"
        aria-label={title}
        role="switch"
        aria-checked={Boolean(effective)}
        className="switch"
        title={value === undefined ? '未设置，显示默认状态' : '已明确设置'}
        onClick={() => change(!effective)}
      >
        <span />
      </button>
    )
  }
  const numeric = ['number', 'integer'].includes(s.type)
  return (
    <input
      aria-label={title}
      className="input unit"
      placeholder={s.default != null ? '默认 ' + s.default : '未设置'}
      type={numeric ? 'number' : 'text'}
      step={s.type === 'integer' ? 1 : 'any'}
      min={s.minimum}
      max={s.maximum}
      value={value ?? ''}
      onChange={(e) =>
        change(e.target.value === '' ? undefined : numeric ? Number(e.target.value) : e.target.value)
      }
    />
  )
}
function Row({ field, scope, data, setData, issues, search, navigate, autoOpen, summary }) {
  const { key, title, description, scopes } = field
  const s = resolveSchema(field.schema)
  const value = data[key],
    isSet = owns(data, key)
  const [info, setInfo] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [open, setOpen] = useState(Boolean(autoOpen))
  useEffect(() => {
    if (autoOpen) setOpen(true)
  }, [autoOpen])
  const complex =
    key === 'bindings' ||
    key === 'mcpServers' ||
    (!options[key] && (!['string', 'integer', 'number', 'boolean'].includes(s.type) || s.oneOf || s.anyOf))
  const change = (v) => {
    const next = { ...data }
    if (v === undefined) delete next[key]
    else next[key] = v
    setData(next)
  }
  const issue = issues.find((i) => i.level === 'error' && (i.path === key || i.path.startsWith(key + '.')))
  const compatible = !scopes || scopes.includes(scope)
  const children = entries.filter((e) => e.key.startsWith(key + '.'))
  const prompt = removalPrompt(key, value, children.length > 0)
  const scopeNames = (scopes || [scope]).map((item) => scopeTitles[item] || item).join('、')
  return (
    <div className={'field' + (issue ? ' invalid' : '')} id={'field-' + key}>
      <div className="setting">
        <div className="fieldInfo">
          <div className="labelLine">
            <button className="fieldName" title="查看参数说明" onClick={() => setInfo(true)}>
              {title}
            </button>
            <button className="keyName" title="查看默认值和用法" onClick={() => setInfo(true)}>
              {key}
            </button>
            {!compatible && <span className="readOnlyTag">仅参考</span>}
            {isSet && <IconBtn icon={RotateCcw} label={'重置 ' + key} onClick={() => setConfirm(true)} />}
          </div>
          <p>{description}</p>
          {!compatible && (
            <p className="scopeNote">
              仅适用于{scopeNames}，在当前{scopeTitles[scope] || scope}中不会生效。
              {isSet ? ' 当前值仍会保留，建议移除后切换到适用作用域修改。' : ''}
            </p>
          )}
        </div>
        {!compatible && !isSet ? (
          <button className="btn small" onClick={() => navigate(scopes[0], field.category, key)}>
            {scopeTitles[scopes[0]]}
            <ArrowUpRight size={14} />
          </button>
        ) : summary ? (
          <div className="summaryTools">
            <span className={'valueSummary' + (isSet ? ' is-set' : '')}>
              {isSet ? summaryValue(key, s, value, options[key]) : '未设置 · ' + typeLabel(s)}
            </span>
            <button
              className={'btn small' + (open ? ' active' : '')}
              onClick={() => setOpen(!open)}
              aria-expanded={open}
            >
              {open ? '收起' : isSet ? '编辑' : '配置'}
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          </div>
        ) : complex ? (
          <button
            className={'btn small' + (open ? ' active' : '')}
            onClick={() => setOpen(!open)}
            aria-expanded={open}
          >
            {open ? '收起' : isSet ? '编辑' : '配置'}
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        ) : (
          <Basic field={field} s={s} value={value} change={change} />
        )}
      </div>
      {issue && (
        <p className="errorLine">
          {issue.path} · {issue.message}
        </p>
      )}
      {complex && open && (compatible || isSet) && (
        <div className="extended">
          {key === 'bindings' ? (
            <KeyEditor value={value} change={change} />
          ) : (
            <ComplexEditor field={field} value={value} onChange={change} search={search} scope={scope} />
          )}
        </div>
      )}
      {!complex && summary && open && (compatible || isSet) && (
        <div className="extended summaryEdit">
          <Basic field={field} s={s} value={value} change={change} />
        </div>
      )}
      {info && (
        <Modal
          title={title}
          subtitle={key}
          close={() => setInfo(false)}
          actions={
            <>
              {field.url && (
                <a className="textBtn" href={field.url} target="_blank" rel="noreferrer">
                  官方文档 <ExternalLink size={14} />
                </a>
              )}
              <div className="spacer" />
              {isSet && (
                <button
                  className="btn"
                  onClick={() => {
                    setInfo(false)
                    setConfirm(true)
                  }}
                >
                  移除设置
                </button>
              )}
              <button className="btn primary" onClick={() => setInfo(false)}>
                完成
              </button>
            </>
          }
        >
          <p>{description}</p>
          <div className="detailMeta">
            <p>适用于 {scopes?.map((s) => scopeTitles[s]).join('、') || scopeTitles[scope]}</p>
            <p>默认值　{field.defaultText ?? String(s.default ?? '未设置')}</p>
            {s.enum && <p>可选值　{s.enum.join(' / ')}</p>}
          </div>
          {field.example !== undefined && (
            <>
              <h3>配置示例</h3>
              <Code raw={pretty({ [key]: field.example })} />
            </>
          )}
          {children.map((c) => (
            <p key={c.key} className="childLink">
              <a href={c.url} target="_blank" rel="noreferrer">
                {c.key}
              </a>
              　{c.description}
            </p>
          ))}
        </Modal>
      )}
      {confirm && (
        <Modal
          title="移除设置"
          subtitle={key}
          close={() => setConfirm(false)}
          actions={
            <>
              <button className="btn" onClick={() => setConfirm(false)}>
                取消
              </button>
              <button
                className="btn danger"
                onClick={() => {
                  change(undefined)
                  setConfirm(false)
                }}
              >
                确认移除
              </button>
            </>
          }
        >
          <p>{prompt.title}</p>
          <p>{prompt.body}</p>
        </Modal>
      )}
    </div>
  )
}
function InstructionFiles({ data, setData }) {
  const plugins = data.pluginConfigs ?? {}
  const key =
    owns(plugins, 'agents-md@builtin') && !owns(plugins, 'cc-plugin-agents-md@builtin')
      ? 'agents-md@builtin'
      : 'cc-plugin-agents-md@builtin'
  const plugin = plugins[key] ?? {}
  const options = plugin.options ?? {}
  if (!object(plugins) || !object(plugin) || !object(options)) return null
  function select(v) {
    const next = structuredClone(data)
    if (v) {
      next.pluginConfigs = { ...plugins, [key]: { ...plugin, options: { ...options, instructionFiles: v } } }
    } else if (next.pluginConfigs?.[key]?.options) {
      const target = next.pluginConfigs[key]
      delete target.options.instructionFiles
      if (!Object.keys(target.options).length) delete target.options
      if (!Object.keys(target).length) delete next.pluginConfigs[key]
      if (!Object.keys(next.pluginConfigs).length) delete next.pluginConfigs
    }
    setData(next)
  }
  return (
    <section className="card routeCard">
      <div>
        <b>启动时加载的指令</b>
        <p>写入内置插件的 instructionFiles 偏好</p>
      </div>
      <div className="spacer" />
      <select
        className="input"
        aria-label="启动时加载的指令"
        value={options.instructionFiles ?? ''}
        onChange={(e) => select(e.target.value)}
      >
        <option value="">默认加载策略</option>
        <option value="claude-md-or-agents-md">优先 CLAUDE.md</option>
        <option value="claude-md-and-agents-md">同时加载 AGENTS.md</option>
        <option value="claude-md">仅 CLAUDE.md</option>
        <option value="managed-only">仅托管指令与自动记忆</option>
      </select>
    </section>
  )
}
export function Form(props) {
  const { page, scope, data, search, navigate, focus, notify } = props
  const [filter, setFilter] = useState('')
  const [view, setView] = useState(props.initialView || 'scope')
  const q = search.toLowerCase().trim()
  const eligible = (f) => f.scopes.includes(scope) || owns(data, f.key)
  const known = fields.filter(eligible)
  const configured = known.filter((f) => owns(data, f.key))
  const reference = fields.filter((f) => !f.scopes.includes(scope))
  const source =
    view === 'cross'
      ? fields
      : view === 'set'
        ? configured
        : view === 'unset'
          ? known.filter((f) => !owns(data, f.key))
          : view === 'reference'
            ? reference
            : known
  const summary = page === 'all'
  let groups = []
  let items = []
  if (!q && instructions.includes(scope)) {
    const content = data.content || ''
    return (
      <>
        <div className="filterLine">
          {instructions.map((s) => (
            <button
              key={s}
              className={'btn small' + (s === scope ? ' active' : '')}
              onClick={() => navigate(s, 'instructions')}
            >
              {scopeTitles[s]}
            </button>
          ))}
        </div>
        <section className="card jsonEditor">
          <div className="cardTitle">
            <FileText size={18} />
            <h2>{scope === 'localMd' ? 'CLAUDE.local.md' : 'CLAUDE.md'}</h2>
            <div className="spacer" />
            <small className="muted">{content.split('\n').length} 行</small>
          </div>
          <textarea
            spellCheck={false}
            aria-label="编辑 Markdown 指令"
            className="mdInput"
            placeholder={'# 项目说明\n\n## 常用命令\n\n## 编码约定'}
            value={content}
            onChange={(e) => props.setData({ content: e.target.value })}
          />
          <div className="previewFoot">
            <span className="muted">使用 Markdown 编写。工具不会展开 @ 引用或读取被引用的文件。</span>
          </div>
        </section>
      </>
    )
  }
  if (q) {
    items = queryFields(q)
  } else if (page === 'common') {
    groups = common.map(([title, I, keys]) => [
      title,
      I,
      keys
        .map((k) => byKey.get(k))
        .filter(Boolean)
        .filter(eligible),
    ])
  } else if (mcpScopes.includes(scope)) {
    items = [
      {
        key: 'mcpServers',
        title: 'MCP 服务器',
        description: '配置标准输入输出、HTTP、WebSocket 或 SSE 连接',
        url: docs + 'mcp',
        schema: { type: 'object' },
      },
    ]
  } else if (scope === 'keybindings') {
    items = [
      {
        key: 'bindings',
        title: '按键绑定',
        description: '按使用场景设置快捷键，选择「解除绑定」可移除默认动作。',
        url: docs + 'keybindings',
        schema: { type: 'array' },
      },
    ]
  } else if (page === 'all') {
    const list = filter ? source.filter((f) => f.category === filter) : source
    for (const [key, name] of Object.entries(categories)) {
      const part = list.filter((f) => f.category === key)
      if (part.length) groups.push([name, SlidersHorizontal, part])
    }
  } else {
    items = known.filter((f) => f.category === page)
    if (page === 'plugins')
      items = items.filter((f) => !['enabledPlugins', 'extraKnownMarketplaces'].includes(f.key))
    if (page === 'model') items = items.filter((f) => f.key !== 'modelSettings')
  }
  if (items.length)
    groups.push([
      q
        ? '匹配的设置'
        : scope === 'keybindings'
          ? '快捷键映射'
          : mcpScopes.includes(scope)
            ? scopeTitles[scope]
            : categories[page],
      SlidersHorizontal,
      items,
    ])
  const unknown = Object.keys(data).filter((k) => !byKey.has(k) && standard.includes(scope))
  const noResults = !groups.some((g) => g[2].length)
  return (
    <>
      {page === 'all' && !q && (
        <div className="filterLine">
          {[
            ['scope', '当前范围', known.length],
            ['set', '已配置', configured.length],
            ['unset', '未配置', known.length - configured.length],
            ['reference', '仅参考', reference.length],
            ['cross', '所有范围', fields.length],
          ].map(([v, t, n]) => (
            <button
              key={v}
              className={'btn small' + (view === v ? ' active' : '')}
              onClick={() => {
                setView(v)
                setFilter('')
              }}
            >
              {t} ({n})
            </button>
          ))}
          <select
            className="input"
            aria-label="配置分类"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">按分类筛选</option>
            {Object.entries(categories).map(
              ([k, n]) =>
                source.some((f) => f.category === k) && (
                  <option value={k} key={k}>
                    {n}
                  </option>
                ),
            )}
          </select>
        </div>
      )}
      {page === 'mcp' && !q && (
        <div className="card routeCard">
          <FolderCog size={20} />
          <div>
            <b>管理 MCP 服务器</b>
            <p>选择要写入的服务器配置文件</p>
          </div>
          <div className="spacer" />
          {mcpScopes.map((s) => (
            <button key={s} className="btn small" onClick={() => navigate(s, 'servers')}>
              {scopeTitles[s]}
            </button>
          ))}
        </div>
      )}
      {page === 'memory' && !q && (
        <div className="card routeCard">
          <FileText size={20} />
          <div>
            <b>CLAUDE.md 指令文件</b>
            <p>管理个人偏好与项目约定</p>
          </div>
          <div className="spacer" />
          <button className="btn small" onClick={() => navigate(scope + 'Md', 'instructions')}>
            编辑指令 <ChevronRight size={15} />
          </button>
        </div>
      )}
      {page === 'memory' && !q && ['user', 'managed'].includes(scope) && <InstructionFiles {...props} />}
      {page === 'plugins' && !q && (
        <Plugins data={data} setData={props.setData} scope={scope} notify={notify} />
      )}
      {page === 'model' && !q && <ModelSettings data={data} setData={props.setData} />}
      {mcpScopes.includes(scope) && !q && (
        <div className="filterLine">
          {mcpScopes.map((s) => (
            <button
              key={s}
              className={'btn small' + (s === scope ? ' active' : '')}
              onClick={() => navigate(s, 'servers')}
            >
              {scopeTitles[s]}
            </button>
          ))}
        </div>
      )}
      {page === 'all' && !q && unknown.length > 0 && (
        <p className="hint">已保留未收录的键 {unknown.join('、')}。可在 JSON 编辑器中修改。</p>
      )}
      {groups.map(
        ([title, I, part]) =>
          part.length > 0 && (
            <section key={title} className="card group">
              <div className="cardTitle">
                <I size={18} />
                <h2>{title}</h2>
              </div>
              {part.map((f) => (
                <Row
                  key={f.key}
                  {...props}
                  field={f}
                  summary={summary}
                  autoOpen={
                    focus === f.key ||
                    ([
                      'permissions',
                      'sandbox',
                      'env',
                      'hooks',
                      'enabledPlugins',
                      'bindings',
                      'mcpServers',
                    ].includes(f.key) &&
                      page !== 'all' &&
                      (!q || items.length < 5))
                  }
                />
              ))}
            </section>
          ),
      )}
      {noResults && (
        <section className="card empty">
          <FileJson size={26} />
          <h3>
            {q
              ? '没有找到匹配的设置'
              : view === 'set'
                ? '还没有配置可识别的设置'
                : view === 'unset'
                  ? '当前范围的设置都已配置'
                  : view === 'reference'
                    ? '当前作用域没有仅参考的设置'
                    : '此范围没有可用的设置'}
          </h3>
          <p>
            {q
              ? '试试中文名称、JSON 键或环境变量名。'
              : view === 'reference'
                ? '仅适用于其他作用域的设置会显示在这里。'
                : '可切换到其他配置范围，或查看全部设置。'}
          </p>
          <button
            className="btn"
            onClick={() => {
              setView('cross')
              setFilter('')
              navigate('user', 'all')
            }}
          >
            查看全部设置
          </button>
        </section>
      )}
    </>
  )
}
