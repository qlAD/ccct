import { useCallback, useEffect, useRef, useState } from 'react';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { useUI } from '../../contexts/UIContext';
import { effectiveConfig, errorMessage, previewApply } from '../../lib/api';
import {
  cloneJson,
  shortPath,
  SCOPE_FULL_LABELS,
  SCOPE_LABELS,
  valuePreview,
} from '../../lib/utils';
import type { EffectiveEntry, EffectiveResponse, PreviewResponse, Scope } from '../../types';
import { Icon } from '../ui/Icon';
import { DiffView } from '../ui/DiffView';
import { IssueList, ValidationSummary } from '../ui/IssueList';
import { HistoryRow } from '../ui/HistoryRow';

const SCOPES: Scope[] = ['user', 'project', 'local', 'global'];
const RULE_LABELS: Record<string, string> = { strict: '严格收紧', replace: '整体替换', managed: '托管覆盖' };

function EntryRow({ entry }: { entry: EffectiveEntry }) {
  const full = valuePreview(entry.value, 2000);
  return (
    <div className="eff-row" title={full}>
      <code className="eff-path">{entry.path}</code>
      <span className="eff-val">{valuePreview(entry.value, 110)}</span>
      <span className="eff-src-wrap">
        <span className={`src-badge src-${entry.source}`}>{entry.sourceLabel || entry.source}</span>
        {entry.merged ? <span className="src-badge rule">合并</span> : null}
        {entry.rule && RULE_LABELS[entry.rule] ? <span className="src-badge rule">{RULE_LABELS[entry.rule]}</span> : null}
        {entry.sources && entry.sources.length > 1 && entry.merged
          ? entry.sources.filter((s) => s.id !== entry.source).map((s) => <span className="src-badge" key={s.id}>＋{s.label}</span>)
          : null}
      </span>
    </div>
  );
}

function GroupedEntries({ entries, emptyText }: { entries: EffectiveEntry[]; emptyText: string }) {
  if (!entries.length) {
    return (
      <div className="empty-state">
        <Icon name="layers" size={24} />
        <span>{emptyText}</span>
      </div>
    );
  }
  const groups = new Map<string, EffectiveEntry[]>();
  for (const e of entries) {
    const root = e.path.split('.')[0];
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)!.push(e);
  }
  return (
    <>
      {Array.from(groups.entries()).map(([rootKey, list]) => (
        <div className="eff-group" key={rootKey}>
          <div className="eff-group-head">
            <span>{rootKey}</span>
            <span>{list.length} 项</span>
          </div>
          <div className="eff-rows">
            {list.map((e) => (
              <EntryRow entry={e} key={e.path} />
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

export function PreviewView() {
  const ws = useWorkspace();
  const ui = useUI();
  const [scope, setScope] = useState<Scope>(() => ws.targetScope || 'user');
  const [tab, setTab] = useState<'diff' | 'effective'>('diff');
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [eff, setEff] = useState<EffectiveResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [effQuery, setEffQuery] = useState('');
  const seqRef = useRef(0);

  const loadAll = useCallback(
    async (targetScope: Scope = scope) => {
      const mySeq = ++seqRef.current;
      setLoading(true);
      setError(null);
      setPreview(null);
      setEff(null);
      try {
        await ws.flushSave();
        const p = ws.activeProfile;
        if (!p) throw new Error('没有可预览的配置方案。');
        const snapshot = cloneJson(ws.draft || {});
        const [pv, ef] = await Promise.all([
          previewApply({ profileId: p.id, settings: snapshot, scope: targetScope }),
          targetScope === 'global' ? effectiveConfig() : effectiveConfig(targetScope, snapshot),
        ]);
        if (mySeq !== seqRef.current) return;
        setPreview(pv);
        setEff(ef);
      } catch (err) {
        if (mySeq !== seqRef.current) return;
        setError(errorMessage(err));
      }
      setLoading(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scope, ws.activeProfileId, ws.draft],
  );

  useEffect(() => {
    void loadAll(scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, ws.activeProfileId]);

  const rollback = useCallback(
    async (id?: string) => {
      const entry = ws.boot?.history.find((h) => h.id === id);
      const ok = await ui.confirm({
        title: '回滚这次写入？',
        message: entry ? `将把受影响文件恢复到「${entry.action}」之前的状态。` : '将回滚最近一次写入。',
        detail: entry?.target ? `目标：${Array.isArray(entry.target) ? entry.target.join(', ') : entry.target}` : '',
        confirmLabel: '回滚',
        danger: true,
      });
      if (!ok) return;
      try {
        const res = await ws.rollbackHistory(id);
        ui.toast(`已回滚，恢复 ${res.restored.filter((r) => r.action !== 'absent').length} 个文件`, { type: 'success' });
        await loadAll(scope);
      } catch (err) {
        ui.toast(`回滚失败：${errorMessage(err)}`, { type: 'error', duration: 6000 });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ws, ui, scope, loadAll],
  );

  const handleApply = async () => {
    if (applying || !preview?.canApply) return;
    setApplying(true);
    try {
      const res = await ws.applyCurrent(scope);
      setApplying(false);
      ui.toast(`已应用到 ${SCOPE_LABELS[scope]}${res ? ' · 已备份 ' + res.backupId : ''}`, {
        type: 'success',
        duration: 7000,
        action: {
          label: '撤销',
          onClick: async () => {
            try {
              await ws.rollbackHistory(res.historyId);
              await loadAll(scope);
              ui.toast('已回滚本次应用', { type: 'info' });
            } catch (e) {
              ui.toast(`回滚失败：${errorMessage(e)}`, { type: 'error' });
            }
          },
        },
      });
      await loadAll(scope);
    } catch (err) {
      setApplying(false);
      ui.toast(errorMessage(err), { type: 'error', duration: 6000 });
      const details = (err as { details?: { validation?: PreviewResponse['validation'] } })?.details;
      if (details?.validation) {
        setPreview((cur) => (cur ? { ...cur, validation: details.validation!, canApply: false } : cur));
      } else {
        await loadAll(scope);
      }
    }
  };

  const filterEntries = (entries: EffectiveEntry[]) => {
    const q = effQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.path.toLowerCase().includes(q) || valuePreview(e.value, 400).toLowerCase().includes(q));
  };

  const p = ws.activeProfile;
  const hist = ws.boot?.history || [];
  const pvIssues = preview?.validation.issues || [];

  return (
    <div className="view-inner preview-view">
      <header className="page-head">
        <div>
          <h1 className="page-title">预览与应用</h1>
          <p className="lede">
            在写入前逐行检查目标文件的差异，确认校验结果；也可以查看合并后的生效配置与每项来源。当前方案：<b>{p?.name || '—'}</b>。
          </p>
        </div>
        <div className="page-actions">
          <div className="scope-switch" role="group" aria-label="目标作用域">
            {SCOPES.map((s) => (
              <button
                type="button"
                key={s}
                className={s === scope ? 'active' : ''}
                data-preview-scope={s}
                onClick={() => {
                  if (s === scope) return;
                  ws.setTargetScope(s);
                  setScope(s);
                }}
              >
                {s === 'global' ? '全局 ~/.claude.json' : SCOPE_FULL_LABELS[s]}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="preview-tabs" role="tablist">
        <button type="button" className={`tab-btn ${tab === 'diff' ? 'active' : ''}`} data-preview-tab="diff" role="tab" aria-selected={tab === 'diff'} onClick={() => setTab('diff')}>
          落盘差异
        </button>
        <button type="button" className={`tab-btn ${tab === 'effective' ? 'active' : ''}`} data-preview-tab="effective" role="tab" aria-selected={tab === 'effective'} onClick={() => setTab('effective')}>
          生效配置与来源
        </button>
        <span className="preview-target-path">
          目标文件 <code>{preview ? shortPath(preview.target, ws.workspace?.home) : '…'}</code>
        </span>
      </div>

      {loading ? (
        <div className="panel loading-block">
          <span className="spinner" />正在读取配置并生成预览…
        </div>
      ) : error ? (
        <div className="panel" style={{ padding: 18 }}>
          <h2 className="modal-title">无法生成预览</h2>
          <p className="lede">{error}</p>
          <div style={{ marginTop: 12 }}>
            <button type="button" className="btn primary" onClick={() => void loadAll(scope)}>
              <Icon name="refresh" size={14} /> 重试
            </button>
          </div>
        </div>
      ) : tab === 'diff' && preview ? (
        <>
          <div className="preview-grid">
            <section className="panel preview-file-panel">
              <div className="panel-head">
                <h2>
                  <Icon name="file" size={16} /> 写入目标
                </h2>
                <span className={`badge ${preview.canApply ? (preview.validation.warnings.length ? 'warn' : 'ok') : 'err'}`}>
                  {preview.canApply
                    ? preview.validation.warnings.length
                      ? `${preview.validation.warnings.length} 个警告`
                      : '可以应用'
                    : `${preview.validation.errors.length} 个错误`}
                </span>
              </div>
              <div className="preview-file-body">
                <dl className="kv-list">
                  <div>
                    <dt>目标文件 · {preview.scopeLabel}</dt>
                    <dd>
                      <code>{shortPath(preview.target, ws.workspace?.home)}</code>
                      {preview.isSymlink ? ' ' : ''}
                      {preview.isSymlink && <span className="mini-tag">符号链接</span>}
                    </dd>
                  </div>
                  <div>
                    <dt>当前状态</dt>
                    <dd>
                      {preview.exists
                        ? preview.parseError
                          ? `文件存在但不是合法 JSON（${preview.parseError}）`
                          : '文件存在，将被新内容替换'
                        : '文件尚不存在，将新建'}
                    </dd>
                  </div>
                  <div>
                    <dt>写入内容</dt>
                    <dd>
                      {preview.keyCount} 个键{preview.ignoredKeys.length ? ` · 忽略 ${preview.ignoredKeys.length} 个不适用键` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt>安全措施</dt>
                    <dd>写入前自动备份原文件；记录历史，可随时回滚。</dd>
                  </div>
                </dl>
                {preview.parseError && scope !== 'global' ? (
                  <div className="detail-scope-warn">当前文件不是合法 JSON，应用时将替换它，并把损坏的原文件完整备份。</div>
                ) : null}
                {preview.ignoredKeys.length ? (
                  <div className="detail-scope-warn">
                    以下键不适用于 {SCOPE_LABELS[scope]}，写入时会被忽略：
                    {preview.ignoredKeys.map((k) => (
                      <code key={k}>{k}</code>
                    ))}
                  </div>
                ) : null}
                {scope === 'global' ? (
                  <div className="section-note" style={{ padding: '8px 10px' }}>
                    全局作用域只会把方案中的「全局配置」键合并进 ~/.claude.json，账号、项目、MCP 等其它字段保持不变。
                  </div>
                ) : null}
                <div className="apply-block">
                  <button
                    type="button"
                    className="btn primary big"
                    id="preview-apply-btn"
                    disabled={!preview.canApply || applying}
                    onClick={() => void handleApply()}
                  >
                    {applying ? (
                      <>
                        <span className="spinner" />正在写入…
                      </>
                    ) : (
                      <>
                        <Icon name="play" size={15} /> 一键应用到{SCOPE_LABELS[scope]}
                      </>
                    )}
                  </button>
                  <span className="hint">
                    {preview.canApply ? '点击后直接写入上面的目标文件，并在右下角提供“撤销”。' : '存在校验错误，修正后才能应用。'}
                  </span>
                </div>
              </div>
            </section>
            <section className="panel preview-diff-panel">
              <div className="panel-head">
                <h2>
                  <Icon name="sliders" size={16} /> 文件差异
                </h2>
                <span className="diff-summary">
                  <span className="plus">+{preview.diff.additions}</span>
                  <span className="minus">-{preview.diff.deletions}</span>· {preview.diff.changes.length} 项
                </span>
              </div>
              <DiffView
                diff={preview.diff}
                emptyText={preview.exists ? '目标文件与当前方案完全一致，应用不会产生内容变化。' : '将创建新文件。'}
              />
            </section>
          </div>
          <section className="panel preview-issues">
            <div className="panel-head">
              <h2>
                <Icon name="signal" size={15} /> 目标作用域校验 · {SCOPE_FULL_LABELS[scope] || scope}
              </h2>
              <span>
                <ValidationSummary validation={preview.validation} />
              </span>
            </div>
            <div className="panel-body">
              <IssueList issues={pvIssues} emptyText="这个方案写入目标作用域没有错误或警告。" onOpenExternal={ws.openExternal} />
            </div>
          </section>
        </>
      ) : eff ? (
        <>
          <section className="panel eff-layers">
            <div className="panel-head">
              <h2>
                <Icon name="layers" size={16} /> 生效层级
              </h2>
              <span className="hint">
                {eff.draftUsed ? `已把当前方案放入「${SCOPE_FULL_LABELS[scope]}」层模拟应用后的结果` : '基于磁盘上现有的配置文件'}
              </span>
            </div>
            <div className="eff-layers-body">
              {eff.layers.map((l, idx) => {
                const role = l.role || l.id;
                return (
                  <span key={l.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {idx > 0 ? <span className="hint">›</span> : null}
                    <span className={`eff-layer-chip ${l.id === 'draft' ? 'layer-draft' : `layer-${role}`}`} title={l.filePath || ''}>
                      {l.label} <b>{l.keyCount}</b>
                      {l.id === 'draft' ? ' · 模拟' : ''}
                    </span>
                  </span>
                );
              })}
              <span className="eff-note">低优先级 → 高优先级（托管策略最高）</span>
            </div>
          </section>
          <section className="panel eff-panel">
            <div className="panel-head">
              <h2>
                <Icon name="signal" size={16} /> 生效配置与来源
              </h2>
              <label className="search-box small">
                <Icon name="search" size={14} />
                <input
                  type="search"
                  id="eff-search"
                  placeholder="过滤路径或值…"
                  value={effQuery}
                  autoComplete="off"
                  onChange={(e) => setEffQuery(e.target.value)}
                />
              </label>
            </div>
            <div id="eff-list">
              {(() => {
                const all = eff.effective.entries;
                const visible = filterEntries(all);
                return (
                  <>
                    <div className="eff-group-head" style={{ borderTop: 'none' }}>
                      <span>合并后的 settings.json</span>
                      <span>
                        {visible.length} / {all.length} 项
                      </span>
                    </div>
                    <GroupedEntries
                      entries={visible}
                      emptyText={effQuery ? '没有匹配当前过滤条件的生效项。' : '磁盘上还没有任何生效的 settings 配置。应用一个方案后，这里会显示合并结果与每项来源。'}
                    />
                  </>
                );
              })()}
            </div>
          </section>
          <section className="panel eff-panel">
            <div className="panel-head">
              <h2>全局配置 (~/.claude.json)</h2>
              <span className="hint">只从 ~/.claude.json 读取的界面与 IDE 偏好</span>
            </div>
            {eff.global.parseError ? (
              <div className="panel-body">
                <div className="detail-scope-warn">~/.claude.json 解析失败：{eff.global.parseError}</div>
              </div>
            ) : eff.global.entries.length ? (
              <>
                <div className="eff-group-head">
                  <span>global config</span>
                  <span>
                    {filterEntries(eff.global.entries).length} / {eff.global.entries.length} 项
                  </span>
                </div>
                <div className="eff-rows">
                  {filterEntries(eff.global.entries).length ? (
                    filterEntries(eff.global.entries).map((entry) => (
                      <div className="eff-row" title={valuePreview(entry.value, 1000)} key={entry.path}>
                        <code className="eff-path">{entry.path}</code>
                        <span className="eff-val">{valuePreview(entry.value, 110)}</span>
                        <span className="eff-src-wrap">
                          <span className="src-badge src-managed">~/.claude.json</span>
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="empty-state">
                      <span>没有匹配过滤条件的全局配置项。</span>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="empty-state">
                <Icon name="file" size={20} />
                <span>~/.claude.json 中尚未设置全局配置键。</span>
              </div>
            )}
          </section>
        </>
      ) : null}

      <section className="panel preview-history">
        <div className="panel-head">
          <h2>
            <Icon name="undo" size={16} /> 写入历史与回滚
          </h2>
          <span className="hint">每次写入前都会备份原文件；回滚本身也会先备份当前状态</span>
        </div>
        {hist.length ? (
          <div className="history-list-wrap">
            {hist.slice(0, 15).map((h) => (
              <HistoryRow key={h.id} entry={h} onRollback={(id) => void rollback(id)} />
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <Icon name="file" size={24} />
            <span>还没有写入记录。一键应用方案、保存 MCP 或键位文件后，历史会出现在这里。</span>
          </div>
        )}
      </section>
    </div>
  );
}
