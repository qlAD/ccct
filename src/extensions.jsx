import React, { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, FileText, Plus, RotateCcw, Save, Sparkles } from 'lucide-react'
import { Issues } from './ui.jsx'
import { request } from './core.mjs'
import {
  extensionKinds,
  extensionOrder,
  fixedInfo,
  nameIssue,
  pathFor,
  templateFor,
  validateExtension,
  validationKind,
} from '../server/extensions.mjs'

const baseLabels = { user: '用户级', project: '项目级' }
const baseHints = { user: '~/.claude', project: '.claude' }

function nameFromPath(kind, path) {
  if (kind === 'skills') return path.split('/').at(-2) || ''
  if (kind === 'projectExtra') return ''
  const file = path.split('/').at(-1) || ''
  const suffix = extensionKinds[kind].suffix || ''
  return file.endsWith(suffix) ? file.slice(0, -suffix.length) : file
}

export function Extensions({ notify, mergeState, tick }) {
  const [kind, setKind] = useState('skills')
  const [base, setBase] = useState('user')
  const meta = extensionKinds[kind]
  const activeBase = meta.bases.includes(base) ? base : meta.bases[0]
  const [files, setFiles] = useState({ kind: '', base: '', root: '', paths: [], loading: true, error: '' })
  const [path, setPath] = useState('')
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState(false)
  const [name, setName] = useState('')
  const [editor, setEditor] = useState(null)
  const [listTick, setListTick] = useState(0)
  const [fileTick, setFileTick] = useState(0)
  const modified = !!editor && editor.content !== editor.saved
  const kindForPath = validationKind(kind, path)
  const issues = useMemo(
    () => (editor && !editor.loading && !editor.error ? validateExtension(kindForPath, editor.content) : []),
    [editor, kindForPath],
  )
  const errorCount = issues.filter((issue) => issue.level === 'error').length
  const targetTemplate = editor ? templateFor(kind, nameFromPath(kind, path), path) : ''
  const nameError = name ? nameIssue(activeBase, kind, name, files.paths) : ''

  useEffect(() => {
    if (!modified) return
    const warn = (e) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [modified])

  useEffect(() => {
    let live = true
    setFiles((prev) => ({ ...prev, loading: true, error: '' }))
    request('extensions-list', { base: activeBase, kind })
      .then((res) => {
        if (!live) return
        setFiles({
          kind,
          base: activeBase,
          root: res.root,
          paths: res.paths,
          loading: false,
          error: '',
        })
        setPath((prev) => (res.paths.includes(prev) ? prev : res.paths[0] || ''))
        setCreating(!res.paths.length)
        setCreated(false)
      })
      .catch((err) => {
        if (live)
          setFiles({
            kind,
            base: activeBase,
            root: '',
            paths: [],
            loading: false,
            error: err.message,
          })
      })
    return () => {
      live = false
    }
  }, [kind, activeBase, listTick, tick])

  useEffect(() => {
    if (!path) {
      setEditor(null)
      return
    }
    let live = true
    setEditor({ content: '', saved: '', revision: '', exists: false, loading: true, error: '', busy: false })
    request('extensions-read', { base: activeBase, path })
      .then((res) => {
        if (!live) return
        const content = res.exists
          ? res.content
          : created
            ? templateFor(kind, nameFromPath(kind, path), path)
            : res.content
        setEditor({
          content,
          saved: res.content,
          revision: res.revision,
          exists: res.exists,
          loading: false,
          error: '',
          busy: false,
        })
      })
      .catch((err) => {
        if (live)
          setEditor({
            content: '',
            saved: '',
            revision: '',
            exists: false,
            loading: false,
            error: err.message,
            busy: false,
          })
      })
    return () => {
      live = false
    }
    // `created` is read when a new draft is first loaded for a path.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBase, kind, path, fileTick, tick])

  function leave() {
    return !modified || window.confirm('当前文件有未保存的修改，确定放弃这些修改？')
  }
  function resetFile() {
    setCreating(false)
    setCreated(false)
    setName('')
    setPath('')
    setEditor(null)
    setFiles((prev) => ({ ...prev, loading: true }))
  }
  function chooseKind(next) {
    if (next === kind || !leave()) return
    const nextBase = extensionKinds[next].bases.includes(activeBase)
      ? activeBase
      : extensionKinds[next].bases[0]
    setKind(next)
    setBase(nextBase)
    resetFile()
  }
  function chooseBase(next) {
    if (next === activeBase || !leave()) return
    setBase(next)
    resetFile()
  }
  function selectFile(next) {
    if (next === path) return
    if (!leave()) return
    setPath(next)
    setCreated(false)
    setCreating(false)
    setName('')
  }
  function beginCreate() {
    if (!leave()) return
    setEditor(null)
    setCreating(true)
    setName('')
  }
  function cancelCreate() {
    setCreating(false)
    setName('')
    if (!path && files.paths.length) setPath(files.paths[0])
    setFileTick((n) => n + 1)
  }
  function startCreate(e) {
    e.preventDefault()
    if (!name || nameError) return
    const target = pathFor(activeBase, kind, name)
    setPath(target)
    setCreated(true)
    setCreating(false)
    setName('')
  }
  function applyTemplate() {
    if (!editor || editor.content === targetTemplate) return
    if (
      editor.content.trim() &&
      !window.confirm('用模板替换当前草稿？保存前不会修改原文件。')
    )
      return
    setEditor((prev) => ({ ...prev, content: targetTemplate, error: '' }))
  }
  function reload() {
    if (!leave()) return
    if (created) setCreated(false)
    setFileTick((n) => n + 1)
  }
  async function save() {
    if (!editor || editor.busy || errorCount || !modified) return
    const existed = editor.exists
    setEditor((prev) => ({ ...prev, busy: true, error: '' }))
    try {
      const res = await request('extensions-write', {
        base: activeBase,
        path,
        revision: editor.revision,
        content: editor.content,
      })
      mergeState(res)
      const fresh = await request('extensions-read', { base: activeBase, path })
      setEditor({
        content: fresh.content,
        saved: fresh.content,
        revision: fresh.revision,
        exists: fresh.exists,
        loading: false,
        error: '',
        busy: false,
      })
      setCreated(false)
      setFiles((prev) => ({
        ...prev,
        paths: prev.paths.includes(path) ? prev.paths : [...prev.paths, path].sort(),
      }))
      notify(existed ? '文件已保存，原内容已备份' : '文件已保存')
    } catch (err) {
      setEditor((prev) => ({ ...prev, busy: false, error: err.message }))
    }
  }

  return (
    <div className="extPage">
      <div className="pageTitle">
        <div className="headline">
          <h1>扩展文件</h1>
          <div className="byline">管理技能、命令、子代理、规则、工作流、输出风格、主题与项目补充文件</div>
        </div>
      </div>
      <nav className="extTabs" aria-label="扩展文件类型">
        {extensionOrder.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === kind}
            onClick={() => chooseKind(key)}
          >
            {extensionKinds[key].title}
          </button>
        ))}
      </nav>
      <div className="extToolbar">
        {meta.bases.length > 1 && (
          <div className="extBase" role="group" aria-label="文件范围">
            {meta.bases.map((b) => (
              <button
                key={b}
                type="button"
                aria-pressed={activeBase === b}
                onClick={() => chooseBase(b)}
              >
                {baseLabels[b]} · {baseHints[b]}
              </button>
            ))}
          </div>
        )}
        <div className="spacer" />
        <a
          className="textBtn"
          href={'https://code.claude.com/docs/en/' + meta.docs}
          target="_blank"
          rel="noreferrer"
        >
          官方文档 <ArrowUpRight size={14} />
        </a>
      </div>
      <p className="hint">{meta.hint}</p>
      <section className="card extCard">
        {files.loading ? (
          <div className="extState">正在读取扩展文件…</div>
        ) : files.error ? (
          <div className="extState bad">
            {files.error}
            <button className="btn small" type="button" onClick={() => setListTick((n) => n + 1)}>
              重试
            </button>
          </div>
        ) : creating ? (
          <form className="extCreate" onSubmit={startCreate}>
            <h2>新建{meta.title}</h2>
            <label>
              名称
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={meta.example}
              />
            </label>
            {name ? (
              nameError ? (
                <p className="bad">{nameError}</p>
              ) : (
                <p className="hint">
                  将创建 <code>{pathFor(activeBase, kind, name)}</code>
                </p>
              )
            ) : (
              <p className="hint">
                例如 <code>{pathFor(activeBase, kind, meta.example)}</code>
              </p>
            )}
            <div className="extActions">
              <button className="btn primary" type="submit" disabled={!name || !!nameError}>
                <Plus size={15} />
                创建草稿
              </button>
              {!name && (
                <button className="btn" type="button" onClick={() => setName(meta.example)}>
                  <Sparkles size={15} />
                  填入示例名称
                </button>
              )}
              {files.paths.length > 0 && (
                <button className="btn" type="button" onClick={cancelCreate}>
                  取消
                </button>
              )}
            </div>
          </form>
        ) : (
          <>
            <div className="extBar">
              <FileText size={16} />
              {files.paths.length > 0 ? (
                <select
                  className="extSelect"
                  aria-label="选择扩展文件"
                  value={path}
                  disabled={!!editor?.busy}
                  onChange={(e) => selectFile(e.target.value)}
                >
                  {[...new Set([...files.paths, path])].filter(Boolean).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              ) : (
                <code className="extSelect">{path}</code>
              )}
              {kind !== 'projectExtra' && (
                <button
                  className="btn small"
                  type="button"
                  disabled={!!editor?.busy}
                  onClick={beginCreate}
                >
                  <Plus size={15} />
                  新建
                </button>
              )}
              {editor && !editor.loading && (
                <span className="extStatus">
                  {modified ? '未保存' : editor.exists ? '已保存' : '待创建'}
                </span>
              )}
            </div>
            {editor?.loading && <div className="extState">正在读取文件…</div>}
            {editor && !editor.loading && (
              <>
                {kind === 'projectExtra' && fixedInfo(path) && (
                  <p className="hint extFileHint">
                    {fixedInfo(path).hint}{' '}
                    <a
                      href={'https://code.claude.com/docs/en/' + fixedInfo(path).docs}
                      target="_blank"
                      rel="noreferrer"
                    >
                      说明 <ArrowUpRight size={13} />
                    </a>
                  </p>
                )}
                <div className="extEditorHead">
                  <span className="hint extPath">
                    {files.root ? files.root.replace(/\/$/, '') + '/' + path : path}
                  </span>
                  <div className="spacer" />
                  <button
                    className="btn small"
                    type="button"
                    disabled={editor.busy}
                    onClick={applyTemplate}
                  >
                    <Sparkles size={15} />
                    使用模板
                  </button>
                  <button
                    className="btn small"
                    type="button"
                    disabled={editor.busy}
                    onClick={reload}
                  >
                    <RotateCcw size={15} />
                    重新读取
                  </button>
                  <button
                    className="btn primary small"
                    type="button"
                    disabled={editor.busy || !modified || errorCount > 0}
                    onClick={save}
                  >
                    <Save size={15} />
                    {editor.busy ? '正在保存…' : '保存文件'}
                  </button>
                </div>
                <textarea
                  className="mdInput extTextarea"
                  spellCheck={false}
                  aria-label={path}
                  readOnly={editor.busy}
                  value={editor.content}
                  onChange={(e) =>
                    setEditor((prev) => ({ ...prev, content: e.target.value, error: '' }))
                  }
                  placeholder={'在此编写' + meta.title + '，或点击「使用模板」开始。'}
                />
                <div className="previewFoot">
                  <span className="muted">
                    {editor.content ? editor.content.split('\n').length : 0} 行 · 原样保存，不修改文件头与换行
                  </span>
                  {!modified && editor.exists && <span className="muted">文件已是最新</span>}
                </div>
                {issues.length > 0 && (
                  <div className="extIssues">
                    <Issues issues={issues} />
                  </div>
                )}
                {editor.error && <p className="bad extError">{editor.error}</p>}
              </>
            )}
          </>
        )}
      </section>
    </div>
  )
}
