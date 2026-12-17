import React, { useState } from 'react'
import { ArrowDown, ArrowUp, Check, ChevronRight, Pencil, RotateCcw, X } from 'lucide-react'
import { entries, ifEvents, schema } from '../../shared/catalog.mjs'
import { Add, IconButton, PermissionRule, Remove, Select, TextControl, secretName } from './Controls'
import Environment from './Environment'
import { Permissions } from './Builders'
import { eventTitles, examples, labels, matchers, modeLabels, supportsHandler } from './labels.mjs'
import {
  changeVariant,
  initial,
  isObject,
  kind,
  matchVariant,
  mcpSchema,
  resolve,
  updateKey,
  variantLabel,
  variants,
} from './schema.mjs'
import './editors.css'

const index = new Map(entries.map((e) => [e.key, e]))
const own = (obj, key) => (Object.hasOwn(obj, key) ? obj[key] : undefined)
const tail = (path) => path.split('.').at(-1)
const mcpRoot = (path) => path === 'mcpServers' || path === 'managedMcpServers'
const mcpEntry = (path) => /^(?:mcpServers|managedMcpServers)\.[^.]+$/.test(path)
const hookEvent = (path) => /^hooks\.[^.]+$/.test(path)
const isHandler = (path) => /^hooks\.[^.]+\.\d+\.hooks\.\d+$/.test(path)

function titleFor(path) {
  const key = tail(path)
  if (key === 'timeout' && mcpEntry(path.slice(0, -8))) return '超时（毫秒）'
  if (key === 'matcher' && /^hooks\.FileChanged\.\d+\.matcher$/.test(path))
    return '监听文件名（用 | 分隔）'
  if (key === 'input' && path.startsWith('modelPricing.')) return '输入'
  const title = index.get(path)?.title
  return title && title !== path && title !== key ? title : own(labels, key) || key
}

export default function ComplexEditor({ field, value, onChange, search = '', scope }) {
  const path = field.key
  const spec = mcpRoot(path)
    ? mcpSchema(path === 'managedMcpServers')
    : field.schema || own(schema.properties, path) || {}
  return (
    <div className="cx-editor" key={path}>
      <NodeEditor {...{ spec, path, value, onChange, search, scope }} />
    </div>
  )
}

function NodeEditor({ spec, path, value, onChange, search, depth = 0, listItem = false, scope }) {
  const source = resolve(spec)
  const choices = variants(source).filter(
    (choice) =>
      !isHandler(path) ||
      supportsHandler(path.split('.')[1], variantLabel(choice)) ||
      value?.type === variantLabel(choice),
  )
  const active = matchVariant(choices, value)
  const node = choices[active] || source
  const type = node.type || (node.properties ? 'object' : kind(value))
  const label = mcpEntry(path) ? '传输协议' : isHandler(path) ? '处理类型' : '值类型'
  const common = { spec: node, path, value, onChange, depth: depth + 1, search, scope }

  if (depth > 30) return <span className="cx-note">嵌套层级较深，请使用 JSON 编辑器修改。</span>
  if (value !== undefined && type !== kind(value) && !(type === 'integer' && typeof value === 'number')) {
    return (
      <div className="cx-line">
        <span className="cx-note">当前值的类型不正确</span>
        <button type="button" className="cx-add" onClick={() => onChange(initial(node))}>
          重建此项
        </button>
      </div>
    )
  }
  let body
  if (path === 'env') body = <Environment {...common} />
  else if (path === 'permissions') body = <Permissions {...common} />
  else if (path === 'hooks') body = <HookEvents {...common} />
  else if (type === 'object') body = <ObjectEditor {...common} />
  else if (type === 'array') body = <ListEditor {...common} />
  else body = <Scalar {...common} listItem={listItem} />

  if (!choices.length) return body
  if (choices.length === 1 && value !== undefined)
    return (
      <div className="cx-stack">
        <span className="cx-note">
          {label} · {variantLabel(node)}
        </span>
        {body}
      </div>
    )
  return (
    <div className="cx-stack">
      <div className="cx-choice">
        <span>{label}</span>
        <Select
          label={path + ' ' + label}
          value={value === undefined ? undefined : active}
          unset={value === undefined ? '选择类型' : false}
          options={choices.map((c, i) => ({ label: variantLabel(c), value: i }))}
          onChange={(choice) => choice !== undefined && onChange(changeVariant(node, choices[choice], value))}
        />
      </div>
      {value !== undefined && body}
    </div>
  )
}

function Scalar({ spec, path, value, onChange, listItem }) {
  const name = tail(path)
  const [root, event] = path.split('.')
  const matcher = root === 'hooks' && name === 'matcher' && own(matchers, event)
  const hookIf = root === 'hooks' && name === 'if'
  const placeholder = hookIf
    ? event === 'PreSkillShellCommand'
      ? 'Bash(git *)'
      : 'Edit(*.ts)'
    : matcher
      ? '例如 ' + matcher[0]
      : own(examples, path) ||
        own(examples, name) ||
        (spec.default !== undefined ? String(spec.default) : '输入值')
  if ('const' in spec || spec.type === 'null') return <code>{String(spec.const ?? null)}</code>
  if (spec.enum || spec.type === 'boolean') {
    const options = spec.enum
      ? spec.enum.map((v) => ({
          value: v,
          label: name === 'defaultMode' && own(modeLabels, v) ? modeLabels[v] + ' · ' + v : String(v),
        }))
      : [
          { value: true, label: '开启' },
          { value: false, label: '关闭' },
        ]
    return (
      <Select
        options={options}
        value={value}
        onChange={onChange}
        label={path}
        unset={listItem ? false : '未设置'}
      />
    )
  }
  if (spec.type === 'integer' || spec.type === 'number') {
    return (
      <input
        className="cx-input"
        type="number"
        aria-label={path}
        min={spec.minimum}
        max={spec.maximum}
        step={spec.type === 'integer' ? 1 : 'any'}
        placeholder={placeholder}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.valueAsNumber)}
      />
    )
  }
  const sensitive =
    secretName(name) ||
    /\.headers\./i.test(path) ||
    (typeof value === 'string' && /^(sk-ant-|bearer\s)/i.test(value))
  const rule = /^permissions\.(allow|ask|deny)\.\d+$/.test(path)
  if (rule)
    return (
      <PermissionRule
        label={path}
        value={value}
        onChange={onChange}
        placeholder={own(examples, path.slice(0, path.lastIndexOf('.')))}
      />
    )
  return (
    <TextControl
      label={path}
      value={value}
      onChange={onChange}
      secret={sensitive}
      hints={matcher}
      multiline={['prompt', 'commit', 'pr'].includes(name)}
      placeholder={
        listItem
          ? own(examples, path.slice(0, path.lastIndexOf('.'))) ||
            own(examples, path.split('.').at(-2)) ||
            '输入值'
          : placeholder
      }
    />
  )
}

function Fold({ title, startOpen, children }) {
  const [open, setOpen] = useState(!!startOpen)
  return (
    <div className="cx-fold">
      <button className="cx-toggle" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight size={14} />
        {title}
      </button>
      {open && children}
    </div>
  )
}

function ObjectEditor({ spec, path, value, onChange, depth, search, scope }) {
  const properties = spec.properties || {}
  const defined = Object.keys(properties)
  const extra = Object.keys(value || {}).filter((k) => !Object.hasOwn(properties, k))
  const permission = path === 'permissions'
  const handler = isHandler(path)
  const handlerEvent = handler ? path.split('.')[1] : ''
  const hookGroup = /^hooks\.[^.]+\.\d+$/.test(path)
  const groupEvent = hookGroup ? path.split('.')[1] : ''
  const frequent = permission
    ? ['defaultMode', 'allow', 'ask', 'deny', 'additionalDirectories']
    : mcpEntry(path)
      ? ['url', 'command', 'args', 'env', 'headers']
      : isHandler(path)
        ? ['command', 'url', 'prompt', 'server', 'tool', 'input', 'timeout']
        : []
  const visible = defined.filter((k) => {
    if (k === 'matcher' && hookGroup && !own(matchers, groupEvent)) {
      return value?.matcher !== undefined
    }
    if (handler && k === 'if' && !ifEvents.has(handlerEvent) && value?.if === undefined) return false
    if (
      handler &&
      handlerEvent === 'Interrupt' &&
      ['async', 'asyncRewake'].includes(k) &&
      value?.[k] === undefined
    )
      return false
    if (
      handler &&
      k === 'shell' &&
      Array.isArray(value?.args) &&
      value.args.length > 0 &&
      value?.shell === undefined
    )
      return false
    if (!('const' in properties[k])) return true
    if (mcpEntry(path) && k === 'type' && properties[k].const === 'stdio' && value?.type === undefined)
      return false
    return value !== undefined && value[k] !== properties[k].const && spec.required?.includes(k)
  })
  const main = frequent.length ? frequent.filter((k) => visible.includes(k)) : visible
  const more = visible.filter((k) => !main.includes(k))
  const dynamic = spec.additionalProperties !== false && (!!spec.additionalProperties || !defined.length)

  function set(key, item) {
    const next = updateKey(value ?? initial(spec), key, item)
    onChange(next)
  }
  function field(key) {
    const subpath = path + '.' + key
    const child = resolve(properties[key])
    const current = value && own(value, key)
    const title = titleFor(subpath)
    const required = spec.required?.includes(key)
    const list = child.type === 'array'
    const nested = child.type === 'object' || variants(child).length > 0
    const caption = (
      <span className="cx-caption" title={index.get(subpath)?.description || child.description}>
        {title}
        {required && <span className="cx-asterisk"> *</span>}
        {title !== key && <code>{key}</code>}
      </span>
    )
    const control =
      'const' in child ? (
        <button className="cx-add" type="button" onClick={() => set(key, child.const)}>
          设为 {String(child.const)}
        </button>
      ) : (
        <NodeEditor
          spec={child}
          path={subpath}
          value={current}
          onChange={(next) => set(key, next)}
          depth={depth}
          search={search}
          scope={scope}
        />
      )
    const reset = current !== undefined && !required && (
      <IconButton label={'移除 ' + subpath} onClick={() => set(key, undefined)}>
        <RotateCcw size={13} />
      </IconButton>
    )
    const blockList =
      list && (resolve(child.items).type === 'object' || variants(resolve(child.items)).length > 0)
    return (
      <div
        key={key}
        className={
          'cx-field' +
          (nested || (list && current?.length) ? ' cx-wide' : '') +
          (blockList ? ' cx-block-list' : '')
        }
      >
        {nested ? (
          <Fold
            title={caption}
            startOpen={
              required ||
              current !== undefined ||
              (search && subpath.toLowerCase().includes(search.toLowerCase()))
            }
          >
            {control}
          </Fold>
        ) : (
          <>
            {caption}
            <div className="cx-flex">{control}</div>
          </>
        )}
        {reset}
      </div>
    )
  }
  return (
    <div className="cx-stack">
      {handler && handlerEvent === 'SessionStart' && value?.type === 'mcp_tool' && (
        <div className="cx-note">启动时 MCP 尚未连接，只有之后重新触发的会话开始事件可用。</div>
      )}
      {hookGroup && groupEvent === 'FileChanged' && (
        <div className="cx-note">匹配条件填写要监听的文件名列表，用 | 分隔。</div>
      )}
      {handler && Array.isArray(value?.args) && value.args.length > 0 && (
        <div className="cx-note">填写 args 后直接启动程序，请把命令栏改为程序名，shell 不会生效。</div>
      )}
      {main.length > 0 && <div className="cx-fields">{main.map(field)}</div>}
      {more.length > 0 && (
        <Fold
          title={'更多选项 · ' + more.length}
          startOpen={more.some(
            (k) =>
              (value && Object.hasOwn(value, k)) ||
              (search && k.toLowerCase().includes(search.toLowerCase())),
          )}
        >
          <div className="cx-fields">{more.map(field)}</div>
        </Fold>
      )}
      {(dynamic || extra.length > 0) && (
        <MapEditor
          spec={spec}
          path={path}
          value={value || {}}
          keys={extra}
          onChange={onChange}
          depth={depth}
          allowAdd={dynamic}
          search={search}
          scope={scope}
        />
      )}
      {permission && (
        <div className="cx-note">同一操作匹配多条规则时，拒绝优先，其次为询问，最后为允许。</div>
      )}
    </div>
  )
}

function ListEditor({ spec, path, value, onChange, depth, search, scope }) {
  const items = value || []
  const itemSpec = resolve(spec.items)
  const listOfObjects = ['object', 'array'].includes(itemSpec.type) || !!variants(itemSpec).length
  const event = hookEvent(path)
  const handlers = path.startsWith('hooks.') && path.endsWith('.hooks')
  const rule = /^permissions\.(allow|ask|deny)$/.test(path)
  function move(from, by) {
    const result = [...items]
    result.splice(from + by, 0, ...result.splice(from, 1))
    onChange(result)
  }
  function add() {
    onChange([...items, initial(itemSpec)])
  }
  return (
    <div className="cx-stack">
      {items.map((item, i) => {
        const subpath = path + '.' + i
        const buttons = (
          <div className="cx-buttons">
            {items.length > 1 && (
              <>
                <IconButton label={'上移 ' + subpath} onClick={() => move(i, -1)} disabled={!i}>
                  <ArrowUp size={13} />
                </IconButton>
                <IconButton
                  label={'下移 ' + subpath}
                  onClick={() => move(i, 1)}
                  disabled={i + 1 === items.length}
                >
                  <ArrowDown size={13} />
                </IconButton>
              </>
            )}
            <Remove label={'删除 ' + subpath} onClick={() => onChange(items.filter((_, n) => i !== n))} />
          </div>
        )
        const edit = (
          <NodeEditor
            spec={itemSpec}
            value={item}
            path={subpath}
            depth={depth}
            listItem
            search={search}
            scope={scope}
            onChange={(next) =>
              onChange(items.map((v, n) => (i === n ? (next === undefined ? '' : next) : v)))
            }
          />
        )
        return listOfObjects ? (
          <div className="cx-panel cx-stack" key={i}>
            <div className="cx-line">
              <span className="cx-note cx-flex">
                {event ? '匹配组' : handlers ? '处理程序' : '列表项'} {i + 1}
              </span>
              {buttons}
            </div>
            {edit}
          </div>
        ) : (
          <div key={i} className="cx-line">
            <div className="cx-flex">{edit}</div>
            {buttons}
          </div>
        )
      })}
      <div className="cx-line">
        <Add
          onClick={add}
          aria-label={'添加 ' + path}
          disabled={spec.maxItems !== undefined && items.length >= spec.maxItems}
        >
          {event ? '添加匹配组' : handlers ? '添加处理程序' : rule ? '添加规则' : '添加一项'}
        </Add>
        {value === undefined && !spec.minItems && depth === 1 && (
          <button type="button" className="cx-text" onClick={() => onChange([])}>
            设为空列表
          </button>
        )}
        {value !== undefined && !items.length && <span className="cx-note">空列表 []</span>}
      </div>
    </div>
  )
}

function HookEvents({ spec, value = {}, onChange, depth, search, scope }) {
  const [event, setEvent] = useState()
  const events = Object.keys(spec.properties || {})
  const names = events.filter((key) => !Object.hasOwn(value, key))
  const match = names.find(
    (key) => search && key.toLowerCase().includes(search.replace(/^hooks\./i, '').toLowerCase()),
  )
  const current = names.includes(event) ? event : match || names[0]
  const title = (name) => (own(eventTitles, name) ? eventTitles[name] + ' · ' : '') + name
  return (
    <div className="cx-stack">
      {Object.keys(value).map((key) => (
        <div key={key} className="cx-stack">
          <div className="cx-line">
            <strong className="cx-flex">{title(key)}</strong>
            <Remove label={'删除事件 ' + key} onClick={() => onChange(updateKey(value, key, undefined))} />
          </div>
          <NodeEditor
            path={'hooks.' + key}
            spec={own(spec.properties, key) || {}}
            value={value[key]}
            depth={depth}
            scope={scope}
            onChange={(next) => onChange(updateKey(value, key, next))}
          />
        </div>
      ))}
      {current && (
        <div className="cx-line">
          <Select
            label="钩子事件"
            unset={false}
            value={current}
            onChange={setEvent}
            options={names.map((key) => ({ value: key, label: title(key) }))}
          />
          <Add
            onClick={() =>
              onChange(updateKey(value, current, [initial(resolve(spec.properties[current]).items)]))
            }
          >
            添加事件
          </Add>
        </div>
      )}
      <div className="cx-note">只添加可信的处理程序。Claude Code 会在匹配事件发生时调用它们。</div>
    </div>
  )
}

function MapEditor({ spec, path, value, keys, onChange, depth, allowAdd, search, scope }) {
  const [draft, setDraft] = useState('')
  const [renaming, setRenaming] = useState()
  const [nextName, setNextName] = useState('')
  const servers = mcpRoot(path)
  const keyName = servers ? '服务名称' : own(examples, path) || own(examples, tail(path)) || '键名'
  const nestedSpec = resolve(spec.additionalProperties)
  const long =
    servers || nestedSpec.type === 'object' || nestedSpec.type === 'array' || variants(nestedSpec).length > 0
  const name = draft.trim()
  function invalid(key) {
    if (!key) return '请输入名称'
    if (['constructor', '__proto__', 'prototype'].includes(key)) return '请勿使用保留名称'
    if (Object.hasOwn(value, key) || Object.hasOwn(spec.properties || {}, key)) return '名称已存在'
    if (servers && !/^[a-zA-Z0-9_-]+$/.test(key)) return '服务名仅支持字母、数字、连字符和下划线'
  }
  function add() {
    if (invalid(name)) return
    onChange(updateKey(value, name, initial(nestedSpec)))
    setDraft('')
  }
  function rename(key) {
    const next = nextName.trim()
    if (invalid(next)) return
    onChange(Object.fromEntries(Object.entries(value).map(([k, v]) => [k === key ? next : k, v])))
    setRenaming(undefined)
  }
  return (
    <div className="cx-stack">
      {keys.map((key) => {
        const edit = (
          <NodeEditor
            path={path + '.' + key}
            spec={nestedSpec}
            value={value[key]}
            depth={depth}
            search={search}
            scope={scope}
            onChange={(next) => onChange(updateKey(value, key, next))}
          />
        )
        return (
          <div key={key} className={long ? 'cx-panel cx-stack' : 'cx-map-row'}>
            <div className="cx-line">
              {renaming === key ? (
                <>
                  <input
                    className="cx-input"
                    aria-label={'重命名 ' + key}
                    value={nextName}
                    onChange={(e) => setNextName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        rename(key)
                      }
                    }}
                  />
                  <IconButton
                    label="确认名称"
                    disabled={!!invalid(nextName.trim())}
                    onClick={() => rename(key)}
                  >
                    <Check size={14} />
                  </IconButton>
                  <IconButton label="取消重命名" onClick={() => setRenaming(undefined)}>
                    <X size={14} />
                  </IconButton>
                </>
              ) : (
                <>
                  <code className="cx-flex">{key}</code>
                  {allowAdd && (
                    <IconButton
                      label={'修改名称 ' + key}
                      onClick={() => {
                        setRenaming(key)
                        setNextName(key)
                      }}
                    >
                      <Pencil size={13} />
                    </IconButton>
                  )}
                </>
              )}
              <Remove label={'删除 ' + key} onClick={() => onChange(updateKey(value, key, undefined))} />
            </div>
            {renaming === key && nextName !== key && invalid(nextName.trim()) && (
              <span className="cx-note">{invalid(nextName.trim())}</span>
            )}
            {edit}
          </div>
        )
      })}
      {allowAdd && (
        <>
          <div className="cx-line">
            <input
              className="cx-input"
              placeholder={keyName}
              aria-label={path + ' ' + keyName}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              spellCheck={false}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  add()
                }
              }}
            />
            <Add disabled={!!invalid(name)} onClick={add}>
              {servers ? '添加服务' : '添加'}
            </Add>
          </div>
          {name && invalid(name) && <span className="cx-note">{invalid(name)}</span>}
        </>
      )}
      {servers && (
        <div className="cx-note">
          {path === 'managedMcpServers'
            ? '组织托管服务仅支持 HTTPS，不能引用环境变量。'
            : '在地址或请求头中使用 ${VAR} 引用环境变量，避免将凭据写入共享文件。'}
        </div>
      )}
    </div>
  )
}
