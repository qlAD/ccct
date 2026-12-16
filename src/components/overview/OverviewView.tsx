import { useQuery } from '@tanstack/react-query';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { useModals } from '../../contexts/ModalsContext';
import { useUI } from '../../contexts/UIContext';
import { effectiveConfig, errorMessage } from '../../lib/api';
import { focusSetting, isPlainObject, navigate, SCOPE_FULL_LABELS, SCOPE_LABELS, shortPath } from '../../lib/utils';
import type { Issue, ScopeInfo } from '../../types';
import { Icon } from '../ui/Icon';
import { HistoryRow } from '../ui/HistoryRow';

const LAYERS: { scope: 'managed' | 'local' | 'project' | 'user'; label: string; code: string; desc: string }[] = [
  { scope: 'managed', label: '托管策略', code: 'managed', desc: '组织策略 · 最高优先级' },
  { scope: 'local', label: '项目本地', code: 'local', desc: '.claude/settings.local.json' },
  { scope: 'project', label: '共享项目', code: 'project', desc: '.claude/settings.json' },
  { scope: 'user', label: '用户设置', code: 'user', desc: '~/.claude/settings.json' },
];

function scopeStatus(s?: ScopeInfo) {
  if (!s || !s.exists) return { cls: 'missing', text: '未创建' };
  if (s.parseError) return { cls: 'err', text: 'JSON 错误' };
  if (s.validation && s.validation.errors.length) return { cls: 'warn', text: `${s.validation.errors.length} 错误` };
  if (s.validation && s.validation.warnings.length) return { cls: 'warn', text: `${s.validation.warnings.length} 警告` };
  return { cls: 'ok', text: '已读取' };
}

export function OverviewView() {
  const ws = useWorkspace();
  const modals = useModals();
  const ui = useUI();
  const { catalog, boot, workspace, scopes, activeProfile, draft, targetScope, setTargetScope, validation } = ws;
  const effectiveQuery = useQuery({
    queryKey: ['overview-effective', workspace?.project ?? '', boot?.history[0]?.id ?? 'none', boot?.profiles.length ?? 0],
    queryFn: () => effectiveConfig(),
    enabled: Boolean(workspace),
  });
  if (!catalog || !boot || !workspace) return null;
  const effectiveEntries = effectiveQuery.data?.effective.entries ?? [];
  const errors = validation?.errors.length ?? 0;
  const warnings = validation?.warnings.length ?? 0;
  const v = validation;

  function countScheme(settings: Record<string, any>) {
    let rules = 0;
    let hookGroups = 0;
    let envCount = 0;
    if (isPlainObject(settings.permissions)) {
      for (const k of ['allow', 'ask', 'deny']) {
        if (Array.isArray(settings.permissions[k])) rules += settings.permissions[k].length;
      }
    }
    if (isPlainObject(settings.hooks)) {
      for (const groups of Object.values(settings.hooks)) {
        if (Array.isArray(groups)) hookGroups += groups.length;
      }
    }
    if (isPlainObject(settings.env)) envCount = Object.keys(settings.env).length;
    return { keys: Object.keys(settings).length, rules, hookGroups, envCount };
  }
  const schemeCounts = countScheme(draft || {});

  async function handleRollback(historyId: string) {
    const ok = await ui.confirm({
      title: '回滚这次写入？',
      message: '将把受影响文件恢复到这次写入之前的状态。',
      detail: `历史记录：${historyId}`,
      confirmLabel: '回滚',
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await ws.rollbackHistory(historyId);
      ui.toast(`已回滚，恢复 ${res.restored.filter((r) => r.action !== 'absent').length} 个文件`, {
        type: 'success',
      });
    } catch (err) {
      ui.toast(`回滚失败：${errorMessage(err)}`, { type: 'error', duration: 6000 });
    }
  }

  async function handleReload() {
    try {
      await ws.reloadDisk();
      ui.toast('已重新读取磁盘上的配置', { type: 'success' });
    } catch (err) {
      ui.toast(errorMessage(err), { type: 'error' });
    }
  }

  const globalScope = scopes.global;
  const effectiveLoading = effectiveQuery.isPending;

  return (
    <div className="view-inner overview">
      <header className="page-head overview-head">
        <div>
          <h1 className="page-title">配置信号台</h1>
          <p className="lede">
            看清 Claude Code 的每一层设置、每一项来源，以及它下一次会话中会如何生效。当前修改的是方案「{activeProfile?.name || '—'}」。
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn ghost" onClick={handleReload}>
            <Icon name="refresh" size={14} /> 重新读取磁盘
          </button>
          <button type="button" className="btn primary" onClick={() => modals.openApply()}>
            <Icon name="play" size={14} /> 应用当前方案
          </button>
        </div>
      </header>

      <div className="overview-grid">
        <section className="panel route-board" aria-label="作用域路由">
          <div className="route-head">
            <h2>作用域路由</h2>
            <span className="route-legend">managed › local › project › user · 列表合并 · 安全键收紧</span>
          </div>
          <div className="route-diagram">
            <div className="route-layers">
              {LAYERS.map((L) => {
                const s: ScopeInfo | undefined = scopes[L.scope];
                const st = L.scope === 'managed' ? (s?.exists ? { cls: 'lock', text: '只读策略' } : { cls: 'missing', text: '未部署' }) : scopeStatus(s);
                const keyCount = isPlainObject(s?.settings) ? Object.keys(s!.settings as object).length : null;
                const isTarget = targetScope === L.scope;
                const path = shortPath(s?.filePath || '', workspace.home);
                return (
                  <button
                    key={L.scope}
                    type="button"
                    className={`layer-card ${isTarget ? 'is-target' : ''}`}
                    data-layer-scope={L.scope}
                    onClick={() => {
                      if (L.scope === 'managed') navigate('settings', { scope: 'managed' });
                      else {
                        setTargetScope(L.scope);
                        navigate('preview');
                      }
                    }}
                  >
                    <span className="layer-rail" />
                    <span className="layer-info">
                      <span className="layer-name">
                        {L.label} <em>{L.code}</em>
                      </span>
                      <code className="layer-path">{L.scope === 'managed' ? (s?.files?.length ? `${s.files.length} 个策略文件` : '系统未部署托管策略') : path || L.desc}</code>
                    </span>
                    <span className="layer-stats">
                      <span className="layer-count">{keyCount === null ? '—' : `${keyCount} 键`}</span>
                      <span className={`layer-state ${st.cls}`}>{st.text}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="route-out">
              <div className="out-top">
                <span className={`signal-lamp ${!v ? 'warn' : errors ? 'bad' : warnings ? 'warn' : 'ok'}`}>
                  {!v ? '…' : errors || warnings ? '!' : '✓'}
                </span>
                <div>
                  <div className="out-label">当前方案在「{SCOPE_LABELS[targetScope]}」作用域</div>
                  <div className="out-value">{v ? (errors ? '校验未通过' : warnings ? '可用，有待确认警告' : '校验通过，可应用') : '校验中…'}</div>
                </div>
              </div>
              <dl className="out-stats">
                <div><dt>生效键</dt><dd>{effectiveLoading ? '…' : effectiveEntries.length}</dd></div>
                <div><dt>错误</dt><dd className="st-err">{errors}</dd></div>
                <div><dt>警告</dt><dd className="st-warn">{warnings}</dd></div>
              </dl>
              <div className="out-sources">
                {effectiveLoading ? (
                  <span className="hint">合并作用域中…</span>
                ) : effectiveEntries.length === 0 ? (
                  <span className="hint">磁盘上尚未写入任何配置</span>
                ) : (
                  ['managed', 'local', 'project', 'user'].map((src) => {
                    const n = effectiveEntries.filter((e) => e.source === src).length;
                    return n ? (
                      <span className="src-chip" key={src}>
                        {SCOPE_LABELS[src]} <b>{n}</b>
                      </span>
                    ) : null;
                  })
                )}
              </div>
              <a className="out-link" href="#/preview" onClick={(e) => { e.preventDefault(); navigate('preview'); }}>
                查看生效来源与差异 <Icon name="arrowRight" size={14} />
              </a>
            </div>
          </div>
        </section>

        <aside className="panel scheme-card" aria-label="当前配置方案">
          <div className="scheme-card-head">
            <span className="micro-label">当前配置方案</span>
            {activeProfile?.dirty ? <span className="state-chip dirty">未应用修改</span> : <span className="state-chip ok">已应用到配置</span>}
          </div>
          <h2 className="scheme-name">{activeProfile?.name || '—'}</h2>
          <p className="scheme-desc">{activeProfile?.description || '还没有说明。你可以在「配置方案」中补充这套方案的用途。'}</p>
          {activeProfile?.tags?.length ? (
            <div className="tag-row">
              {activeProfile.tags.map((t) => (
                <span className="tag" key={t}>{t}</span>
              ))}
            </div>
          ) : null}
          <div className="scheme-metrics">
            <div><strong>{schemeCounts.keys}</strong><span>顶层配置键</span></div>
            <div><strong>{schemeCounts.rules}</strong><span>权限规则</span></div>
            <div><strong>{schemeCounts.hookGroups}</strong><span>Hook 组</span></div>
          </div>
          <div className="scheme-actions">
            <button type="button" className="btn primary" onClick={() => modals.openApply()}>
              <Icon name="play" size={14} /> 应用方案
            </button>
            <a className="btn ghost" href="#/settings" onClick={(e) => { e.preventDefault(); navigate('settings'); }}>编辑配置项</a>
            <a className="btn ghost" href="#/schemes" onClick={(e) => { e.preventDefault(); navigate('schemes'); }}>管理方案</a>
          </div>
          <div className="hint">
            {activeProfile?.applied && Object.keys(activeProfile.applied).length
              ? `已应用至：${Object.keys(activeProfile.applied).join('、')}${schemeCounts.envCount ? ` · env 变量 ${schemeCounts.envCount} 个` : ''}`
              : '尚未应用到任何作用域。'}
          </div>
        </aside>
      </div>

      <div className="overview-grid-2">
        <section className="panel" aria-label="校验信号">
          <div className="panel-head">
            <h2>
              <Icon name="signal" size={16} /> 校验信号
            </h2>
            <button type="button" className="link-btn" onClick={() => modals.openValidation()}>
              查看全部 <Icon name="arrowRight" size={13} />
            </button>
          </div>
          <div className="ov-panel-body">
            <div className="ov-val-scopes" role="group" aria-label="校验作用域">
              {(['user', 'project', 'local', 'global'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`scope-option ${s === targetScope ? 'active' : ''}`}
                  data-ov-scope={s}
                  onClick={() => setTargetScope(s)}
                >
                  {SCOPE_LABELS[s]}
                </button>
              ))}
            </div>
            <div className="ov-issues">
              {!v ? (
                <div className="loading-block">
                  <span className="spinner" />
                  正在校验当前方案…
                </div>
              ) : v.issues.length === 0 ? (
                <div className="diff-empty">
                  <Icon name="check" size={16} />
                  <span>在「{SCOPE_FULL_LABELS[targetScope]}」作用域下，当前方案没有错误或警告。</span>
                </div>
              ) : (
                <>
                  <ul className="issue-list">
                    {v.issues.slice(0, 4).map((i: Issue, idx) => (
                      <li
                        key={idx}
                        className={`issue issue-${i.severity}`}
                        data-issue-key={i.key}
                        style={{ cursor: i.key ? 'pointer' : 'default' }}
                        onClick={() => { if (i.key) focusSetting(i.key); }}
                      >
                        <span className="issue-icon">
                          <Icon name={i.severity === 'error' ? 'x' : i.severity === 'warning' ? 'alert' : 'info'} size={14} />
                        </span>
                        <div className="issue-body">
                          <div className="issue-main">{i.message}</div>
                          <div className="issue-meta">
                            <span className="issue-code">{i.code}</span>
                            {i.path && <code className="issue-path">{i.path}</code>}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                  {v.issues.length > 4 && (
                    <p className="hint" style={{ marginTop: 7 }}>
                      还有 {v.issues.length - 4} 条问题，点击「查看全部」按作用域检查。
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        </section>

        <section className="panel" aria-label="最近写入">
          <div className="panel-head">
            <h2>
              <Icon name="undo" size={16} /> 最近写入
            </h2>
            <a className="link-btn" href="#/preview" onClick={(e) => { e.preventDefault(); navigate('preview'); }}>
              全部历史 <Icon name="arrowRight" size={13} />
            </a>
          </div>
          <div className="ov-panel-body">
            {boot.history.length ? (
              <div className="ov-history">
                {boot.history.slice(0, 4).map((h) => (
                  <HistoryRow key={h.id} entry={h} onRollback={handleRollback} />
                ))}
              </div>
            ) : (
              <div className="empty-state">
                <Icon name="file" size={24} />
                <span>还没有写入记录。应用方案或保存 MCP / 键位文件后，这里会出现备份与历史。</span>
              </div>
            )}
          </div>
        </section>
      </div>

      <section className="panel topics-panel" aria-label="配置项主题">
        <div className="panel-head">
          <h2>
            <Icon name="sliders" size={16} /> 按主题浏览配置项
          </h2>
          <span className="hint">
            {catalog.settings.order.length} 个配置键 · {catalog.settings.topics.length} 个主题 · 全局配置{' '}
            {isPlainObject(globalScope?.settings) ? Object.keys(globalScope!.settings as object).length : 0} 项已设置
          </span>
        </div>
        <div className="topics-grid">
          {catalog.settings.topics.map((t) => (
            <button key={t.id} type="button" className="topic-tile" data-topic={t.id} onClick={() => navigate('settings', { topic: t.id })}>
              <span>
                {t.label}
                <small>{t.name}</small>
              </span>
              <span className="count">{t.count}</span>
            </button>
          ))}
        </div>
      </section>
      {effectiveQuery.error ? (
        <p className="hint" style={{ marginTop: 8 }}>
          生效配置读取失败：{errorMessage(effectiveQuery.error)}
        </p>
      ) : null}
    </div>
  );
}
