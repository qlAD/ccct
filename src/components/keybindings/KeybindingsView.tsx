import { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { useUI } from '../../contexts/UIContext';
import { errorMessage, keybindingsRead, keybindingsSave, validateKeybindings } from '../../lib/api';
import { cloneJson, copyText, highlightJson, isPlainObject, shortPath, truncate } from '../../lib/utils';
import type { KeybindingsReadResponse, ValidationResult } from '../../types';
import { Icon } from '../ui/Icon';
import { IssueList } from '../ui/IssueList';

function KbRow({
  rowKey,
  action,
  onRename,
  onAction,
  onRemove,
}: {
  rowKey: string;
  action: string | null;
  onRename: (nextKey: string) => boolean;
  onAction: (next: string | null) => void;
  onRemove: () => void;
}) {
  const [keyText, setKeyText] = useState(rowKey);
  useEffect(() => {
    setKeyText(rowKey);
  }, [rowKey]);
  const isNull = action === null;
  const commit = () => {
    const nk = keyText.trim();
    if (!nk) return;
    if (nk !== rowKey) {
      if (!onRename(nk)) setKeyText(rowKey);
    }
  };
  return (
    <div className="kb-row">
      <input
        className="input mono"
        data-kb-key
        value={keyText}
        placeholder="ctrl+e 或 ctrl+x ctrl+s"
        aria-label="按键"
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setKeyText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
      <span className="kb-arrow" aria-hidden="true">→</span>
      <input
        className="input mono"
        data-kb-action
        list="kb-actions-datalist"
        value={isNull ? '' : action ?? ''}
        placeholder="chat:submit 或 command:compact"
        aria-label="动作"
        autoComplete="off"
        spellCheck={false}
        disabled={isNull}
        onChange={(e) => onAction(e.target.value)}
      />
      <label className="kb-unbind" title="把动作设为 null，解除该按键的默认绑定">
        <input type="checkbox" checked={isNull} onChange={(e) => onAction(e.target.checked ? null : '')} /> 解除
      </label>
      <button type="button" className="icon-btn danger" title="删除这行绑定" aria-label="删除绑定" onClick={onRemove}>
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}

export function KeybindingsView() {
  const ws = useWorkspace();
  const ui = useUI();
  const catalog = ws.catalog;
  const contexts = catalog?.keybindings.contexts || [];
  const actions = catalog?.keybindings.actions || [];
  const contextSet = useMemo(() => new Set(contexts.map((c) => c.name)), [contexts]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fileInfo, setFileInfo] = useState<KeybindingsReadResponse | null>(null);
  const [config, setConfig] = useState<{ bindings: any[] }>({ bindings: [] });
  const [original, setOriginal] = useState('{"bindings":[]}');
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [actionQuery, setActionQuery] = useState('');
  const seqRef = useRef(0);

  const dirty = JSON.stringify(config) !== original;

  const load = async () => {
    const mySeq = ++seqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await keybindingsRead();
      if (mySeq !== seqRef.current) return;
      const next = isPlainObject(res.config) ? cloneJson(res.config) : { bindings: [] };
      if (!Array.isArray(next.bindings)) next.bindings = [];
      setFileInfo(res);
      setConfig(next as any);
      setOriginal(JSON.stringify(next));
      setValidation(res.validation);
    } catch (err) {
      if (mySeq !== seqRef.current) return;
      setLoadError(errorMessage(err));
    }
    setLoading(false);
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (loading || !fileInfo) return;
    if (JSON.stringify(config) === original) return;
    const seq = ++seqRef.current;
    const timer = window.setTimeout(async () => {
      try {
        const res = await validateKeybindings(cloneJson(config));
        if (seq === seqRef.current) setValidation(res);
      } catch (err) {
        if (seq === seqRef.current) {
          const issue = { severity: 'error' as const, code: 'VALIDATE_FAILED', path: '', message: `无法校验：${errorMessage(err)}` };
          setValidation({ ok: false, issues: [issue], errors: [issue], warnings: [], infos: [], byPath: {}, stats: { errors: 1, warnings: 0, infos: 0 } });
        }
      }
    }, 240);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, loading, fileInfo, original]);

  if (!catalog) return null;
  const blocks: any[] = Array.isArray(config.bindings) ? config.bindings : [];
  const updateBlocks = (fn: (blocks: any[]) => void) => {
    const next = cloneJson({ ...config, bindings: blocks });
    if (!Array.isArray(next.bindings)) next.bindings = [];
    fn(next.bindings);
    setConfig(next);
  };
  const addBlock = () => {
    updateBlocks((bs) => {
      bs.push({ context: contextSet.has('Chat') ? 'Chat' : contexts[0]?.name || 'Global', bindings: {} });
    });
  };
  const reload = async () => {
    if (dirty) {
      const ok = await ui.confirm({
        title: '重新载入键位文件？',
        message: '将丢弃当前未保存的修改，重新从磁盘读取 keybindings.json。',
        confirmLabel: '丢弃并重新载入',
        danger: true,
      });
      if (!ok) return;
    }
    void load();
  };
  const save = async () => {
    if (saving || !dirty) return;
    setSaving(true);
    try {
      const res = await keybindingsSave(cloneJson(config));
      setSaving(false);
      ui.toast('已保存键位配置', {
        type: 'success',
        duration: 7000,
        action: {
          label: '撤销',
          onClick: async () => {
            try {
              await ws.rollbackHistory(res.historyId as string);
              await load();
              await ws.refreshBootstrap('auto');
              ui.toast('已回滚键位保存', { type: 'info' });
            } catch (e) {
              ui.toast(`回滚失败：${errorMessage(e)}`, { type: 'error' });
            }
          },
        },
      });
      await ws.refreshBootstrap('auto');
      await load();
    } catch (err) {
      setSaving(false);
      const details = (err as { details?: { validation?: ValidationResult } })?.details;
      if (details?.validation) setValidation(details.validation);
      ui.toast(errorMessage(err), { type: 'error', duration: 6000 });
    }
  };

  const filteredActions = actions.filter((a) => {
    const q = actionQuery.trim().toLowerCase();
    return !q || `${a.id} ${a.description || ''} ${a.default || ''} ${a.category || ''}`.toLowerCase().includes(q);
  });
  const shownActions = filteredActions.slice(0, 80);
  const issues = validation?.issues || [];
  const eCount = validation?.errors?.length ?? 0;
  const wCount = validation?.warnings?.length ?? 0;
  const pathText = shortPath(fileInfo?.filePath || '', ws.workspace?.home);

  return (
    <div className="view-inner kb-view">
      <header className="page-head">
        <div>
          <h1 className="page-title">键位</h1>
          <p className="lede">
            编辑 <code>~/.claude/keybindings.json</code> 重绑交互式终端的键盘快捷键。同一上下文里的同名按键以后出现的为准；把动作设为“解除”可取消默认快捷键。保存后 Claude Code 会自动检测并应用。
          </p>
        </div>
        <div className="page-actions">
          <span className="badge neutral">全局文件 · 写前备份</span>
          <a
            className="link-btn"
            href="https://code.claude.com/docs/en/keybindings"
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              ws.openExternal('https://code.claude.com/docs/en/keybindings');
            }}
          >
            <Icon name="external" size={13} /> 键位官方文档
          </a>
        </div>
      </header>
      <datalist id="kb-actions-datalist">
        {actions.map((a) => (
          <option value={a.id} key={a.id}>
            {truncate(a.description || '', 60)}
          </option>
        ))}
      </datalist>

      {loading ? (
        <div className="panel loading-block">
          <span className="spinner" />正在读取键位配置…
        </div>
      ) : loadError ? (
        <div className="panel" style={{ padding: 20 }}>
          <h2 className="modal-title">无法读取键位配置</h2>
          <p className="lede">{loadError}</p>
          <button type="button" className="btn primary" style={{ marginTop: 10 }} onClick={() => void load()}>
            <Icon name="refresh" size={14} /> 重试
          </button>
        </div>
      ) : (
        <>
          {fileInfo?.parseError ? (
            <div className="panel" style={{ padding: '11px 14px' }}>
              <div className="modal-error" style={{ display: 'block', margin: 0 }}>
                现有文件不是合法 JSON（{fileInfo.parseError}）。保存时会用当前编辑内容替换它，并在替换前备份原文件。
              </div>
            </div>
          ) : null}
          <div className="kb-layout">
            <section className="panel kb-editor" aria-label="键位编辑器">
              <div className="panel-head">
                <div>
                  <h2>
                    <Icon name="keyboard" size={16} /> 上下文与绑定
                  </h2>
                  <span className="hint">
                    {pathText} · {fileInfo?.exists ? '文件已读取' : '文件尚不存在，保存时创建'} ·{' '}
                    <span className={`kb-dirty-flag ${dirty ? '' : 'saved'}`}>{dirty ? '有未保存的修改' : '与磁盘内容一致'}</span>
                  </span>
                </div>
                <div className="kb-actions">
                  <button type="button" className="btn tiny ghost" id="kb-reload" title="放弃修改并重新读取文件" onClick={() => void reload()}>
                    <Icon name="refresh" size={12} /> 重新载入
                  </button>
                  <button type="button" className="btn primary small" id="kb-save" disabled={saving || !dirty} onClick={() => void save()}>
                    {saving ? (
                      <>
                        <span className="spinner" />正在保存…
                      </>
                    ) : dirty ? (
                      <>
                        <Icon name="save" size={14} /> 保存到文件
                      </>
                    ) : (
                      <>
                        <Icon name="check" size={14} /> 已保存
                      </>
                    )}
                  </button>
                </div>
              </div>
              <div className="kb-blocks" id="kb-blocks">
                {blocks.length === 0 ? (
                  <div className="empty-state">
                    <Icon name="keyboard" size={26} />
                    <span>还没有自定义键位。添加一个上下文块，或从默认动作参考中挑选想要重绑的按键。</span>
                  </div>
                ) : (
                  blocks.map((block, bi) => {
                    const ctx = isPlainObject(block) && typeof block.context === 'string' ? block.context : '';
                    const bindings: Record<string, any> = isPlainObject(block?.bindings) ? block.bindings : {};
                    const entries = Object.entries(bindings);
                    const options = contextSet.has(ctx) ? contexts.map((c) => c.name) : [ctx, ...contexts.map((c) => c.name)];
                    return (
                      <article className="kb-block" data-kb-block={bi} key={bi}>
                        <header className="kb-block-head">
                          <label className="inline-field">
                            <span>上下文 context</span>
                            <select
                              className="select mono"
                              data-kb-context={bi}
                              value={ctx}
                              onChange={(e) =>
                                updateBlocks((bs) => {
                                  if (bs[bi]) bs[bi].context = e.target.value;
                                })
                              }
                            >
                              {options.filter(Boolean).map((c) => (
                                <option value={c} key={c}>
                                  {c}
                                  {contextSet.has(c) ? '' : '（未知）'}
                                </option>
                              ))}
                            </select>
                          </label>
                          <span className="hint">{contexts.find((c) => c.name === ctx)?.description || ''}</span>
                          <button
                            type="button"
                            className="icon-btn danger"
                            title="删除整个上下文块"
                            aria-label="删除上下文块"
                            onClick={() =>
                              updateBlocks((bs) => {
                                bs.splice(bi, 1);
                              })
                            }
                          >
                            <Icon name="trash" size={14} />
                          </button>
                        </header>
                        <div className="kb-bindings">
                          {entries.length === 0 ? (
                            <div className="hint" style={{ padding: '4px 0' }}>
                              这个上下文还没有自定义按键。点击下方按钮添加。
                            </div>
                          ) : (
                            entries.map(([k, action], ki) => (
                              <KbRow
                                key={`${bi}.${ki}.${k}`}
                                rowKey={k}
                                action={action as string | null}
                                onRename={(nk) => {
                                  let ok = false;
                                  if (Object.prototype.hasOwnProperty.call(bindings, nk)) {
                                    ui.toast(`按键 "${nk}" 已在此上下文中绑定`, { type: 'error' });
                                    return false;
                                  }
                                  updateBlocks((bs) => {
                                    const b = bs[bi];
                                    if (!b || !isPlainObject(b.bindings)) return;
                                    const rebuilt: Record<string, any> = {};
                                    for (const [ek, ev] of Object.entries(b.bindings)) rebuilt[ek === k ? nk : ek] = ev;
                                    b.bindings = rebuilt;
                                    ok = true;
                                  });
                                  return true || ok;
                                }}
                                onAction={(next) =>
                                  updateBlocks((bs) => {
                                    const b = bs[bi];
                                    if (!b || !isPlainObject(b.bindings)) return;
                                    if (!Object.prototype.hasOwnProperty.call(b.bindings, k)) return;
                                    b.bindings[k] = next;
                                  })
                                }
                                onRemove={() =>
                                  updateBlocks((bs) => {
                                    const b = bs[bi];
                                    if (!b || !isPlainObject(b.bindings)) return;
                                    delete b.bindings[k];
                                  })
                                }
                              />
                            ))
                          )}
                          <div>
                            <button
                              type="button"
                              className="btn tiny ghost"
                              data-kb-add-binding={bi}
                              onClick={() =>
                                updateBlocks((bs) => {
                                  const b = bs[bi];
                                  if (!b) return;
                                  if (!isPlainObject(b.bindings)) b.bindings = {};
                                  b.bindings[''] = '';
                                })
                              }
                            >
                              <Icon name="plus" size={12} /> 添加按键绑定
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
              <div className="kb-add-block-wrap">
                <button type="button" className="btn ghost" id="kb-add-block" onClick={addBlock}>
                  <Icon name="plus" size={14} /> 添加上下文块
                </button>
              </div>
              <details className="detail-fold">
                <summary>JSON 预览</summary>
                <pre className="code-block" dangerouslySetInnerHTML={{ __html: highlightJson(config) }} />
              </details>
            </section>

            <aside className="kb-side">
              <section className="panel issues-panel">
                <div className="panel-head">
                  <h2>
                    <Icon name="signal" size={15} /> 键位校验
                  </h2>
                  <span>
                    {validation ? (
                      <span className={`badge ${eCount ? 'err' : wCount ? 'warn' : 'ok'}`}>
                        {eCount ? `${eCount} 错误` : wCount ? `${wCount} 警告` : '通过'}
                      </span>
                    ) : null}
                  </span>
                </div>
                <div className="panel-body" id="kb-issues">
                  <IssueList issues={issues} compact emptyText="键位配置合法，可以保存。" />
                </div>
              </section>
              <section className="panel kb-syntax">
                <div className="panel-head">
                  <h2>按键语法</h2>
                </div>
                <div className="kb-syntax-body">
                  <div>
                    <strong>修饰键</strong>
                    <div className="chip-row">
                      {catalog.keybindings.modifiers.map((m) => (
                        <span className="chip" key={m}>{m}+</span>
                      ))}
                    </div>
                  </div>
                  <div>
                    <strong>特殊键</strong>
                    <div className="chip-row">
                      {catalog.keybindings.specialKeys.map((k) => (
                        <span className="chip" key={k}>{k}</span>
                      ))}
                    </div>
                  </div>
                  <p>
                    和弦用空格分隔：<code>ctrl+k ctrl+s</code>（依次按下，间隔不超过约 3 秒）。大写字母写作 <code>shift+k</code>。动作可以写内置动作（如 <code>chat:submit</code>）或 <code>command:&lt;命令名&gt;</code>，勾选“解除”会把动作保存为 <code>null</code>。
                  </p>
                </div>
              </section>
              <section className="panel kb-actions-ref">
                <div className="panel-head">
                  <h2>动作参考</h2>
                  <span className="count">{filteredActions.length} 个</span>
                </div>
                <div className="kb-actions-body">
                  <label className="search-box small" style={{ maxWidth: 'none' }}>
                    <Icon name="search" size={14} />
                    <input
                      type="search"
                      id="kb-action-search"
                      placeholder="搜索动作 ID 或说明…"
                      value={actionQuery}
                      autoComplete="off"
                      onChange={(e) => setActionQuery(e.target.value)}
                    />
                  </label>
                  <div className="action-ref-list" id="kb-action-list">
                    {shownActions.length === 0 ? (
                      <div className="empty-list" style={{ padding: 16 }}>没有匹配的动作。</div>
                    ) : (
                      shownActions.map((a) => (
                        <button
                          type="button"
                          className="action-ref-item"
                          key={a.id}
                          title="点击复制动作 ID"
                          onClick={async () => {
                            const ok = await copyText(a.id);
                            ui.toast(ok ? `已复制动作 ID：${a.id}` : `动作 ID：${a.id}`, { type: ok ? 'success' : 'info', duration: 1800 });
                          }}
                        >
                          <span className="action-ref-id">{a.id}</span>
                          <span className="action-ref-meta">
                            {a.default ? <span className="action-ref-default">{a.default}</span> : null}
                            <span>{a.category || ''}</span>
                            <span>{truncate(a.description || '', 64)}</span>
                          </span>
                        </button>
                      ))
                    )}
                    {filteredActions.length > shownActions.length ? (
                      <div className="hint" style={{ padding: '4px 6px' }}>
                        还有 {filteredActions.length - shownActions.length} 个动作，继续输入以缩小结果。
                      </div>
                    ) : null}
                  </div>
                </div>
              </section>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
