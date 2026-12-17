import React, { useState } from 'react'
import { Copy as CopyIcon, Cpu, Pencil, Plus, Puzzle, Store, Terminal } from 'lucide-react'
import { IconButton, Remove } from './Controls'
import { isObject, updateKey } from './schema.mjs'

const modes = {
  '': ['未设置', '沿用其他作用域或 Claude Code 自身的默认模式。'],
  default: ['标准模式', '可直接读取工作目录内的文件，编辑文件、执行大部分命令前会询问。'],
  plan: ['计划模式', '先分析代码和制定方案，适合需要先审阅方案的任务。'],
  acceptEdits: ['接受编辑', '允许自动编辑文件并运行 mkdir、mv 等常用文件操作命令。'],
  auto: ['自动审查', '由分类器检查敏感操作，具体可用性取决于模型、方案与组织策略。'],
  dontAsk: ['拒绝未批准的操作', '自动拒绝原本需要用户确认的操作，仍允许预先批准的工具。'],
  bypassPermissions: ['跳过权限检查', '高风险。允许在不询问的情况下直接执行操作，只应在隔离环境中使用。'],
  manual: ['手动模式', '标准模式的别名。'],
}
const modeOrder = ['default', 'plan', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions', 'manual']
const policies = {
  deny: [
    '拒绝',
    '禁止匹配的工具调用。文件规则不能完全阻止脚本访问文件。',
    ['Read(./.env)', 'Read(./secrets/**)', 'Edit(./dist/**)'],
  ],
  ask: [
    '询问',
    '工具调用匹配规则时，请求你的确认。',
    ['Bash(git push *)', 'WebFetch', 'Edit(./package.json)'],
  ],
  allow: [
    '允许',
    '匹配的调用免于询问。请尽量缩小授权范围。',
    ['Bash(git status)', 'Bash(npm run lint)', 'Read(./docs/**)'],
  ],
}
const rulePattern = /^(?:[A-Za-z][\w.-]*|mcp__[\w.*-]+)(?:\((?!\s*\)$)[^\n\r]+\))?$/

function Flag({ label, hint, value, onChange }) {
  const known = value === undefined || typeof value === 'boolean'
  return (
    <div className="cx-line">
      <div className="cx-flex">
        <span>{label}</span>
        {hint && <div className="cx-note">{hint}</div>}
      </div>
      <select
        className="cx-select cx-short"
        aria-label={label}
        value={value === undefined ? '' : String(value)}
        onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value === 'true')}
      >
        <option value="">未设置</option>
        <option value="true">开启</option>
        <option value="false">关闭</option>
        {!known && <option value={String(value)}>{String(value)}</option>}
      </select>
    </div>
  )
}

function TextList({ label, example, values, hint, onChange }) {
  const list = Array.isArray(values) ? values : []
  const invalid = values !== undefined && !Array.isArray(values)
  const [draft, setDraft] = useState('')
  const [index, setIndex] = useState(-1)
  const [error, setError] = useState('')
  function submit(e) {
    e.preventDefault()
    const value = draft.trim()
    if (!value) {
      setError('请填写' + label)
      return
    }
    if (list.some((item, i) => i !== index && item === value)) {
      setError('此项已存在')
      return
    }
    const next = [...list]
    next[index === -1 ? list.length : index] = value
    onChange(next)
    setDraft('')
    setIndex(-1)
    setError('')
  }
  function remove(i) {
    const next = list.filter((_, j) => j !== i)
    onChange(next.length ? next : undefined)
    if (index === i) {
      setDraft('')
      setIndex(-1)
      setError('')
    }
  }
  return (
    <div className="cx-stack">
      {invalid && <span className="cx-note cx-bad">{label} 的格式不是字符串数组，请检查 JSON。</span>}
      <form className="cx-line" onSubmit={submit}>
        <input
          className="cx-input cx-flex"
          aria-label={label}
          placeholder={example}
          spellCheck={false}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value)
            setError('')
          }}
        />
        <button type="submit" className="cx-add">
          {index === -1 ? '添加' : '更新'}
        </button>
        {index !== -1 && (
          <button
            type="button"
            className="cx-text"
            onClick={() => {
              setIndex(-1)
              setDraft('')
              setError('')
            }}
          >
            取消
          </button>
        )}
      </form>
      {hint && <span className="cx-note">{hint}</span>}
      {error && (
        <span className="cx-note cx-bad" role="alert">
          {error}
        </span>
      )}
      {list.map((value, i) => (
        <div className="cx-line" key={i}>
          <code className="cx-flex">{typeof value === 'string' ? value : JSON.stringify(value)}</code>
          <IconButton
            label={'编辑' + label + ' ' + value}
            onClick={() => {
              setIndex(i)
              setDraft(String(value))
              setError('')
            }}
          >
            <Pencil size={13} />
          </IconButton>
          <Remove label={'移除' + label + ' ' + value} onClick={() => remove(i)} />
        </div>
      ))}
    </div>
  )
}

export function Permissions({ value, onChange, scope }) {
  const p = isObject(value) ? value : {}
  const projectScope = scope === 'project' || scope === 'local'
  const put = (key, next) => onChange(updateKey(p, key, next))
  const rawMode = p.defaultMode
  const mode = rawMode === undefined ? '' : String(rawMode)
  const knownMode = Object.hasOwn(modes, mode)
  const bypassDisabled = p.disableBypassPermissionsMode === 'disable'
  const [policy, setPolicy] = useState('ask')
  const [rule, setRule] = useState('')
  const [editing, setEditing] = useState(null)
  const [ruleError, setRuleError] = useState('')
  const keys = Object.keys(policies)
  const modeDisabled = (key) =>
    (projectScope && ['auto', 'bypassPermissions'].includes(key)) ||
    (key === 'bypassPermissions' && bypassDisabled)
  const clearEdit = () => {
    setEditing(null)
    setRule('')
    setRuleError('')
  }
  function applyRule() {
    const text = rule.trim()
    if (!rulePattern.test(text)) {
      setRuleError('请填写工具名或 Tool(匹配内容) 格式的规则')
      return
    }
    const current = Array.isArray(p[policy]) ? p[policy] : []
    if (current.some((v, i) => v === text && !(editing?.key === policy && editing.index === i))) {
      setRuleError('同类规则已存在')
      return
    }
    let next = p
    if (editing && editing.key !== policy) {
      const previous = (Array.isArray(p[editing.key]) ? p[editing.key] : []).filter(
        (_, i) => i !== editing.index,
      )
      next = updateKey(next, editing.key, previous.length ? previous : undefined)
    }
    const list = [...(Array.isArray(next[policy]) ? next[policy] : [])]
    if (editing?.key === policy) list[editing.index] = text
    else list.push(text)
    onChange(updateKey(next, policy, list))
    clearEdit()
  }
  function removeRule(key, index) {
    const list = (Array.isArray(p[key]) ? p[key] : []).filter((_, i) => i !== index)
    put(key, list.length ? list : undefined)
    if (editing?.key === key) clearEdit()
  }
  const stringValue = (key, fallback = '') =>
    typeof p[key] === 'string' ? p[key] : fallback
  return (
    <div className="cx-stack">
      <div className="cx-panel cx-stack">
        <strong>默认权限模式</strong>
        <div className="cx-line">
          <select
            className="cx-select"
            aria-label="默认权限模式"
            value={mode}
            onChange={(e) => {
              const next = e.target.value
              if (
                next === 'bypassPermissions' &&
                !window.confirm('此模式跳过重要操作的权限提示。确定要启用吗？')
              )
                return
              put('defaultMode', next || undefined)
            }}
          >
            {!knownMode && <option value={mode}>{mode || '未设置'}</option>}
            {modeOrder.map((key) => (
              <option key={key} value={key} disabled={modeDisabled(key)}>
                {modes[key][0]} · {key}
              </option>
            ))}
          </select>
        </div>
        <div className={mode === 'bypassPermissions' ? 'cx-note cx-bad' : 'cx-note'}>
          {knownMode ? modes[mode][1] : '当前为自定义值，请核对官方文档。'}
          {projectScope && ['auto', 'bypassPermissions'].includes(mode)
            ? ' 该模式从项目或本地设置中读取时不生效。'
            : ''}
        </div>
        <div className="cx-line">
          <div className="cx-flex">
            <span>禁止跳过权限检查</span>
            <div className="cx-note">禁止后默认权限模式不能选择跳过权限检查。</div>
          </div>
          <select
            className="cx-select cx-short"
            aria-label="禁止跳过权限检查"
            value={stringValue('disableBypassPermissionsMode')}
            onChange={(e) => put('disableBypassPermissionsMode', e.target.value || undefined)}
          >
            <option value="">未设置</option>
            <option value="disable">禁止</option>
            {p.disableBypassPermissionsMode !== undefined &&
              p.disableBypassPermissionsMode !== 'disable' && (
                <option value={p.disableBypassPermissionsMode}>
                  {String(p.disableBypassPermissionsMode)}
                </option>
              )}
          </select>
        </div>
        <div className="cx-line">
          <div className="cx-flex">
            <span>禁用自动模式</span>
            <div className="cx-note">从权限模式切换菜单中移除自动模式。</div>
          </div>
          <select
            className="cx-select cx-short"
            aria-label="禁用自动模式"
            value={stringValue('disableAutoMode')}
            onChange={(e) => put('disableAutoMode', e.target.value || undefined)}
          >
            <option value="">未设置</option>
            <option value="disable">禁用</option>
            {p.disableAutoMode !== undefined && p.disableAutoMode !== 'disable' && (
              <option value={p.disableAutoMode}>{String(p.disableAutoMode)}</option>
            )}
          </select>
        </div>
      </div>
      <div className="cx-panel cx-stack">
        <strong>工具权限规则</strong>
        <span className="cx-note">同一次调用匹配多条规则时，按拒绝、询问、允许的顺序处理。</span>
        <form
          className="cx-line"
          onSubmit={(e) => {
            e.preventDefault()
            applyRule()
          }}
        >
          <select
            className="cx-select cx-short"
            aria-label="规则类型"
            value={policy}
            onChange={(e) => {
              setPolicy(e.target.value)
              setRuleError('')
            }}
          >
            {keys.map((key) => (
              <option key={key} value={key}>
                {policies[key][0]} · {key}
              </option>
            ))}
          </select>
          <input
            className="cx-input cx-flex"
            aria-label="工具规则"
            value={rule}
            placeholder={policies[policy][2][0]}
            spellCheck={false}
            onChange={(e) => {
              setRule(e.target.value)
              setRuleError('')
            }}
          />
          <button type="submit" className="cx-add">
            {editing ? '更新规则' : '添加规则'}
          </button>
          {editing && (
            <button type="button" className="cx-text" onClick={clearEdit}>
              取消
            </button>
          )}
        </form>
        <span className="cx-note">{policies[policy][1]}</span>
        <div className="cx-line">
          <span className="cx-note">填入示例</span>
          {policies[policy][2].map((text) => (
            <button
              type="button"
              key={text}
              className="cx-text"
              onClick={() => {
                setRule(text)
                setRuleError('')
              }}
            >
              {text}
            </button>
          ))}
        </div>
        {ruleError && (
          <span className="cx-note cx-bad" role="alert">
            {ruleError}
          </span>
        )}
        {keys.flatMap((key) =>
          (Array.isArray(p[key]) ? p[key] : []).map((ruleValue, i) => (
            <div className="cx-line" key={key + '-' + i}>
              <span className={'cx-tag cx-tag-' + key}>{policies[key][0]}</span>
              <code className="cx-flex">
                {typeof ruleValue === 'string' ? ruleValue : JSON.stringify(ruleValue)}
              </code>
              {keys.some(
                (other) =>
                  other !== key &&
                  Array.isArray(p[other]) &&
                  p[other].includes(ruleValue),
              ) && <span className="cx-note cx-warn">多类匹配</span>}
              <IconButton
                label={'编辑规则 ' + ruleValue}
                onClick={() => {
                  setEditing({ key, index: i })
                  setPolicy(key)
                  setRule(String(ruleValue))
                  setRuleError('')
                }}
              >
                <Pencil size={13} />
              </IconButton>
              <Remove label={'删除规则 ' + ruleValue} onClick={() => removeRule(key, i)} />
            </div>
          )),
        )}
      </div>
      <div className="cx-panel cx-stack">
        <strong>工作目录与限制</strong>
        <TextList
          label="额外目录"
          example="../shared"
          values={p.additionalDirectories}
          hint="额外目录将获得文件访问权限。启用下方限制时，建议在用户配置中添加目录。"
          onChange={(next) => put('additionalDirectories', next)}
        />
        <Flag
          label="限制工作目录外的读取"
          hint="限制 Read、Grep、Glob 等文件工具，部分系统文件除外。"
          value={p.blockReadsOutsideWorkingDirectories}
          onChange={(next) => put('blockReadsOutsideWorkingDirectories', next)}
        />
        <Flag
          label="限制工作目录外的写入"
          hint="限制编辑类工具，还会阻止它们修改 Claude Code 配置。"
          value={p.blockWritesOutsideWorkingDirectories}
          onChange={(next) => put('blockWritesOutsideWorkingDirectories', next)}
        />
        <Flag
          label="需要询问时直接拒绝"
          hint="自动拒绝原本需要用户确认的操作，仍允许预先批准的工具。"
          value={p.denyInsteadOfPrompting}
          onChange={(next) => put('denyInsteadOfPrompting', next)}
        />
      </div>
    </div>
  )
}

const pluginId = /^[\w][\w.-]*@[\w][\w.-]*$/
const marketName = /^[\w][\w.-]*$/
const sources = {
  github: {
    title: 'GitHub 仓库',
    field: 'repo',
    placeholder: 'owner/repository',
    validate: (v) => (/^[\w.-]+\/[\w.-]+$/.test(v) ? '' : '请使用 owner/repository 格式'),
  },
  git: {
    title: 'Git 仓库',
    field: 'url',
    placeholder: 'https://git.example.com/plugins.git',
    validate: (v) =>
      /^https?:\/\/[^\s]+\.git$/i.test(v) ? '' : '请输入以 .git 结尾的 HTTP 或 HTTPS 地址',
  },
  url: {
    title: '远程清单',
    field: 'url',
    placeholder: 'https://example.com/marketplace.json',
    validate: (v) =>
      /^https?:\/\/[^\s]+$/i.test(v) ? '' : '请输入清单的 HTTP 或 HTTPS 地址',
  },
  npm: {
    title: 'NPM 软件包',
    field: 'package',
    placeholder: '@scope/plugin',
    validate: (v) => (/^\S+$/.test(v) ? '' : '请填写软件包名称'),
  },
  hostPattern: {
    title: '主机匹配',
    field: 'hostPattern',
    placeholder: 'example.com',
    validate: (v) => (/^\S+$/.test(v) ? '' : '请填写主机模式'),
  },
  file: {
    title: '本地清单',
    field: 'path',
    placeholder: './marketplace.json',
    validate: (v) => (v ? '' : '请填写清单路径'),
  },
  directory: {
    title: '本地目录',
    field: 'path',
    placeholder: './my-marketplace',
    validate: (v) => (v ? '' : '请填写目录路径'),
  },
  settings: {
    title: '内联清单',
    field: 'plugins',
    placeholder: '[{"name":"example","source":{"source":"github","repo":"owner/repo"}}]',
    multiline: true,
    validate: (v) => {
      try {
        const list = JSON.parse(v)
        if (
          !Array.isArray(list) ||
          !list.every(
            (item) => isObject(item) && typeof item.name === 'string' && item.name.trim() && isObject(item.source),
          )
        )
          return '请填写包含 name 和 source 的插件对象数组'
        return ''
      } catch {
        return '请填写有效的 JSON 数组'
      }
    },
  },
}
const blankMarket = { key: '', name: '', type: 'github', value: '', auto: '' }

export function Plugins({ data, setData, scope = 'user', notify }) {
  const plugins = isObject(data.enabledPlugins) ? data.enabledPlugins : {}
  const marketKey =
    Object.hasOwn(data, 'additionalMarketplaces') && !Object.hasOwn(data, 'extraKnownMarketplaces')
      ? 'additionalMarketplaces'
      : 'extraKnownMarketplaces'
  const markets = isObject(data[marketKey]) ? data[marketKey] : {}
  const [id, setId] = useState('')
  const [error, setError] = useState('')
  const [command, choose] = useState('install')
  const [target, select] = useState('')
  const [market, setMarket] = useState(blankMarket)
  const [marketError, setMarketError] = useState('')
  const keys = Object.keys(plugins)
  const validPlugins = keys.filter((key) => pluginId.test(key))
  const plugin = validPlugins.includes(target) ? target : validPlugins[0] || ''
  const cli = plugin ? `claude plugin ${command} ${plugin} --scope ${scope}` : 'claude plugin list'
  const info = sources[market.type]

  function putPlugins(next) {
    setData(updateKey(data, 'enabledPlugins', Object.keys(next).length ? next : undefined))
  }
  function putMarkets(next) {
    setData(updateKey(data, marketKey, Object.keys(next).length ? next : undefined))
  }
  function addPlugin(e) {
    e.preventDefault()
    const name = id.trim()
    if (!pluginId.test(name)) {
      setError('请使用 plugin-name@marketplace-name 格式')
      return
    }
    if (Object.hasOwn(plugins, name)) {
      setError('此插件已配置')
      return
    }
    putPlugins(updateKey(plugins, name, true))
    setError('')
    setId('')
  }
  function removePlugin(name) {
    const next = { ...plugins }
    delete next[name]
    putPlugins(next)
    if (target === name) select('')
  }
  function applyMarket(e) {
    e.preventDefault()
    const name = market.name.trim()
    const value = market.value.trim()
    if (name === '__proto__' || !marketName.test(name)) {
      setMarketError('请使用字母、数字、连字符、下划线或点作为市场名称')
      return
    }
    if (!value) {
      setMarketError('请填写市场来源')
      return
    }
    if (market.key !== name && Object.hasOwn(markets, name)) {
      setMarketError('已存在同名市场')
      return
    }
    const problem = info.validate(value)
    if (problem) {
      setMarketError(problem)
      return
    }
    const previous = market.key && isObject(markets[market.key]) ? markets[market.key] : {}
    const source =
      previous.source?.source === market.type ? { ...previous.source } : { source: market.type }
    if (market.type === 'settings') {
      source.name = name
      source.plugins = JSON.parse(value)
    } else {
      source[info.field] = value
    }
    let nextMarket = { ...previous, source }
    nextMarket = updateKey(
      nextMarket,
      'autoUpdate',
      market.auto === '' ? undefined : market.auto === 'true',
    )
    const next = { ...markets }
    if (market.key && market.key !== name) delete next[market.key]
    next[name] = nextMarket
    putMarkets(next)
    setMarket(blankMarket)
    setMarketError('')
  }
  function editMarket(key) {
    const item = isObject(markets[key]) ? markets[key] : {}
    const source = isObject(item.source) ? item.source : {}
    if (!Object.hasOwn(sources, source.source)) return
    setMarket({
      key,
      name: key,
      type: source.source,
      value:
        source.source === 'settings'
          ? JSON.stringify(source.plugins ?? [], null, 2)
          : String(source[sources[source.source].field] ?? ''),
      auto: item.autoUpdate === undefined ? '' : String(Boolean(item.autoUpdate)),
    })
    setMarketError('')
  }

  return (
    <div className="cx-editor buildPage">
      <section className="card group">
        <div className="cardTitle">
          <Puzzle size={18} />
          <h2>插件启用状态</h2>
        </div>
        <div className="buildBody cx-stack">
          <p className="cx-note">
            使用「插件名@市场名」登记并启用插件。安装和更新需要在终端执行，请检查插件来源。
          </p>
          <form className="cx-line" onSubmit={addPlugin}>
            <input
              className="cx-input cx-flex"
              aria-label="插件标识"
              placeholder="code-review@claude-plugins-official"
              spellCheck={false}
              value={id}
              onChange={(e) => {
                setId(e.target.value)
                setError('')
              }}
            />
            <button type="submit" className="cx-add">
              <Plus size={14} />
              添加插件
            </button>
          </form>
          {error && (
            <span className="cx-note cx-bad" role="alert">
              {error}
            </span>
          )}
          {!keys.length && <span className="cx-note">还未登记插件。</span>}
          {keys.map((name) => (
            <div className="cx-line" key={name}>
              <code className="cx-flex">{name}</code>
              <select
                className="cx-select cx-short"
                aria-label={name + ' 启用状态'}
                value={String(plugins[name])}
                onChange={(e) =>
                  putPlugins(updateKey(plugins, name, e.target.value === 'true'))
                }
              >
                <option value="true">启用</option>
                <option value="false">停用</option>
                {typeof plugins[name] !== 'boolean' && (
                  <option value={String(plugins[name])}>自定义</option>
                )}
              </select>
              <Remove label={'移除插件 ' + name} onClick={() => removePlugin(name)} />
            </div>
          ))}
        </div>
      </section>
      <section className="card group">
        <div className="cardTitle">
          <Store size={18} />
          <h2>插件市场</h2>
        </div>
        <div className="buildBody cx-stack">
          <p className="cx-note">
            名称必须和清单中的 name 一致。更改来源前，请检查市场是否可信。
          </p>
          <form className="cx-stack" onSubmit={applyMarket}>
            <div className="cx-line">
              <input
                className="cx-input cx-flex"
                aria-label="市场名称"
                placeholder="team-tools"
                value={market.name}
                onChange={(e) => {
                  setMarket({ ...market, name: e.target.value })
                  setMarketError('')
                }}
              />
              <select
                className="cx-select cx-short"
                aria-label="来源类型"
                value={market.type}
                onChange={(e) => {
                  setMarket({ ...market, type: e.target.value, value: '' })
                  setMarketError('')
                }}
              >
                {Object.entries(sources).map(([key, item]) => (
                  <option key={key} value={key}>
                    {item.title} · {key}
                  </option>
                ))}
              </select>
            </div>
            {info.multiline ? (
              <textarea
                className="cx-input"
                rows={3}
                aria-label="来源值"
                placeholder={info.placeholder}
                spellCheck={false}
                value={market.value}
                onChange={(e) => {
                  setMarket({ ...market, value: e.target.value })
                  setMarketError('')
                }}
              />
            ) : (
              <input
                className="cx-input"
                aria-label="来源值"
                placeholder={info.placeholder}
                spellCheck={false}
                value={market.value}
                onChange={(e) => {
                  setMarket({ ...market, value: e.target.value })
                  setMarketError('')
                }}
              />
            )}
            <div className="cx-line">
              <select
                className="cx-select cx-short"
                aria-label="自动更新"
                value={market.auto}
                onChange={(e) => setMarket({ ...market, auto: e.target.value })}
              >
                <option value="">默认更新策略</option>
                <option value="true">自动更新</option>
                <option value="false">手动更新</option>
              </select>
              <div className="cx-flex" />
              {market.key && (
                <button
                  type="button"
                  className="cx-text"
                  onClick={() => {
                    setMarket(blankMarket)
                    setMarketError('')
                  }}
                >
                  取消
                </button>
              )}
              <button type="submit" className="cx-add">
                <Plus size={14} />
                {market.key ? '更新市场' : '添加市场'}
              </button>
            </div>
          </form>
          {marketError && (
            <span className="cx-note cx-bad" role="alert">
              {marketError}
            </span>
          )}
          {Object.keys(markets).map((key) => {
            const item = isObject(markets[key]) ? markets[key] : {}
            const source = isObject(item.source) ? item.source : {}
            const sourceInfo = sources[source.source]
            const detail =
              source.source === 'settings'
                ? `${Array.isArray(source.plugins) ? source.plugins.length : 0} 项插件`
                : String(source[sourceInfo?.field] ?? '')
            return (
              <div className="cx-line" key={key}>
                <div className="cx-flex">
                  <code>{key}</code>
                  <div className="cx-note">
                    {sourceInfo ? sourceInfo.title + ' · ' + detail : '自定义来源'} ·{' '}
                    {item.autoUpdate === undefined
                      ? '默认更新策略'
                      : item.autoUpdate
                        ? '自动更新'
                        : '手动更新'}
                  </div>
                </div>
                {sourceInfo && (
                  <IconButton label={'编辑市场 ' + key} onClick={() => editMarket(key)}>
                    <Pencil size={13} />
                  </IconButton>
                )}
                <Remove
                  label={'删除市场 ' + key}
                  onClick={() => {
                    const next = { ...markets }
                    delete next[key]
                    putMarkets(next)
                    if (market.key === key) {
                      setMarket(blankMarket)
                      setMarketError('')
                    }
                  }}
                />
              </div>
            )
          })}
        </div>
      </section>
      <section className="card group">
        <div className="cardTitle">
          <Terminal size={18} />
          <h2>终端命令</h2>
        </div>
        <div className="buildBody cx-stack">
          <p className="cx-note">
            复制到项目终端执行。可在 Claude Code 会话中用 /plugin 管理插件，用 /reload-plugins
            重新加载。
          </p>
          {validPlugins.length > 0 && (
            <div className="cx-line">
              <select
                className="cx-select cx-short"
                aria-label="选择插件命令"
                value={command}
                onChange={(e) => choose(e.target.value)}
              >
                <option value="install">安装</option>
                <option value="update">更新</option>
                <option value="uninstall">卸载</option>
                <option value="enable">启用</option>
                <option value="disable">停用</option>
              </select>
              <select
                className="cx-select"
                aria-label="选择插件"
                value={plugin}
                onChange={(e) => select(e.target.value)}
              >
                {validPlugins.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </div>
          )}
          <div className="cx-line">
            <code className="cx-flex">{cli}</code>
            <IconButton
              label="复制插件命令"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(cli)
                  notify?.('已复制到剪贴板')
                } catch {
                  notify?.('无法写入剪贴板，请选中命令后手动复制')
                }
              }}
            >
              <CopyIcon size={14} />
            </IconButton>
          </div>
        </div>
      </section>
    </div>
  )
}

export function ModelSettings({ data, setData }) {
  const perModel = isObject(data.modelSettings) ? data.modelSettings : {}
  const [id, setId] = useState('')
  const [level, setLevel] = useState('high')
  const [error, setError] = useState('')
  const effort = [
    ['low', '低'],
    ['medium', '中'],
    ['high', '高'],
    ['xhigh', '超高'],
  ]
  const validId = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/
  function putModel(model, next) {
    const map = { ...perModel }
    if (next && Object.keys(next).length) map[model] = next
    else delete map[model]
    setData(updateKey(data, 'modelSettings', Object.keys(map).length ? map : undefined))
  }
  function setEffort(model, next) {
    const current = isObject(perModel[model]) ? { ...perModel[model] } : {}
    if (next) current.effortLevel = next
    else delete current.effortLevel
    putModel(model, current)
  }
  function apply(e) {
    e.preventDefault()
    const name = id.trim()
    if (!validId.test(name)) {
      setError('请输入有效的模型 ID，例如 claude-opus-5-5')
      return
    }
    const current = isObject(perModel[name]) ? { ...perModel[name] } : {}
    current.effortLevel = level
    putModel(name, current)
    setId('')
    setError('')
  }
  return (
    <div className="cx-editor buildPage">
      <section className="card group">
        <div className="cardTitle">
          <Cpu size={18} />
          <h2>按模型设置思考强度</h2>
        </div>
        <div className="buildBody cx-stack">
          <p className="cx-note">
            使用服务商的完整模型 ID。Claude Code 在用户配置中会忽略部分新模型的全局思考强度，包括
            Opus 5.5、Sonnet 5.5 和 Haiku 5.5。此处的设置优先。
          </p>
          {Object.entries(perModel).map(([model, settings]) => {
            const extras = isObject(settings)
              ? [
                  settings.maxEffortLevel !== undefined
                    ? '最高 ' + settings.maxEffortLevel
                    : '',
                  settings.autoCompactWindow !== undefined
                    ? '压缩窗口 ' + settings.autoCompactWindow
                    : '',
                ].filter(Boolean)
              : []
            return (
              <div className="cx-line" key={model}>
                <code className="cx-flex">{model}</code>
                {extras.length > 0 && <span className="cx-note">{extras.join(' · ')}</span>}
                <select
                  className="cx-select cx-short"
                  aria-label={model + ' 思考强度'}
                  value={isObject(settings) && settings.effortLevel !== undefined ? String(settings.effortLevel) : ''}
                  onChange={(e) => setEffort(model, e.target.value)}
                >
                  <option value="">未设置</option>
                  {effort.map(([value, title]) => (
                    <option key={value} value={value}>
                      {title} · {value}
                    </option>
                  ))}
                </select>
                <Remove label={'移除模型 ' + model} onClick={() => putModel(model)} />
              </div>
            )
          })}
          {!Object.keys(perModel).length && (
            <span className="cx-note">还没有按模型覆盖的思考强度。</span>
          )}
          <form className="cx-line" onSubmit={apply}>
            <input
              className="cx-input cx-flex"
              aria-label="模型 ID"
              placeholder="例如 claude-opus-5-5"
              value={id}
              onChange={(e) => {
                setId(e.target.value)
                setError('')
              }}
            />
            <select
              className="cx-select cx-short"
              aria-label="新模型的思考强度"
              value={level}
              onChange={(e) => setLevel(e.target.value)}
            >
              {effort.map(([value, title]) => (
                <option key={value} value={value}>
                  {title} · {value}
                </option>
              ))}
            </select>
            <button type="submit" className="cx-add">
              <Plus size={14} />
              应用
            </button>
          </form>
          {error && (
            <span className="cx-note cx-bad" role="alert">
              {error}
            </span>
          )}
          <span className="cx-note">
            maxEffortLevel 与 autoCompactWindow 可在「全部设置」或 JSON 编辑器中修改。
          </span>
        </div>
      </section>
    </div>
  )
}
