import React, { useState } from 'react'
import {
  Plus,
  Trash2,
  ExternalLink,
  ArrowRight,
  Copy as CopyIcon,
  FilePlus2,
  Pencil,
  History,
  UploadCloud,
} from 'lucide-react'
import { Modal, IconBtn, Copy, Code, Issues, Diff, Mask } from './ui.jsx'
import {
  CONFIG_SOURCE_LABELS,
  scopeTitles,
  parse,
  pretty,
  blank,
  merge,
  standard,
  redact,
  download,
  mcpScopes,
  starter,
  object,
  instructions,
} from './core.mjs'
import { globalKeys } from '../shared/catalog.mjs'
import { actions, contexts } from './keybindings.mjs'
import { flagsWithArgs, optional, buildCommand, descriptions } from './cli.mjs'
import reference from './reference.json' with { type: 'json' }

export function KeyEditor({ value, change }) {
  const list = Array.isArray(value) ? value : []
  const [context, setContext] = useState('Chat')
  const [key, setKey] = useState('')
  const [action, setAction] = useState('chat:externalEditor')
  const normalized = key.toLowerCase().trim()
  if (
    list.some(
      (b) =>
        typeof b?.context !== 'string' ||
        !object(b?.bindings) ||
        Object.values(b.bindings).some((v) => v !== null && typeof v !== 'string'),
    )
  ) {
    return <p className="hint bad">按键映射格式错误。请在 JSON 编辑器中修正，或重置此项。</p>
  }
  function add() {
    const block = list.find((b) => b?.context === context)
    const pair = { [normalized]: action || null }
    change(
      block
        ? list.map((b) => (b === block ? { ...b, bindings: { ...b.bindings, ...pair } } : b))
        : [...list, { context, bindings: pair }],
    )
    setKey('')
  }
  return (
    <div>
      {list.map((b, i) =>
        Object.entries(b?.bindings || {}).map(([k, v]) => (
          <div className="listRow" key={i + '-' + k}>
            <small>{b.context}</small>
            <kbd>{k}</kbd>
            <ArrowRight size={13} />
            <code>{v ?? '解除绑定'}</code>
            <div className="spacer" />
            <IconBtn
              icon={Pencil}
              label="编辑映射"
              onClick={() => {
                setContext(b.context)
                setKey(k)
                setAction(v ?? '')
              }}
            />
            <IconBtn
              icon={Trash2}
              label="移除映射"
              onClick={() => {
                const next = { ...b.bindings }
                delete next[k]
                change(
                  list.flatMap((block) =>
                    block === b ? (Object.keys(next).length ? [{ ...b, bindings: next }] : []) : [block],
                  ),
                )
              }}
            />
          </div>
        )),
      )}
      <div className="keyForm">
        <select
          className="input"
          value={context}
          aria-label="上下文"
          onChange={(e) => setContext(e.target.value)}
        >
          {contexts.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <input
          className="input"
          aria-label="按键组合"
          placeholder="例如 ctrl+e"
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <select
          className="input"
          value={action}
          aria-label="动作"
          onChange={(e) => setAction(e.target.value)}
        >
          <option value="">解除绑定</option>
          {actions.map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
        <button className="btn" disabled={!normalized} onClick={add}>
          {list.some((b) => b?.context === context && Object.hasOwn(b.bindings || {}, normalized))
            ? '更新映射'
            : '添加映射'}
        </button>
      </div>
      <p className="hint">连续按键之间用空格分隔，如 ctrl+k ctrl+s。请确认动作适用于所选场景。</p>
    </div>
  )
}
export function Command({ notify, close, path, flags, setFlags }) {
  const [shell, setShell] = useState('PowerShell')
  const [flag, pick] = useState('--model')
  const { cmd, messages } = buildCommand(flags, shell)
  const incomplete = messages.length > 0
  return (
    <Modal
      title="启动参数"
      subtitle={'组合 ' + reference.flags.length + ' 个命令行选项。仅生成命令，不执行或更改本地配置。'}
      close={close}
      actions={
        <>
          <a
            className="textBtn"
            href="https://code.claude.com/docs/en/cli-reference#cli-flags"
            target="_blank"
            rel="noreferrer"
          >
            参数说明 <ExternalLink size={14} />
          </a>
          <div className="spacer" />
          <button className="btn" onClick={() => setFlags([])}>
            清空
          </button>
          <button className="btn primary" onClick={close}>
            完成
          </button>
        </>
      }
    >
      <div className="tools">
        <select className="input" aria-label="启动选项" value={flag} onChange={(e) => pick(e.target.value)}>
          {reference.flags.map((f) => (
            <option key={f} value={f}>
              {f} · {descriptions[f.slice(2)]}
            </option>
          ))}
        </select>
        <button
          className="btn"
          onClick={() => setFlags([...flags, [flag, flag === '--settings' ? path : '']])}
        >
          <Plus size={15} />
          添加
        </button>
      </div>
      {flags.map(([f, v], i) => (
        <div className="listRow" key={i}>
          <code>{f}</code>
          <div className="spacer" />
          {(flagsWithArgs.has(f) || optional.includes(f)) && (
            <input
              className="input"
              aria-label={f + ' 的值'}
              value={v}
              placeholder={optional.includes(f) ? '可选值' : '参数值'}
              onChange={(e) => setFlags(flags.map((t, j) => (i === j ? [f, e.target.value] : t)))}
            />
          )}
          <IconBtn label="移除参数" icon={Trash2} onClick={() => setFlags(flags.filter((_, j) => i !== j))} />
        </div>
      ))}
      <div className="tools">
        <select
          className="input"
          aria-label="目标终端"
          value={shell}
          onChange={(e) => setShell(e.target.value)}
        >
          <option>PowerShell</option>
          <option>Bash</option>
        </select>
        <div className="spacer" />
        {!incomplete && <Copy text={cmd} notify={notify} />}
      </div>
      <pre className="command">{cmd}</pre>
      <p className={incomplete ? 'bad' : 'hint'}>
        {incomplete
          ? messages.join(' ')
          : '每一行作为一个选项，值按单个参数转义。参数组合和可用性请对照当前 CLI 版本，运行前检查所有参数。'}
      </p>
    </Modal>
  )
}
const time = (d) => new Date(d).toLocaleString('zh-CN', { hour12: false })
export function Operations({
  modal,
  show,
  state,
  scope,
  profile,
  data,
  error,
  issues,
  changes,
  close,
  submit,
  load,
  save,
  apply,
  check,
  notify,
  reset,
  chooseProject,
  environment,
}) {
  const [text, setText] = useState(modal.name || '')
  const [imported, setImported] = useState('')
  const [name, setName] = useState('')
  const [mergeMode, setMerge] = useState(false)
  const [hidden, mask] = useState(true)
  const [invalid, fail] = useState('')
  const { scopes, profiles, backups } = state
  const record = modal.record
  const disk = scopes[scope]
  const cancel = (
    <button className="btn" onClick={close}>
      取消
    </button>
  )
  const general = standard.includes(scope)
  const markdown = instructions.includes(scope)
  const cancelBack = () => show({ type: 'profiles' })
  const fileName =
    scope === 'managedMcp'
      ? 'managed-mcp.json'
      : mcpScopes.includes(scope)
        ? '.mcp.json'
        : scope === 'global'
          ? 'claude-preferences.json'
          : disk.path.split(/[\\/]/).at(-1)
  switch (modal.type) {
    case 'location':
      return (
        <Modal title="配置目录" subtitle={scopeTitles[scope]} close={close}>
          <h3>用户配置目录</h3>
          <div className="listRow">
            <code className="record">{environment.configDir.path || '—'}</code>
            {environment.configDir.path && (
              <Copy text={environment.configDir.path} notify={notify} />
            )}
          </div>
          <p className="hint">
            {CONFIG_SOURCE_LABELS[environment.configSource] || '配置目录'} ·{' '}
            {environment.configDir.exists ? '已检测到' : '尚未创建'}
          </p>
          <h3>当前配置文件{disk.exists ? '' : '（尚未创建）'}</h3>
          <div className="listRow">
            <code className="record">{disk.path}</code>
            <Copy text={disk.path} notify={notify} />
          </div>
          <h3>当前项目目录</h3>
          <div className="listRow">
            <code className="record">{state.project}</code>
            <Copy text={state.project} notify={notify} />
            <button className="btn small" onClick={() => chooseProject?.()}>
              切换项目目录…
            </button>
          </div>
          {environment.projectConflict && (
            <p className="hint bad">项目目录与用户配置目录重合，请切换项目目录后再编辑项目级配置。</p>
          )}
          <p className="hint">
            点击「切换项目目录…」选择新的项目根目录（快捷键 Ctrl/⌘+Shift+O），切换后页面会重新读取配置。
          </p>
          <h3>托管策略目录</h3>
          <div className="listRow">
            <code className="record">{environment.policyDir.path || '—'}</code>
            {environment.policyDir.path && (
              <Copy text={environment.policyDir.path} notify={notify} />
            )}
          </div>
          <p className="hint">{environment.policyDir.exists ? '已检测到' : '尚未创建'}</p>
          <h3>数据目录</h3>
          <div className="listRow">
            <code className="record">{environment.dataDir.path || '—'}</code>
            {environment.dataDir.path && (
              <Copy text={environment.dataDir.path} notify={notify} />
            )}
          </div>
          <p className="hint">
            {environment.dataDir.exists ? '已检测到' : '尚未创建'} · 保存方案、备份与用量数据
          </p>
        </Modal>
      )
    case 'save': {
      const nextName = text.trim()
      const id = modal.id || undefined
      const editing = !!record
      return (
        <Modal
          title={editing ? (id ? '重命名方案' : '复制方案') : '保存方案'}
          subtitle={scopeTitles[record?.scope || scope] + ' · 仅保存在本机'}
          close={close}
          actions={
            <>
              {cancel}
              <button
                className="btn primary"
                disabled={!nextName}
                onClick={() =>
                  save(
                    { id, name: nextName, scope: record?.scope || scope, value: record?.value || data },
                    editing,
                  )
                }
              >
                {id && !editing ? '更新方案' : '保存'}
              </button>
            </>
          }
        >
          <label className="formLabel">
            方案名称
            <input
              autoFocus
              maxLength="80"
              className="input"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="例如 日常开发"
            />
          </label>
          {!editing && profile && (
            <button
              className="textBtn"
              onClick={() =>
                show({ type: 'save', id: id ? undefined : profile.id, name: id ? '' : profile.name })
              }
            >
              {id ? '另存为新方案' : '更新当前方案「' + profile.name + '」'}
            </button>
          )}
          <p className="hint">
            配置方案以明文保存在用户目录的 .ccct/profiles 中，可能包含凭据。保存不会改动 Claude Code。
          </p>
        </Modal>
      )
    }
    case 'profiles':
      return (
        <Modal
          title="方案管理"
          subtitle="载入方案会替换对应范围的草稿，点击应用后才会写入配置文件。"
          close={close}
          actions={
            <>
              <button className="btn" onClick={() => load({ scope, value: blank(scope), name: '空白配置' })}>
                <FilePlus2 size={15} />
                新建空白配置
              </button>
              <div className="spacer" />
              <button className="btn primary" disabled={!!error} onClick={() => show({ type: 'save' })}>
                <Plus size={15} />
                保存当前方案
              </button>
            </>
          }
        >
          <h3>我的方案</h3>
          {state.warnings?.map((notice, i) => (
            <p key={i} className="hint">
              {notice}
            </p>
          ))}
          {!profiles.length && <p className="empty">还没有保存方案</p>}
          {profiles.map((p) => (
            <div className="listRow" key={p.id}>
              <div className="record">
                <b>{p.name}</b>
                <p>
                  {scopeTitles[p.scope]} · {time(p.updatedAt)}
                </p>
              </div>
              <IconBtn
                icon={Pencil}
                label="重命名方案"
                onClick={() => show({ type: 'save', record: p, id: p.id, name: p.name })}
              />
              <IconBtn
                icon={CopyIcon}
                label="复制方案"
                onClick={() => show({ type: 'save', record: p, name: p.name + ' 副本' })}
              />
              <IconBtn icon={Trash2} label="删除方案" onClick={() => show({ type: 'delete', record: p })} />
              <button className="btn small" onClick={() => load(p)}>
                载入
              </button>
            </div>
          ))}
          {general && (
            <>
              <h3>内置方案</h3>
              {[
                ['入门方案', starter, 'Sonnet · 高推理强度 · 中文回复'],
                [
                  '精简输出',
                  { model: 'haiku', language: 'chinese', outputStyle: 'Concise', autoCompactEnabled: true },
                  'Haiku · 简洁风格 · 自动压缩',
                ],
                [
                  '代码审查',
                  {
                    model: 'opus',
                    effortLevel: 'xhigh',
                    permissions: { defaultMode: 'plan' },
                    language: 'chinese',
                  },
                  'Opus · 极高推理强度 · 计划模式',
                ],
              ].map(([n, v, t]) => (
                <div className="listRow" key={n}>
                  <div className="record">
                    <b>{n}</b>
                    <p>{t}</p>
                  </div>
                  <button className="btn small" onClick={() => load({ scope, value: v, name: n })}>
                    载入
                  </button>
                </div>
              ))}
            </>
          )}
        </Modal>
      )
    case 'delete':
      return (
        <Modal
          title="删除方案"
          close={close}
          actions={
            <>
              <button className="btn" onClick={cancelBack}>
                返回
              </button>
              <button
                className="btn danger"
                onClick={() =>
                  submit('delete-profile', { id: record.id }, () => {
                    cancelBack()
                    notify('已删除方案')
                  })
                }
              >
                确认删除
              </button>
            </>
          }
        >
          确认删除「{record.name}」？已应用的配置文件不受影响。
        </Modal>
      )
    case 'history':
      return (
        <Modal title="备份记录" subtitle="每次应用或恢复前，自动保存目标文件的上一版本。" close={close}>
          {!backups.length && <p className="empty">暂无备份记录</p>}
          {backups.map((b) => {
            const extension = b.scope.startsWith('ext:')
            return (
              <div key={b.id} className="listRow">
                <History size={17} />
                <div className="record">
                  <b>
                    {extension ? '扩展文件 · ' + (b.path || '') : scopeTitles[b.scope]} ·{' '}
                    {time(b.createdAt)}
                  </b>
                  <p>{b.existed ? (extension ? '写入前的内容' : '写入前的配置') : '创建文件前的状态'}</p>
                </div>
                <button className="btn small" onClick={() => show({ type: 'restore', record: b })}>
                  恢复
                </button>
              </div>
            )
          })}
        </Modal>
      )
    case 'restore': {
      const extension = record.scope?.startsWith('ext:')
      return (
        <Modal
          title="恢复备份"
          subtitle={extension ? record.path : scopes[record.scope].path}
          close={close}
          actions={
            <>
              {cancel}
              <button className="btn danger" onClick={() => apply(record)}>
                确认恢复
              </button>
            </>
          }
        >
          <p>
            {extension ? (
              <>
                将扩展文件 <code>{record.path}</code> 恢复至 {time(record.createdAt)} 写入前的状态。
              </>
            ) : (
              <>
                将{scopeTitles[record.scope]}恢复至 {time(record.createdAt)} 写入前的状态。对应草稿也会被替换。
              </>
            )}
          </p>
          {!record.existed && <p className="bad">备份时文件尚未创建，恢复将移除新增的配置或文件。</p>}
        </Modal>
      )
    }
    case 'reset':
      return (
        <Modal
          title="重新读取磁盘"
          subtitle={disk.path}
          close={close}
          actions={
            <>
              {cancel}
              <button className="btn primary" onClick={reset}>
                重新读取
              </button>
            </>
          }
        >
          放弃当前范围的草稿并读取最新文件？其他范围的草稿会保留。
        </Modal>
      )
    case 'replace':
      return (
        <Modal
          title="替换草稿"
          close={close}
          actions={
            <>
              {cancel}
              <button className="btn primary" onClick={() => load(record, true)}>
                确认载入
              </button>
            </>
          }
        >
          「{record.name}」会覆盖{scopeTitles[record.scope]}尚未保存的编辑。
        </Modal>
      )
    case 'export':
      return markdown ? (
        <Modal
          title="导出指令"
          subtitle={fileName}
          close={close}
          actions={
            <>
              {cancel}
              <button
                className="btn primary"
                onClick={async () => {
                  try {
                    const saved = await download(fileName, data.content)
                    if (saved) {
                      close()
                      notify('已导出 ' + fileName)
                    }
                  } catch (err) {
                    notify(err?.message || String(err))
                  }
                }}
              >
                下载 Markdown
              </button>
            </>
          }
        >
          <pre className="mdPreview">{data.content}</pre>
        </Modal>
      ) : (
        <Modal
          title="导出配置"
          subtitle={fileName}
          close={close}
          actions={
            <>
              {cancel}
              <button
                className="btn primary"
                onClick={async () => {
                  try {
                    const saved = await download(fileName, hidden ? redact(data) : data)
                    if (saved) {
                      close()
                      notify('已导出 ' + fileName)
                    }
                  } catch (err) {
                    notify(err?.message || String(err))
                  }
                }}
              >
                下载 JSON
              </button>
            </>
          }
        >
          {pretty(redact(data)) !== pretty(data) ? (
            <label className="check">
              <input type="checkbox" checked={hidden} onChange={(e) => mask(e.target.checked)} />
              隐藏敏感值，导出的占位符需手动替换
            </label>
          ) : (
            <p className="hint">导出当前草稿。分享前请检查是否包含访问密钥、命令和私人路径。</p>
          )}
          <Code raw={pretty(hidden ? redact(data) : data)} />
        </Modal>
      )
    case 'import': {
      const incoming = markdown ? { data: { content: imported } } : parse(imported)
      const value = mergeMode ? merge(data, incoming.data) : incoming.data
      const badFile =
        standard.includes(scope) &&
        ('mcpServers' in value || 'bindings' in value || 'projects' in value || 'oauthAccount' in value)
      const problem =
        imported && (incoming.error || (badFile ? '文件范围不匹配。请先切换至 MCP、全局偏好或快捷键。' : ''))
      const notes = problem || !imported ? [] : check(value, scope)
      async function read(file) {
        if (!file) return
        try {
          if (file.size > 2 * 1024 * 1024) throw Error('文件超出 2 MiB 限制')
          let raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: markdown }).decode(
            await file.arrayBuffer(),
          )
          const parsed = markdown ? { error: true } : parse(raw)
          if (
            scope === 'global' &&
            !parsed.error &&
            ('projects' in parsed.data || 'oauthAccount' in parsed.data || 'mcpServers' in parsed.data)
          ) {
            raw = pretty(
              Object.fromEntries(Object.entries(parsed.data).filter(([k]) => globalKeys.includes(k))),
            )
          }
          setName(file.name)
          setImported(raw)
          fail('')
        } catch (e) {
          fail(e.message)
        }
      }
      return (
        <Modal
          title="导入配置"
          subtitle={'导入至' + scopeTitles[scope] + '的草稿'}
          close={close}
          actions={
            <>
              {cancel}
              <button
                className="btn primary"
                disabled={!!problem || !imported || !!invalid}
                onClick={() => load({ scope, value, name: name || '导入的配置' }, mergeMode)}
              >
                导入草稿
              </button>
            </>
          }
        >
          <label
            className="drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              read(e.dataTransfer.files[0])
            }}
          >
            <UploadCloud size={22} />
            {name || (markdown ? '点击选择或拖入 Markdown 文件' : '点击选择或拖入 JSON 文件')}
            <input
              type="file"
              hidden
              accept={markdown ? '.md,.txt,text/markdown' : '.json,application/json'}
              onChange={(e) => read(e.target.files[0])}
            />
          </label>
          <textarea
            className="input importArea"
            aria-label={markdown ? '导入 Markdown' : '导入 JSON'}
            spellCheck="false"
            value={imported}
            placeholder={markdown ? '也可以在这里粘贴 Markdown' : '也可以在这里粘贴 JSON'}
            onChange={(e) => {
              setImported(e.target.value)
              fail('')
            }}
          />
          {!markdown && (
            <label className="check">
              <input
                type="checkbox"
                disabled={!!error}
                checked={mergeMode}
                onChange={(e) => setMerge(e.target.checked)}
              />
              合并到当前草稿，同名值和数组以导入内容为准
            </label>
          )}
          {scope === 'global' && (
            <p className="hint">选择完整的 .claude.json 文件时，仅提取已公开的全局偏好。</p>
          )}
          {(problem || invalid) && <p className="bad">{invalid || problem}</p>}
          <Issues issues={notes.slice(0, 4)} />
        </Modal>
      )
    }
    case 'apply':
      return (
        <Modal
          wide
          title="确认应用配置"
          subtitle={disk.path}
          close={close}
          actions={
            <>
              {cancel}
              <button className="btn primary" onClick={() => apply()}>
                确认应用
              </button>
            </>
          }
        >
          <p>以下变更将写入{scopeTitles[scope]}。请检查导入的内容、命令和凭据。应用前会自动备份。</p>
          {scope === 'local' && (
            <p className="hint">请确认 .claude/settings.local.json 已加入项目的 Git 忽略列表。</p>
          )}
          {disk.raw != null && <p className="bad">原文件无法解析，修复将替换原文。</p>}
          <Issues issues={issues} />
          {!markdown && (
            <div className="tools">
              <div className="spacer" />
              <Mask on={hidden} toggle={() => mask(!hidden)} />
            </div>
          )}
          <Diff changes={changes} masked={hidden} />
        </Modal>
      )
  }
  return null
}
