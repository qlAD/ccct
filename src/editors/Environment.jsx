import React, { useEffect, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, ExternalLink, Plus, Search, X } from 'lucide-react'
import {
  envIgnoredInProject,
  envVars,
  isHostOnlyEnv,
  isNonProjectEnv,
  isReadOnlyEnv,
} from '../../shared/catalog.mjs'
import { Add, IconButton, Remove, TextControl, secretName } from './Controls'
import { updateKey } from './schema.mjs'

const pageSize = 5
const variables = new Map(envVars.map((entry) => [entry.key, entry]))
const common = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_MODEL',
  'CLAUDE_CODE_MAX_OUTPUT_TOKENS',
  'MAX_THINKING_TOKENS',
]
const known = Array.from(new Set([...common.filter((k) => variables.has(k)), ...variables.keys()]))
const valid = /^[A-Za-z_][A-Za-z0-9_]*$/

function fromSearch(search) {
  const term = search.trim().replace(/^env\./i, '')
  if (!term || /^(env|环境变量)$/i.test(term)) return ''
  return known.some(
    (key) =>
      key.includes(term.toUpperCase()) ||
      variables.get(key).description?.toLowerCase().includes(term.toLowerCase()),
  )
    ? term
    : ''
}

export default function Environment({ value = {}, onChange, search = '', spec, scope }) {
  const [query, setQuery] = useState(() => fromSearch(search))
  const [page, setPage] = useState(0)
  useEffect(() => {
    setQuery(fromSearch(search))
    setPage(0)
  }, [search])
  const name = query.trim()
  const term = name.toLowerCase()
  const matches = (key) =>
    key.toLowerCase().includes(term) || variables.get(key)?.description?.toLowerCase().includes(term)
  const configured = Object.keys(value).filter(matches)
  const filtered = known.filter(matches)
  const suggested = filtered.find((key) => key.toLowerCase() === term)
  if (suggested) filtered.unshift(...filtered.splice(filtered.indexOf(suggested), 1))
  const canAdd =
    valid.test(name) &&
    !['constructor', 'prototype', '__proto__'].includes(name) &&
    !Object.hasOwn(value, name) &&
    !suggested
  const pages = Math.ceil(filtered.length / pageSize)

  function setFilter(text) {
    setQuery(text)
    setPage(0)
  }
  function add(key) {
    if (!key || !valid.test(key) || Object.hasOwn(value, key) || isReadOnlyEnv(key)) return
    const suggestedValue = spec.properties?.[key]?.enum?.[0] ?? ''
    onChange(updateKey(value, key, suggestedValue))
    setFilter(key)
  }

  return (
    <div className="cx-stack">
      <div className="cx-line">
        <div className="cx-search">
          <Search size={15} />
          <input
            className="cx-input"
            spellCheck={false}
            value={query}
            aria-label="搜索或新增环境变量"
            placeholder={'搜索 ' + known.length + ' 个环境变量，或输入自定义名称'}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                add(suggested || (canAdd ? name : filtered[0]))
              }
            }}
          />
          {query && (
            <IconButton label="清空变量筛选" onClick={() => setFilter('')}>
              <X size={15} />
            </IconButton>
          )}
        </div>
        {canAdd && <Add onClick={() => add(name)}>自定义变量</Add>}
      </div>
      {name && !valid.test(name) && !filtered.length && (
        <span className="cx-note">名称应以字母或下划线开头，仅包含字母、数字和下划线。</span>
      )}
      {['constructor', 'prototype', '__proto__'].includes(name) && (
        <span className="cx-note">请勿使用保留名称。</span>
      )}
      {configured.map((key) => {
        const entry = variables.get(key)
        const meta = spec.properties?.[key]
        const projectRestricted =
          (scope === 'project' || scope === 'local') &&
          isNonProjectEnv(key) &&
          !envIgnoredInProject(key, value[key])
        return (
          <div className="cx-panel cx-stack" key={key}>
            <div className="cx-line">
              <code className="cx-flex">{key}</code>
              {entry?.deprecated && <span className="cx-note">已弃用</span>}
              {isHostOnlyEnv(key) && <span className="cx-note">仅参考 · 启动环境变量</span>}
              {entry?.url && (
                <a
                  href={entry.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={'查看 ' + key + ' 的官方文档'}
                >
                  <ExternalLink size={14} />
                </a>
              )}
              <Remove label={'删除变量 ' + key} onClick={() => onChange(updateKey(value, key, undefined))} />
            </div>
            {entry?.description && <div className="cx-note">{entry.description}</div>}
            {projectRestricted && (
              <div className="cx-note cx-bad">项目和本地配置中不支持该变量，请使用用户设置或启动环境。</div>
            )}
            <TextControl
              label={key}
              value={typeof value[key] === 'string' ? value[key] : JSON.stringify(value[key])}
              secret={
                secretName(key) || (typeof value[key] === 'string' && /^(sk-ant-|bearer\s)/i.test(value[key]))
              }
              multiline={key === 'ANTHROPIC_CUSTOM_HEADERS'}
              hints={meta?.enum}
              placeholder={secretName(key) ? '敏感值将以明文写入文件' : '输入变量值'}
              onChange={(next) => onChange(updateKey(value, key, next))}
            />
          </div>
        )
      })}
      {!!filtered.length && (
        <div className="cx-catalog">
          <div className="cx-line">
            <span className="cx-note cx-flex">
              {name ? '匹配的变量' : '环境变量目录'} · {filtered.length}
            </span>
            {pages > 1 && (
              <>
                <IconButton label="上一页变量" disabled={!page} onClick={() => setPage(page - 1)}>
                  <ChevronLeft size={14} />
                </IconButton>
                <span className="cx-note">
                  {page + 1} / {pages}
                </span>
                <IconButton label="下一页变量" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>
                  <ChevronRight size={14} />
                </IconButton>
              </>
            )}
          </div>
          {filtered.slice(page * pageSize, (page + 1) * pageSize).map((key) => {
            const active = Object.hasOwn(value, key)
            const entry = variables.get(key)
            const readOnly = isReadOnlyEnv(key)
            const description =
              (entry.deprecated
                ? '已弃用 · '
                : isHostOnlyEnv(key)
                  ? '启动环境变量 · '
                  : '') + entry.description
            return (
              <button
                className="cx-suggestion"
                type="button"
                key={key}
                title={description}
                aria-label={
                  (active ? '已配置 ' : readOnly ? '仅参考 ' : '添加变量 ') + key
                }
                disabled={active || readOnly}
                onClick={() => add(key)}
              >
                <span className="cx-flex">
                  <code>{key}</code>
                  <span className="cx-note">{description}</span>
                </span>
                {active ? (
                  <Check size={15} />
                ) : readOnly ? (
                  <span className="cx-note">仅参考</span>
                ) : (
                  <Plus size={15} />
                )}
              </button>
            )
          })}
        </div>
      )}
      <div className="cx-note">
        {scope === 'project'
          ? '项目配置可能被提交至版本库，请勿填写真实凭据。界面遮盖无法保护文件中的敏感值。'
          : '密钥仅在表单中遮挡。保存、导出或应用时，变量值会写入文件，请勿输入真实凭据或提交到仓库。'}
      </div>
    </div>
  )
}
