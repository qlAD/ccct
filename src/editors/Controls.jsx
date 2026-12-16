import React, { useId, useState } from 'react'
import { Eye, EyeOff, Plus, SlidersHorizontal, Trash2 } from 'lucide-react'

export function IconButton({ label, children, danger, ...props }) {
  return (
    <button
      type="button"
      className={'cx-icon' + (danger ? ' cx-danger' : '')}
      aria-label={label}
      title={label}
      {...props}
    >
      {children}
    </button>
  )
}

export function Remove({ label, onClick }) {
  return (
    <IconButton label={label} danger onClick={onClick}>
      <Trash2 size={14} />
    </IconButton>
  )
}

export function Add({ children, ...props }) {
  return (
    <button type="button" className="cx-add" {...props}>
      <Plus size={14} />
      {children}
    </button>
  )
}

export function secretName(name) {
  return (
    !/(?:Var|Path|Url|Type)$/i.test(name) &&
    /token(?!s|_limit|_budget)|secret|passw|credential|api_?key|authorization|cookie|_headers$|private_?key|proxy$/i.test(
      name,
    )
  )
}

export function TextControl({ label, value, onChange, placeholder, secret, multiline, hints }) {
  const [shown, setShown] = useState(null)
  const revealed = !!shown && shown.value === value
  const id = useId()
  const input = {
    className: 'cx-input',
    value: value ?? '',
    onChange: (e) => {
      if (revealed) setShown({ value: e.target.value })
      onChange(e.target.value)
    },
    placeholder,
    'aria-label': label,
    autoComplete: 'off',
    spellCheck: false,
  }
  if (multiline || value?.includes?.('\n')) {
    if (!secret || revealed)
      return (
        <div className="cx-control">
          <textarea rows="3" {...input} />
          {secret && (
            <IconButton label="隐藏内容" onClick={() => setShown(null)}>
              <EyeOff size={15} />
            </IconButton>
          )}
        </div>
      )
  }
  return (
    <div className="cx-control">
      <input
        {...input}
        type={secret && !revealed ? 'password' : 'text'}
        list={hints?.length ? id : undefined}
        readOnly={secret && !revealed && (multiline || value?.includes?.('\n'))}
        placeholder={secret && !revealed && multiline ? '点击右侧图标，展开编辑多行内容' : placeholder}
      />
      {secret && (
        <IconButton
          label={revealed ? '隐藏内容' : '显示内容'}
          onClick={() => setShown(revealed ? null : { value })}
        >
          {revealed ? <EyeOff size={15} /> : <Eye size={15} />}
        </IconButton>
      )}
      {!!hints?.length && (
        <datalist id={id}>
          {hints.map((item) => (
            <option key={item} value={item} />
          ))}
        </datalist>
      )}
    </div>
  )
}

export function Select({ label, value, onChange, options, unset = '未设置', disabled }) {
  const selected = options.findIndex((option) => option.value === value)
  return (
    <select
      className="cx-select"
      aria-label={label}
      disabled={disabled}
      value={selected}
      onChange={(e) => onChange(options[Number(e.target.value)]?.value)}
    >
      {unset !== false && (
        <option value={-1}>{selected === -1 && value !== undefined ? String(value) : unset}</option>
      )}
      {options.map((opt, i) => (
        <option key={i} value={i}>
          {opt.label ?? String(opt.value)}
        </option>
      ))}
    </select>
  )
}

const ruleExamples = {
  Bash: 'npm run lint',
  PowerShell: 'Get-ChildItem *',
  Read: './docs/**',
  Edit: './src/**',
  WebFetch: 'domain:example.com',
  Agent: 'model:opus',
  Skill: 'review',
}

export function PermissionRule({ label, value, onChange, placeholder }) {
  const [draft, setDraft] = useState(null)
  const tools = [...Object.keys(ruleExamples), 'WebSearch', 'mcp__server__*']
  const result = draft && (draft.pattern ? draft.tool + '(' + draft.pattern + ')' : draft.tool)
  function open() {
    const parts = /^([^()]+)(?:\(([\s\S]*)\))?$/.exec(value || '')
    setDraft({ tool: parts?.[1] || '', pattern: parts?.[2] || '', original: value })
  }
  if (!draft || draft.original !== value)
    return (
      <div className="cx-line">
        <TextControl
          {...{ label, value, onChange, placeholder }}
          hints={['Bash(npm run lint)', 'Bash(git status)', 'Read(./docs/**)', 'Edit(./src/**)']}
        />
        <IconButton label={'分项编辑 ' + label} onClick={open}>
          <SlidersHorizontal size={14} />
        </IconButton>
      </div>
    )
  return (
    <div className="cx-stack">
      <TextControl
        label={label + ' 工具名'}
        value={draft.tool}
        placeholder="工具名，如 Bash"
        onChange={(tool) => setDraft({ ...draft, tool })}
        hints={tools}
      />
      <TextControl
        label={label + ' 匹配内容'}
        value={draft.pattern}
        placeholder={
          (Object.hasOwn(ruleExamples, draft.tool) && ruleExamples[draft.tool]) || '匹配内容（可选）'
        }
        onChange={(pattern) => setDraft({ ...draft, pattern })}
      />
      {draft.tool && <code>{result}</code>}
      {draft.tool && !draft.pattern && (
        <span className="cx-note">未填写匹配内容时，规则针对该工具的所有调用。</span>
      )}
      <div className="cx-line">
        <button
          type="button"
          className="cx-add"
          disabled={!draft.tool.trim() || /[\s()]/.test(draft.tool)}
          onClick={() => {
            onChange(result)
            setDraft(null)
          }}
        >
          填入规则
        </button>
        <button type="button" className="cx-text" onClick={() => setDraft(null)}>
          取消
        </button>
      </div>
    </div>
  )
}
