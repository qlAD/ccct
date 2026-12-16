import { useMemo, useState } from 'react';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { useUI } from '../../contexts/UIContext';
import { cloneJson, focusSetting, isPlainObject, SCOPE_LABELS } from '../../lib/utils';
import { Icon } from '../ui/Icon';
import { IssueList } from '../ui/IssueList';

const PAGE_SIZE = 80;

export function EnvView() {
  const ws = useWorkspace();
  const ui = useUI();
  const catalog = ws.catalog;
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [newName, setNewName] = useState('');
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const byName = useMemo(() => new Map((catalog?.envVars.variables || []).map((v) => [v.name, v])), [catalog]);
  const groupLabel = useMemo(
    () => Object.fromEntries((catalog?.envVars.groups || []).map((g) => [g.id, g.label])),
    [catalog],
  );
  if (!catalog) return null;
  const variables = catalog.envVars.variables;
  const groups = catalog.envVars.groups;
  const draft = ws.draft || {};
  const env: Record<string, any> = isPlainObject(draft.env) ? draft.env : {};

  const writeEnv = (next: Record<string, any>) => {
    ws.mutateDraft((d) => {
      if (Object.keys(next).length) d.env = next;
      else delete d.env;
    });
  };
  const setEnvValue = (name: string, value: string) => {
    const next = cloneJson(env);
    next[name] = value;
    writeEnv(next);
  };
  const removeVar = (name: string) => {
    const next = cloneJson(env);
    delete next[name];
    writeEnv(next);
  };
  const addVar = (raw: string, silent = false) => {
    const n = String(raw || '').trim();
    if (!n) return false;
    if (Object.prototype.hasOwnProperty.call(env, n)) {
      if (!silent) ui.toast(`变量 ${n} 已在 env 块中`, { type: 'info', duration: 2200 });
      return false;
    }
    const next = cloneJson(env);
    const meta = byName.get(n);
    next[n] = meta?.control === 'toggle' ? '1' : '';
    writeEnv(next);
    return true;
  };
  const addFromInput = () => {
    const name = newName.trim();
    if (!name) return;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      ui.toast('变量名不合法：需以字母或下划线开头，只含字母、数字和下划线。', { type: 'error' });
      return;
    }
    if (addVar(name)) setNewName('');
  };

  const allEnvIssues = (ws.validation?.issues || []).filter(
    (i) => i.path === 'env' || i.path.startsWith('env.') || i.key === 'env',
  );
  const eCount = allEnvIssues.filter((i) => i.severity === 'error').length;
  const wCount = allEnvIssues.filter((i) => i.severity === 'warning').length;
  const inProject = ws.targetScope === 'project' || ws.targetScope === 'local';
  const entries = Object.entries(env);

  const q = query.trim().toLowerCase();
  const filteredVars = variables.filter((v) => {
    if (group !== 'all' && v.group !== group) return false;
    if (q && !`${v.name} ${v.description} ${(v.suggestions || []).join(' ')}`.toLowerCase().includes(q)) return false;
    return true;
  });
  const shown = filteredVars.slice(0, limit);

  const valueControl = (name: string, value: any) => {
    const meta = byName.get(name);
    const control = meta?.control || 'text';
    const val = typeof value === 'string' ? value : String(value ?? '');
    if (control === 'secret') {
      const shownSecret = revealed.has(name);
      return (
        <>
          <input
            className="input mono"
            type={shownSecret ? 'text' : 'password'}
            data-env-value={name}
            value={val}
            autoComplete="new-password"
            spellCheck={false}
            onChange={(e) => setEnvValue(name, e.target.value)}
          />
          <button
            type="button"
            className="icon-btn"
            title="显示 / 隐藏值"
            aria-label="显示或隐藏值"
            onClick={() =>
              setRevealed((prev) => {
                const next = new Set(prev);
                if (next.has(name)) next.delete(name);
                else next.add(name);
                return next;
              })
            }
          >
            <Icon name="eye" size={15} />
          </button>
        </>
      );
    }
    if (control === 'toggle') {
      const extra = !['1', '0'].includes(val) && val !== '';
      return (
        <select className="select" data-env-value={name} data-env-select="1" value={val} onChange={(e) => setEnvValue(name, e.target.value)}>
          <option value="1">1 · 开启</option>
          <option value="0">0 · 关闭</option>
          {extra && <option value={val}>{val}（当前值）</option>}
        </select>
      );
    }
    if (control === 'textarea') {
      return (
        <textarea className="textarea mono" rows={2} data-env-value={name} value={val} spellCheck={false} onChange={(e) => setEnvValue(name, e.target.value)} />
      );
    }
    if (control === 'number') {
      return (
        <input
          className="input mono"
          type="text"
          inputMode="decimal"
          data-env-value={name}
          value={val}
          placeholder="数字，如 1200000"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setEnvValue(name, e.target.value)}
        />
      );
    }
    return (
      <input
        className="input mono"
        type="text"
        data-env-value={name}
        value={val}
        placeholder={meta?.suggestions?.[0] || '值（字符串）'}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setEnvValue(name, e.target.value)}
      />
    );
  };

  return (
    <div className="view-inner env-view">
      <header className="page-head">
        <div>
          <h1 className="page-title">环境变量</h1>
          <p className="lede">
            为 Claude Code 会话及其子进程设置环境变量。变量保存在当前方案的 <code>env</code> 块中（键值均为字符串）；下方目录收录了官方文档中的 {variables.length} 个变量，支持搜索、分组与一键加入。
          </p>
        </div>
        <div className="page-actions">
          <span className="badge neutral">目标作用域：{SCOPE_LABELS[ws.targetScope]}</span>
          <button type="button" className="btn ghost" onClick={() => focusSetting('env')}>
            <Icon name="sliders" size={14} /> 查看原始 JSON
          </button>
        </div>
      </header>
      {inProject ? (
        <div className="section-note">
          当前校验作用域是<b>{SCOPE_LABELS[ws.targetScope]}</b>：Claude Code 会忽略部分由仓库控制的环境变量（例如遥测端点、认证令牌、配置目录等），目录中标记为「项目/本地忽略」的变量在加入时会收到校验警告。
        </div>
      ) : null}
      <div className="env-grid">
        <section className="panel" aria-label="已配置的环境变量">
          <div className="panel-head">
            <h2>
              <Icon name="terminal" size={16} /> 当前方案的 env 块
            </h2>
            <span className="count" id="env-count">{entries.length} 个变量</span>
          </div>
          <div className="env-add-row">
            <input
              className="input mono"
              id="env-add-name"
              list="env-names"
              placeholder="输入变量名，例如 API_TIMEOUT_MS"
              value={newName}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addFromInput();
                }
              }}
            />
            <datalist id="env-names">
              {variables.map((v) => (
                <option value={v.name} key={v.name} />
              ))}
            </datalist>
            <button type="button" className="btn primary" id="env-add-btn" onClick={addFromInput}>
              <Icon name="plus" size={14} /> 添加变量
            </button>
          </div>
          <div className="env-config-list" id="env-configured-list">
            {entries.length === 0 ? (
              <div className="empty-state">
                <Icon name="terminal" size={24} />
                <span>
                  当前方案的 <code>env</code> 块还没有变量。
                  <br />
                  在上方输入变量名，或从右侧变量目录中加入。
                </span>
              </div>
            ) : (
              entries.map(([name, value]) => {
                const meta = byName.get(name);
                const flags = [
                  meta?.sensitive ? <span className="env-flag secret" key="secret">敏感</span> : null,
                  meta?.projectLocalIgnored ? (
                    <span className="env-flag ignored" key="pli" title="项目与本地 settings 的 env 块会忽略该变量">
                      项目/本地忽略
                    </span>
                  ) : null,
                  meta?.anyFileIgnored ? <span className="env-flag ignored" key="afi">env 块忽略</span> : null,
                  meta?.control === 'toggle' ? <span className="env-flag group" key="toggle">开关</span> : null,
                  <span className="env-flag group" key="grp">{meta?.group ? groupLabel[meta.group] || meta.group : '自定义'}</span>,
                ];
                const rowIssues = (ws.validation?.issues || []).filter((i) => i.path === `env.${name}` || i.path.startsWith(`env.${name}.`));
                return (
                  <div className="env-row" data-env-row={name} key={name}>
                    <div className="env-row-head">
                      <code className="env-name">{name}</code>
                      {flags}
                      <button type="button" className="icon-btn danger" title="移除该变量" aria-label={`移除 ${name}`} onClick={() => removeVar(name)}>
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                    <p className="env-desc">{meta?.description || '自定义环境变量（不在官方文档列表中）。'}</p>
                    {meta?.projectLocalIgnored && (ws.targetScope === 'project' || ws.targetScope === 'local') ? (
                      <div className="detail-scope-warn" style={{ marginBottom: 5 }}>
                        当前目标作用域是{SCOPE_LABELS[ws.targetScope]}，Claude Code 会忽略这个变量（除非是关闭遥测的例外值）。
                      </div>
                    ) : null}
                    <div className="env-value-row">{valueControl(name, value)}</div>
                    <div className="env-row-issues">{rowIssues.length ? <IssueList issues={rowIssues} compact /> : null}</div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        <section className="panel" aria-label="环境变量目录">
          <div className="panel-head">
            <h2>
              <Icon name="search" size={16} /> 变量目录
            </h2>
            <span className="hint">官方文档 + 标准 OpenTelemetry 变量</span>
          </div>
          <div className="env-catalog-head">
            <label className="search-box">
              <Icon name="search" size={15} />
              <input
                type="search"
                id="env-search"
                placeholder="搜索变量名或说明…"
                value={query}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(PAGE_SIZE);
                }}
              />
            </label>
            <select
              className="select"
              id="env-group"
              aria-label="变量分组"
              value={group}
              onChange={(e) => {
                setGroup(e.target.value);
                setLimit(PAGE_SIZE);
              }}
            >
              <option value="all">全部分组 ({variables.length})</option>
              {groups.map((g) => (
                <option value={g.id} key={g.id}>
                  {g.label} ({g.count})
                </option>
              ))}
            </select>
          </div>
          <div className="env-catalog-meta" id="env-catalog-meta">
            <span>
              匹配 {filteredVars.length} 个变量{filteredVars.length > shown.length ? `，已显示 ${shown.length} 个` : ''}
            </span>
            <span>env 值必须是字符串 · 开关变量写 "1" / "0"</span>
          </div>
          <div className="env-cat-list" id="env-catalog-list">
            {shown.length === 0 ? (
              <div className="empty-list">没有匹配的环境变量。试试其他关键词，或切换分组。</div>
            ) : (
              shown.map((v) => {
                const added = Object.prototype.hasOwnProperty.call(env, v.name);
                return (
                  <div className="env-cat-row" key={v.name}>
                    <div className="env-cat-main">
                      <div className="env-cat-name-row">
                        <code className="env-cat-name">{v.name}</code>
                        {v.sensitive ? <span className="env-flag secret">敏感</span> : null}
                        {v.projectLocalIgnored ? <span className="env-flag ignored">项目/本地忽略</span> : null}
                        <span className="mini-tag">{groupLabel[v.group] || '其他'}</span>
                      </div>
                      <div className="env-cat-desc" title={v.description}>
                        {v.description}
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`btn tiny ${added ? 'ghost' : 'primary'}`}
                      data-env-add={v.name}
                      disabled={added}
                      onClick={() => addVar(v.name)}
                    >
                      {added ? '已添加' : (
                        <>
                          <Icon name="plus" size={11} /> 添加
                        </>
                      )}
                    </button>
                  </div>
                );
              })
            )}
            {filteredVars.length > shown.length ? (
              <div className="env-load-more">
                <button type="button" className="btn ghost block" id="env-load-more" onClick={() => setLimit((l) => l + PAGE_SIZE)}>
                  显示更多（剩余 {filteredVars.length - shown.length} 个）
                </button>
              </div>
            ) : null}
          </div>
        </section>
      </div>

      <section className="panel issues-panel" aria-label="环境变量校验">
        <div className="panel-head">
          <h2>
            <Icon name="signal" size={15} /> 环境变量校验
          </h2>
          <span className={`badge ${eCount ? 'err' : wCount ? 'warn' : 'ok'}`}>
            {eCount ? `${eCount} 错误` : wCount ? `${wCount} 警告` : '通过'}
          </span>
        </div>
        <div className="panel-body">
          <IssueList issues={allEnvIssues} emptyText="环境变量配置没有发现问题。" onOpenExternal={ws.openExternal} />
        </div>
      </section>
    </div>
  );
}
