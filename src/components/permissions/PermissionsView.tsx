import { useMemo, useState } from 'react';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { useUI } from '../../contexts/UIContext';
import { cloneJson, focusSetting, isPlainObject, SCOPE_LABELS } from '../../lib/utils';
import { Icon } from '../ui/Icon';
import { IssueList } from '../ui/IssueList';

const MODES = [
  { id: '', name: '跟随默认', code: 'unset', desc: '不设置 defaultMode，等同 default（手动确认）。' },
  { id: 'default', name: '手动', code: 'default', desc: '大多数文件编辑、Shell 命令与网络请求前都会询问。' },
  { id: 'acceptEdits', name: '自动接受编辑', code: 'acceptEdits', desc: '自动接受工作目录内的文件编辑与常见文件命令（mkdir、mv、cp 等）。' },
  { id: 'plan', name: '计划模式', code: 'plan', desc: '只读探索与分析，修改前先给出计划并由你批准。' },
  { id: 'auto', name: '自动模式', code: 'auto', desc: '不逐项询问；后台分类器检查动作是否与你的请求一致。' },
  { id: 'dontAsk', name: '不主动询问', code: 'dontAsk', desc: '自动拒绝所有本应询问的调用，仅执行预批准的操作。' },
  { id: 'bypassPermissions', name: '绕过权限', code: 'bypassPermissions', desc: '跳过权限提示；仅应在容器或虚拟机等隔离环境使用。', danger: true },
];

const TOOL_HINTS: Record<string, { placeholder: string; hints: string[]; help: string }> = {
  Bash: {
    placeholder: 'npm run * 或 git push *',
    hints: ['npm run *', 'git status', 'git diff *', 'git commit *', 'git push *'],
    help: '* 匹配任意文本；末尾的 " *" 也匹配裸命令（Bash(ls *) 匹配 ls）。复合命令的每个子命令都必须被允许。',
  },
  PowerShell: { placeholder: 'Get-ChildItem *', hints: ['Get-ChildItem *', 'git status'], help: '与 Bash 相同的命令模式匹配规则。' },
  Read: { placeholder: './.env 或 ~/.ssh/**', hints: ['./.env', './.env.*', './secrets/**', '~/.ssh/**', '~/.aws/**'], help: '路径模式匹配，支持 gitignore 风格通配与 ~ 展开。' },
  Edit: { placeholder: '/src/** 或 ./config.json', hints: ['/src/**', './src/**', '*.ts'], help: 'Edit 的 allow 规则同时授予同路径的读取权限。' },
  Write: { placeholder: '/src/** 或 ./notes/**', hints: ['/src/**', './*-lock.json'], help: '路径模式匹配，匹配写入目标路径。' },
  NotebookEdit: { placeholder: './notebooks/**', hints: ['./notebooks/**'], help: '对 Jupyter Notebook 路径做模式匹配。' },
  Grep: { placeholder: '~/secrets/**', hints: ['~/secrets/**'], help: '路径模式匹配，控制 Grep 可以搜索哪些路径。' },
  Glob: { placeholder: '~/secrets/**', hints: ['~/secrets/**'], help: '路径模式匹配，控制 Glob 可以枚举哪些路径。' },
  WebFetch: { placeholder: 'domain:example.com', hints: ['domain:example.com', 'domain:*.internal.example.com'], help: '域名匹配：WebFetch(domain:example.com)。' },
  Agent: { placeholder: 'Explore', hints: ['Explore', 'Plan', 'general-purpose', 'model:opus'], help: '按子代理类型匹配，例如 Agent(Explore)；也支持参数匹配 Agent(model:opus)。' },
  Skill: { placeholder: 'deploy *', hints: ['deploy *', 'compact'], help: '按技能名称匹配；也支持 Skill(skill:<name>)。' },
  WebSearch: { placeholder: '（WebSearch 不接受说明符）', hints: [], help: 'WebSearch 直接写工具名即可，留空说明符表示允许或拒绝整个工具。' },
};
const DEFAULT_HINT = { placeholder: '说明符（留空表示整个工具）', hints: [], help: '只需写出工具名即可匹配整个工具，例如 ExitPlanMode；或添加说明符限制范围。' };

export function PermissionsView() {
  const ws = useWorkspace();
  const ui = useUI();
  const catalog = ws.catalog;
  const [kind, setKind] = useState<'allow' | 'ask' | 'deny'>('allow');
  const [tool, setTool] = useState('Bash');
  const [pattern, setPattern] = useState('');
  const [builderMsg, setBuilderMsg] = useState('');
  const [dirNew, setDirNew] = useState('');

  const tools = useMemo(() => (catalog?.tools.tools || []).slice().sort((a, b) => a.name.localeCompare(b.name)), [catalog]);
  if (!catalog) return null;
  const draft = ws.draft || {};
  const perms: Record<string, any> = isPlainObject(draft.permissions) ? draft.permissions : {};
  const mode = typeof perms.defaultMode === 'string' ? perms.defaultMode : '';
  const dirs: string[] = Array.isArray(perms.additionalDirectories) ? perms.additionalDirectories : [];

  const setPermField = (field: string, value: unknown) => {
    ws.mutateDraft((d) => {
      const cur: Record<string, any> = isPlainObject(d.permissions) ? cloneJson(d.permissions) : {};
      if (value === undefined) delete cur[field];
      else cur[field] = value;
      if (Object.keys(cur).length === 0) delete d.permissions;
      else d.permissions = cur;
    });
  };

  const hint = tool === '__mcp__'
    ? { placeholder: 'github__get_* 或 *', hints: ['github__get_*', 'memory__.*', '*'], help: 'MCP 工具写成 mcp__<server>__<tool>；allow 规则的通配只能出现在 mcp__<server>__ 之后。' }
    : TOOL_HINTS[tool] || DEFAULT_HINT;

  const computeRule = () => {
    const p = pattern.trim();
    if (tool === '__mcp__') {
      if (!p) return '';
      return p.startsWith('mcp__') ? p : `mcp__${p}`;
    }
    return p ? `${tool}(${p})` : tool;
  };
  const preview = computeRule();

  const modeNotes: string[] = [];
  if ((mode === 'auto' || mode === 'bypassPermissions') && (ws.targetScope === 'project' || ws.targetScope === 'local')) {
    modeNotes.push(`defaultMode "${mode}" 不会从${SCOPE_LABELS[ws.targetScope]}设置生效——Claude Code 只从用户或托管设置读取它。`);
  }
  if (mode === 'bypassPermissions' && perms.disableBypassPermissionsMode === 'disable') {
    modeNotes.push('disableBypassPermissionsMode 为 disable，bypassPermissions 实际会被禁用。');
  }
  if (mode === 'auto' && (draft.disableAutoMode === 'disable' || perms.disableAutoMode === 'disable')) {
    modeNotes.push('disableAutoMode 为 disable，auto 模式将不可用。');
  }

  const permIssues = (ws.validation?.issues || []).filter(
    (i) => i.path.startsWith('permissions') || (i.key && i.key.startsWith('permissions')),
  );
  const eCount = permIssues.filter((i) => i.severity === 'error').length;
  const wCount = permIssues.filter((i) => i.severity === 'warning').length;

  const addRule = () => {
    const p = pattern.trim();
    if (tool === '__mcp__' && !p) {
      setBuilderMsg('自定义 MCP 工具需要在说明符中填写 server__tool（如 github__get_*）或 *。');
      return;
    }
    if (tool === 'WebSearch' && p) {
      setBuilderMsg('WebSearch 不接受说明符，请留空说明符后添加。');
      return;
    }
    const rule = computeRule();
    ws.mutateDraft((d) => {
      const cur: Record<string, any> = isPlainObject(d.permissions) ? cloneJson(d.permissions) : {};
      const arr = Array.isArray(cur[kind]) ? [...cur[kind]] : [];
      arr.push(rule);
      cur[kind] = arr;
      d.permissions = cur;
    });
    setPattern('');
    setBuilderMsg('');
    ui.toast(`已添加 ${kind} 规则：${rule}`, { type: 'success', duration: 2000 });
  };

  const removeRule = (ruleKind: string, idx: number) => {
    ws.mutateDraft((d) => {
      const cur: Record<string, any> = isPlainObject(d.permissions) ? cloneJson(d.permissions) : {};
      const arr = Array.isArray(cur[ruleKind]) ? [...cur[ruleKind]] : [];
      arr.splice(idx, 1);
      if (arr.length) cur[ruleKind] = arr;
      else delete cur[ruleKind];
      if (Object.keys(cur).length === 0) delete d.permissions;
      else d.permissions = cur;
    });
  };

  const addDir = () => {
    const v = dirNew.trim();
    if (!v) return;
    setPermField('additionalDirectories', [...dirs, v]);
    setDirNew('');
  };

  return (
    <div className="view-inner permissions-view">
      <header className="page-head">
        <div>
          <h1 className="page-title">权限</h1>
          <p className="lede">
            用规则预先批准、询问或拒绝 Claude 的工具调用。规则按 <code>deny → ask → allow</code> 顺序求值，命中即决定结果；规则由 Claude Code 强制执行，不依赖模型配合。
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn ghost" onClick={() => focusSetting('permissions')}>
            <Icon name="sliders" size={14} /> 查看原始 JSON
          </button>
        </div>
      </header>

      <div className="perm-top-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>
              <Icon name="shield" size={16} /> 默认权限模式
            </h2>
            <span className="hint">
              <code>permissions.defaultMode</code> · 目标作用域：{SCOPE_LABELS[ws.targetScope]}
            </span>
          </div>
          <div className="mode-grid" role="radiogroup" aria-label="默认权限模式">
            {MODES.map((m) => (
              <button
                type="button"
                key={m.id}
                className={`mode-card ${mode === m.id ? 'active' : ''} ${m.danger ? 'dangerous' : ''}`}
                role="radio"
                aria-checked={mode === m.id}
                data-mode={m.id}
                onClick={() => setPermField('defaultMode', m.id || undefined)}
              >
                <span className="mode-name">
                  {m.name} <span className="mode-code">{m.code}</span>
                </span>
                <span className="mode-desc">{m.desc}</span>
              </button>
            ))}
          </div>
          <div className="perm-mode-note">
            {modeNotes.map((n, i) => (
              <div className="detail-scope-warn" key={i}>{n}</div>
            ))}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>
              <Icon name="lock" size={16} /> 工作目录与边界
            </h2>
            <span className="hint">边界收紧键</span>
          </div>
          <div className="guard-grid">
            <div className="switch-row">
              <div className="switch-row-info">
                <div className="switch-row-title">禁止读取工作目录外的文件</div>
                <div className="switch-row-desc">
                  <code>blockReadsOutsideWorkingDirectories</code> · 任何作用域设为 true 都会生效，所有权限模式下文件工具都拒绝越界读取。
                </div>
              </div>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={perms.blockReadsOutsideWorkingDirectories === true}
                  onChange={(e) => setPermField('blockReadsOutsideWorkingDirectories', e.target.checked ? true : undefined)}
                />
                <span className="track" />
              </label>
            </div>
            <div className="switch-row">
              <div className="switch-row-info">
                <div className="switch-row-title">禁止写入工作目录外的文件</div>
                <div className="switch-row-desc">
                  <code>blockWritesOutsideWorkingDirectories</code> · Write / Edit / NotebookEdit 拒绝越界路径，任何作用域的 true 都生效。
                </div>
              </div>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={perms.blockWritesOutsideWorkingDirectories === true}
                  onChange={(e) => setPermField('blockWritesOutsideWorkingDirectories', e.target.checked ? true : undefined)}
                />
                <span className="track" />
              </label>
            </div>
            <div className="switch-row">
              <div className="switch-row-info">
                <div className="switch-row-title">无人值守时拒绝而非等待询问</div>
                <div className="switch-row-desc">
                  <code>denyInsteadOfPrompting</code> · 把本应弹出权限提示的调用直接拒绝（仅用户 / 托管设置或 --settings 生效）。
                </div>
              </div>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={perms.denyInsteadOfPrompting === true}
                  onChange={(e) => setPermField('denyInsteadOfPrompting', e.target.checked ? true : undefined)}
                />
                <span className="track" />
              </label>
            </div>
            <div className="switch-row">
              <div className="switch-row-info">
                <div className="switch-row-title">禁用 bypassPermissions 模式</div>
                <div className="switch-row-desc">
                  <code>disableBypassPermissionsMode</code> · 设为 disable 后任何人都无法进入绕过权限模式。
                </div>
              </div>
              <select
                className="select"
                style={{ width: 'auto', minWidth: 112 }}
                value={perms.disableBypassPermissionsMode === 'disable' ? 'disable' : ''}
                onChange={(e) => setPermField('disableBypassPermissionsMode', e.target.value || undefined)}
              >
                <option value="">未设置</option>
                <option value="disable">disable</option>
              </select>
            </div>
          </div>
          <div className="guard-dirs">
            <div className="subhead">
              <span>
                额外工作目录 <code>permissions.additionalDirectories</code>
              </span>
              <span className="hint">{dirs.length} 项</span>
            </div>
            <div className="tag-list">
              {dirs.map((d, i) => (
                <div className="tag-item" key={i}>
                  <input
                    className="input mono"
                    value={d}
                    placeholder="~/projects/shared"
                    onChange={(e) => {
                      const arr = [...dirs];
                      arr[i] = e.target.value;
                      setPermField('additionalDirectories', arr);
                    }}
                  />
                  <button
                    type="button"
                    className="icon-btn danger"
                    aria-label="移除目录"
                    onClick={() => {
                      const arr = dirs.filter((_, idx) => idx !== i);
                      setPermField('additionalDirectories', arr.length ? arr : undefined);
                    }}
                  >
                    <Icon name="x" size={14} />
                  </button>
                </div>
              ))}
            </div>
            <div className="tag-add" style={{ marginTop: 6 }}>
              <input
                className="input mono"
                placeholder="添加目录，如 ~/work/shared 或 ../lib"
                value={dirNew}
                onChange={(e) => setDirNew(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addDir();
                  }
                }}
              />
              <button type="button" className="btn tiny ghost" onClick={addDir}>
                <Icon name="plus" size={12} /> 添加目录
              </button>
            </div>
          </div>
        </section>
      </div>

      <section className="panel rule-builder" aria-label="规则构建器">
        <div className="panel-head">
          <h2>
            <Icon name="plus" size={16} /> 规则构建器
          </h2>
          <span className="hint">
            规则格式：<code>Tool</code> 或 <code>Tool(说明符)</code>。规则不区分具体参数匹配方式，由工具类型决定。
          </span>
        </div>
        <div className="builder-grid">
          <label className="field">
            <span className="field-label">动作</span>
            <select className="select" id="rule-kind" value={kind} onChange={(e) => { setKind(e.target.value as 'allow' | 'ask' | 'deny'); setBuilderMsg(''); }}>
              <option value="allow">允许 allow</option>
              <option value="ask">询问 ask</option>
              <option value="deny">拒绝 deny</option>
            </select>
          </label>
          <label className="field">
            <span className="field-label">工具</span>
            <select className="select" id="rule-tool" value={tool} onChange={(e) => { setTool(e.target.value); setPattern(''); setBuilderMsg(''); }}>
              {tools.map((t) => (
                <option value={t.name} key={t.name}>{t.name}</option>
              ))}
              <option value="__mcp__">MCP 工具（自定义）…</option>
            </select>
          </label>
          <label className="field">
            <span className="field-label">说明符</span>
            <input
              className="input mono"
              id="rule-pattern"
              placeholder={hint.placeholder}
              value={pattern}
              disabled={tool === 'WebSearch'}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => { setPattern(e.target.value); setBuilderMsg(''); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addRule();
                }
              }}
            />
          </label>
          <div className="builder-preview">
            <span className="preview-label">规则预览</span>
            <code id="rule-preview">{preview || '（填写说明符或 MCP 名称后显示预览）'}</code>
          </div>
          <button type="button" className="btn primary" id="rule-add" onClick={addRule}>
            <Icon name="plus" size={14} /> 添加规则
          </button>
        </div>
        <div className="rule-hints">
          {hint.hints.length ? (
            <>
              <span className="hint-label">示例：</span>
              {hint.hints.map((x) => (
                <button type="button" className="chip" key={x} onClick={() => { setPattern(x); setBuilderMsg(''); }}>
                  {x}
                </button>
              ))}
            </>
          ) : null}
        </div>
        <div className="field-help" style={{ padding: '4px 14px 0' }}>{hint.help}</div>
        <div className="rule-builder-msg" style={{ color: 'var(--err)' }}>{builderMsg}</div>
      </section>

      <div className="rule-board">
        {(['allow', 'ask', 'deny'] as const).map((ruleKind) => {
          const list: any[] = Array.isArray(perms[ruleKind]) ? perms[ruleKind] : [];
          const meta =
            ruleKind === 'allow'
              ? { title: '允许', desc: '匹配即无需询问直接执行。allow 规则不能覆盖 deny 或 ask。' }
              : ruleKind === 'ask'
                ? { title: '询问', desc: '匹配即弹出权限提示；即使存在更具体的 allow 规则也会询问。' }
                : { title: '拒绝', desc: '匹配即阻止调用。直接写工具名（如 Bash）会把该工具从上下文中移除。' };
          return (
            <section className={`panel rule-column col-${ruleKind}`} data-kind={ruleKind} key={ruleKind}>
              <div className="rule-col-head">
                <span className="rule-kind-dot" />
                <h2>
                  {meta.title} <small>{ruleKind}</small>
                </h2>
                <span className="count">{list.length}</span>
              </div>
              <p className="rule-col-desc">{meta.desc}</p>
              <ul className="rule-list">
                {list.map((r, i) => (
                  <li className="rule-item" key={i}>
                    <code>{typeof r === 'string' ? r : JSON.stringify(r)}</code>
                    <button type="button" className="icon-btn danger" aria-label="删除规则" onClick={() => removeRule(ruleKind, i)}>
                      <Icon name="trash" size={13} />
                    </button>
                  </li>
                ))}
              </ul>
              {list.length === 0 && (
                <div className="rule-empty">
                  还没有 {ruleKind} 规则。{ruleKind === 'allow' ? '未命中的操作会按默认模式处理。' : '使用上方构建器添加一条。'}
                </div>
              )}
            </section>
          );
        })}
      </div>

      <section className="panel issues-panel" aria-label="权限校验">
        <div className="panel-head">
          <h2>
            <Icon name="signal" size={15} /> 权限校验
          </h2>
          <span className={`badge ${eCount ? 'err' : wCount ? 'warn' : 'ok'}`}>
            {eCount ? `${eCount} 错误` : wCount ? `${wCount} 警告` : '通过'}
          </span>
        </div>
        <div className="panel-body">
          <IssueList issues={permIssues} emptyText="权限配置没有发现问题。" onOpenExternal={ws.openExternal} />
        </div>
      </section>
    </div>
  );
}
