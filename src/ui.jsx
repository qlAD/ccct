import React, { useEffect, useRef, useState } from 'react'
import {
  Check,
  CheckCircle2,
  AlertTriangle,
  ChevronRight,
  ChevronLeft,
  CodeXml,
  Copy as CopyIcon,
  Eye,
  EyeOff,
  Lightbulb,
  Maximize2,
  X,
  Files,
  FileDiff,
  Layers3,
  TriangleAlert,
  ExternalLink,
} from 'lucide-react'
import { pretty, redact, standard, mergedSettings, instructions } from './core.mjs'

export function IconBtn({ icon: Icon, label, ...rest }) {
  return (
    <button type="button" className="iconBtn" title={label} aria-label={label} {...rest}>
      <Icon size={16} />
    </button>
  )
}
export function Modal({ title, subtitle, close, children, actions, wide = false }) {
  const ref = useRef()
  useEffect(() => {
    const node = ref.current
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialogInner">
        <div className="dialogHead">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <IconBtn icon={X} label="关闭" onClick={close} />
        </div>
        <div className="dialogBody">{children}</div>
        {actions && <div className="dialogFoot">{actions}</div>}
      </div>
    </dialog>
  )
}
export function Copy({ text, label = '复制', notify }) {
  const [done, set] = useState(false)
  return (
    <IconBtn
      label={done ? '已复制' : label}
      icon={done ? Check : CopyIcon}
      onClick={async () => {
        let ok = false
        try {
          await navigator.clipboard.writeText(text)
          ok = true
        } catch {
          try {
            const ta = document.createElement('textarea')
            ta.value = text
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
        if (ok) {
          set(true)
          setTimeout(() => set(false), 1600)
        } else {
          notify?.('剪贴板不可用，请选中内容手动复制')
        }
      }}
    />
  )
}
function Line({ line }) {
  const tokens = line.split(/("(?:\\.|[^"\\])*"(?=:)|"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?|true|false|null)/g)
  return tokens.map((chunk, i) =>
    i % 2 ? (
      <span
        key={i}
        className={
          chunk[0] === '"'
            ? tokens[i + 1]?.startsWith(':')
              ? 'key'
              : 'str'
            : /^[-\d]/.test(chunk)
              ? 'num'
              : 'bool'
        }
      >
        {chunk}
      </span>
    ) : (
      chunk
    ),
  )
}
export function Code({ raw, compact = false }) {
  const lines = raw.split('\n')
  const shown = compact && lines.length > 250 ? lines.slice(0, 250) : lines
  return (
    <pre className="code">
      {shown.map((line, i) => (
        <div key={i} data-line={i + 1}>
          {line.length < 3000 ? <Line line={line} /> : line}
        </div>
      ))}
      {shown.length !== lines.length && <div>… 展开查看全部内容</div>}
    </pre>
  )
}
export function Mask({ on, toggle }) {
  return <IconBtn label={on ? '显示敏感值' : '隐藏敏感值'} icon={on ? Eye : EyeOff} onClick={toggle} />
}
export function Issues({ issues, jump }) {
  return (
    <div className="issues">
      {issues.map(({ level, path, message }, i) => (
        <button key={i} className={level} onClick={() => jump?.(path)}>
          <TriangleAlert size={15} />
          <span>
            <b>{path || 'JSON'}</b>
            {message}
          </span>
        </button>
      ))}
    </div>
  )
}
export function Diff({ changes, masked }) {
  return (
    <div className="diff">
      {!changes.length && <p className="empty">与磁盘上的配置一致</p>}
      {changes.map(({ path, from, to }, i) => {
        const line = (v) =>
          path === 'content' && typeof v === 'string'
            ? v
            : masked
              ? pretty(redact(v, /(^|\.)(env|headers|oauth|credentials)(\.|$)/.test(path) ? 'secret' : path))
              : pretty(v)
        return (
          <div key={i}>
            <b>{path}</b>
            {from !== undefined && <pre className="minus">− {line(from)}</pre>}
            {to !== undefined && <pre className="plus">+ {line(to)}</pre>}
          </div>
        )
      })}
    </div>
  )
}
export function Preview({ data, error, issues, changes, scope, scopes, notify, jump, expand, setExpand }) {
  const [masked, setMasked] = useState(true)
  const markdown = instructions.includes(scope)
  const redacted = redact(data)
  const secrets = pretty(data) !== pretty(redacted)
  const raw = error ? '{}' : markdown ? data.content : pretty(masked ? redacted : data)
  const n = issues.filter((i) => i.level === 'error').length
  const overlay = expand === 'merged' ? mergedSettings(scopes, scope, data) : {}
  const full = expand === 'merged' ? pretty(masked ? redact(overlay) : overlay) : raw
  const tools = (
    <>
      {secrets && !markdown && <Mask on={masked} toggle={() => setMasked(!masked)} />}
      <Copy
        label={markdown ? '复制指令' : secrets && masked ? '复制脱敏 JSON' : '复制 JSON'}
        text={raw}
        notify={notify}
      />
    </>
  )
  const status = (
    <button
      className={'health ' + (n ? 'bad' : issues.length ? 'warn' : '')}
      onClick={() => setExpand('issues')}
    >
      {issues.length ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}{' '}
      {n ? n + ' 个错误' : issues.length ? issues.length + ' 条提醒' : '校验通过'}
    </button>
  )
  return (
    <>
      <section className="card preview">
        <div className="cardTitle">
          <CodeXml size={19} />
          <h2>实时预览</h2>
          <div className="spacer" />
          {tools}
          <IconBtn icon={Maximize2} label="展开预览" onClick={() => setExpand('file')} />
        </div>
        {error ? (
          <div className="empty bad">请修正 JSON 后查看预览</div>
        ) : markdown ? (
          <pre className="mdPreview">{raw || '暂无指令'}</pre>
        ) : (
          <Code raw={raw} compact />
        )}
        <div className="previewFoot">
          {status}
          <button className="textBtn" onClick={() => setExpand('diff')}>
            查看变更{changes.length ? ' (' + changes.length + ')' : ''}
            <ChevronRight size={14} />
          </button>
        </div>
      </section>
      {issues.length > 0 && <Issues issues={issues.slice(0, 3)} jump={jump} />}
      {expand && (
        <Modal wide title="配置预览" subtitle={scopes[scope].path} close={() => setExpand(null)}>
          <div className="tabs">
            {[
              ['file', '当前文件', Files],
              ['diff', '变更对比', FileDiff],
              ...(standard.includes(scope) ? [['merged', '合并预览', Layers3]] : []),
              ['issues', '校验结果', CheckCircle2],
            ].map(([id, label, I]) => (
              <button className={expand === id ? 'on' : ''} key={id} onClick={() => setExpand(id)}>
                <I size={15} />
                {label}
              </button>
            ))}
          </div>
          {expand === 'issues' ? (
            issues.length ? (
              <Issues issues={issues} jump={jump} />
            ) : (
              <p className="empty">校验通过，未发现问题。</p>
            )
          ) : error ? (
            <p className="bad">{error}</p>
          ) : (
            <>
              <div className="tools">
                {markdown ? (
                  <span className="muted">Markdown 原文</span>
                ) : (
                  <>
                    <span className="muted">{masked ? '敏感值默认隐藏' : '正在显示真实值'}</span>
                    <Mask on={masked} toggle={() => setMasked(!masked)} />
                  </>
                )}
                {expand !== 'diff' && <Copy text={full} notify={notify} />}
              </div>
              {expand === 'merged' && (
                <p className="hint">
                  按用户 → 项目 → 项目本地 →
                  托管文件合并，仅当前文件包含草稿。此处为文件模拟，未解析登录策略、信任状态、环境和会话参数等运行时条件，实际结果请在
                  Claude Code 中用 /status 核对。
                </p>
              )}
              {expand === 'diff' ? (
                <Diff changes={changes} masked={masked} />
              ) : markdown ? (
                <pre className="mdPreview">{full}</pre>
              ) : (
                <Code raw={full} />
              )}
            </>
          )}
        </Modal>
      )}
    </>
  )
}
const tips = [
  [
    '项目级配置会覆盖用户级配置。只想在当前项目中使用个人偏好时，可选择「项目本地配置」。',
    'settings#settings-precedence',
  ],
  [
    '使用 /status 查看 Claude Code 已加载的配置来源。切换默认模型后，请打开新会话或运行 /model。',
    'settings#confirm-what-loaded',
  ],
  ['不同作用域中的权限规则会合并。拒绝规则优先于询问规则和允许规则。', 'permissions'],
  ['分享配置前请检查密钥和访问令牌。项目配置会随代码一起提交，个人凭据应留在本机。', 'env-vars'],
  ['导入钩子或 MCP 服务后，请先检查命令和目标地址。Claude Code 可能在后续会话中执行它们。', 'hooks'],
]
export function Tips() {
  const [i, set] = useState(0)
  return (
    <section className="card tips">
      <div className="tipContent">
        <div className="tipHead">
          <Lightbulb size={17} />
          <b>配置小贴士</b>
          <div className="spacer" />
          <IconBtn
            icon={ChevronLeft}
            label="上一条"
            onClick={() => set((i + tips.length - 1) % tips.length)}
          />
          <IconBtn icon={ChevronRight} label="下一条" onClick={() => set((i + 1) % tips.length)} />
        </div>
        <p>
          {tips[i][0]}{' '}
          <a
            title="查看说明"
            aria-label="查看说明"
            href={'https://code.claude.com/docs/en/' + tips[i][1]}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink size={13} />
          </a>
        </p>
      </div>
      <img src="/dunes.svg" alt="" />
    </section>
  )
}
