import { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { useUI } from '../../contexts/UIContext';
import { errorMessage, mcpRead, mcpSave, validateMcp } from '../../lib/api';
import { cloneJson, highlightJson, isPlainObject, SCOPE_LABELS, shortPath, truncate } from '../../lib/utils';
import type { McpReadResponse, McpScope, ValidationResult } from '../../types';
import { Icon } from '../ui/Icon';
import { IssueList } from '../ui/IssueList';

const TRANSPORT_ORDER = ['stdio', 'http', 'sse', 'ws'] as const;
const TRANSPORT_LABELS: Record<string, string> = { stdio: '本地进程', http: 'HTTP', sse: 'SSE', ws: 'WebSocket' };

function KvEditor({
  field,
  obj,
  onChange,
  keyPlaceholder,
  valuePlaceholder,
  onError,
}: {
  field: 'env' | 'headers';
  obj: unknown;
  onChange: (next: Record<string, string> | undefined) => void;
  keyPlaceholder: string;
  valuePlaceholder: string;
  onError: (msg: string) => void;
}) {
  const [newKey, setNewKey] = useState('');
  const [newVal, setNewVal] = useState('');
  const entries = Object.entries(isPlainObject(obj) ? obj : {});
  const add = () => {
    const k = newKey.trim();
    if (!k) return;
    if (isPlainObject(obj) && Object.prototype.hasOwnProperty.call(obj, k)) {
      onError(`键 "${k}" 已存在`);
      return;
    }
    const next: Record<string, string> = { ...(isPlainObject(obj) ? obj : {}) };
    next[k] = newVal;
    onChange(next);
    setNewKey('');
    setNewVal('');
  };
  const rename = (oldKey: string, raw: string, input: HTMLInputElement) => {
    const nk = raw.trim();
    if (!nk) {
      onError('键不能为空');
      input.value = oldKey;
      return;
    }
    if (nk === oldKey) return;
    if (isPlainObject(obj) && Object.prototype.hasOwnProperty.call(obj, nk)) {
      onError(`键 "${nk}" 已存在`);
      input.value = oldKey;
      return;
    }
    const rebuilt: Record<string, string> = {};
    for (const [k, v] of Object.entries(isPlainObject(obj) ? obj : {})) rebuilt[k === oldKey ? nk : k] = v as string;
    onChange(rebuilt);
  };
  return (
    <>
      <div className="kv-list-editor">
        {entries.map(([k, v]) => (
          <div className="kv-row-editor" key={k}>
            <input
              className="input mono"
              defaultValue={k}
              placeholder={keyPlaceholder}
              aria-label="键"
              autoComplete="off"
              spellCheck={false}
              onBlur={(e) => rename(k, e.target.value, e.target)}
            />
            <input
              className="input mono"
              value={typeof v === 'string' ? v : JSON.stringify(v)}
              placeholder={valuePlaceholder}
              aria-label="值"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                const next: Record<string, string> = { ...(isPlainObject(obj) ? obj : {}) } as Record<string, string>;
                next[k] = e.target.value;
                onChange(next);
              }}
            />
            <button
              type="button"
              className="icon-btn danger"
              aria-label={`移除 ${k}`}
              onClick={() => {
                const next: Record<string, string> = { ...(isPlainObject(obj) ? obj : {}) } as Record<string, string>;
                delete next[k];
                onChange(Object.keys(next).length ? next : undefined);
              }}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        ))}
      </div>
      <div className="kv-row-editor" style={{ marginTop: 5 }}>
        <input
          className="input mono"
          placeholder={keyPlaceholder}
          value={newKey}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setNewKey(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <input
          className="input mono"
          placeholder={valuePlaceholder}
          value={newVal}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setNewVal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <button type="button" className="icon-btn" title="添加一项" aria-label="添加一项" onClick={add}>
          <Icon name="plus" size={15} />
        </button>
      </div>
    </>
  );
}

export function McpView() {
  const ws = useWorkspace();
  const ui = useUI();
  const catalog = ws.catalog;
  const fieldsCatalog = catalog?.mcpFields;
  const scopeOrder = useMemo(
    () => (fieldsCatalog?.scopes || []).map((s) => s.id).filter((s): s is McpScope => ['project', 'user', 'local'].includes(s)),
    [fieldsCatalog],
  );
  const [scope, setScope] = useState<McpScope>('project');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fileInfo, setFileInfo] = useState<McpReadResponse | null>(null);
  const [config, setConfig] = useState<{ mcpServers: Record<string, any> }>({ mcpServers: {} });
  const [original, setOriginal] = useState('{"mcpServers":{}}');
  const [selected, setSelected] = useState<string | null>(null);
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [argNew, setArgNew] = useState('');
  const [nameDraft, setNameDraft] = useState('');
  const seqRef = useRef(0);
  const rowSeq = useRef(0);

  const dirty = JSON.stringify(config) !== original;
  const servers: Record<string, any> = isPlainObject(config.mcpServers) ? config.mcpServers : {};
  const serverNames = Object.keys(servers);
  const srv = selected && isPlainObject(servers[selected]) ? (servers[selected] as Record<string, any>) : null;

  const load = async (targetScope: McpScope) => {
    const mySeq = ++seqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await mcpRead(targetScope);
      if (mySeq !== seqRef.current) return;
      const next = isPlainObject(res.config) ? cloneJson(res.config) : { mcpServers: {} };
      if (!isPlainObject(next.mcpServers)) next.mcpServers = {};
      setScope(targetScope);
      setFileInfo(res);
      setConfig(next as any);
      setOriginal(JSON.stringify(next));
      setValidation(res.validation);
      const names = Object.keys(next.mcpServers).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const first = names[0] || null;
      setSelected(first);
      setNameDraft(first || '');
    } catch (err) {
      if (mySeq !== seqRef.current) return;
      setLoadError(errorMessage(err));
    }
    setLoading(false);
  };

  useEffect(() => {
    void load('project');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (loading || !fileInfo) return;
    if (JSON.stringify(config) === original) return;
    const seq = ++rowSeq.current;
    const timer = window.setTimeout(async () => {
      try {
        const res = await validateMcp(cloneJson(config));
        if (seq === rowSeq.current) setValidation(res);
      } catch (err) {
        if (seq === rowSeq.current) {
          const issue = {
            severity: 'error' as const,
            code: 'VALIDATE_FAILED',
            path: '',
            message: `无法校验：${errorMessage(err)}`,
          };
          setValidation({ ok: false, issues: [issue], errors: [issue], warnings: [], infos: [], byPath: {}, stats: { errors: 1, warnings: 0, infos: 0 } });
        }
      }
    }, 260);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, loading, fileInfo, original]);

  if (!catalog || !fieldsCatalog) return null;
  const scopeMeta = Object.fromEntries(fieldsCatalog.scopes.map((s) => [s.id, s]));
  const scopeNote = () => {
    if (scope === 'project') return '项目共享：写入项目根目录 .mcp.json，可提交给团队；首次使用需要成员在 Claude Code 中批准。';
    if (scope === 'user') return '用户全局：写入 ~/.claude.json 顶层 mcpServers，在所有项目中生效且仅自己可见。';
    return '项目本地：写入 ~/.claude.json 中 projects[当前项目].mcpServers，仅当前项目生效；优先级最高。';
  };
  const serverIssues = (name: string) => (validation?.issues || []).filter((i) => i.path === `mcpServers.${name}` || i.path.startsWith(`mcpServers.${name}.`));
  const updateConfig = (fn: (next: { mcpServers: Record<string, any> }) => void) => {
    const next = cloneJson(config);
    if (!isPlainObject(next.mcpServers)) next.mcpServers = {};
    fn(next);
    setConfig(next);
  };
  const updateServer = (fn: (s: Record<string, any>) => void) => {
    if (!selected) return;
    updateConfig((next) => {
      const s = next.mcpServers[selected];
      if (!isPlainObject(s)) return;
      fn(s);
    });
  };
  const addServer = () => {
    if (fileInfo?.targetCorrupt) return;
    let i = 1;
    while (Object.prototype.hasOwnProperty.call(servers, `server-${i}`)) i++;
    const name = `server-${i}`;
    updateConfig((next) => {
      if (!isPlainObject(next.mcpServers)) next.mcpServers = {};
      next.mcpServers[name] = { type: 'stdio', command: '' };
    });
    setSelected(name);
    setNameDraft(name);
  };
  const deleteServer = async () => {
    if (!selected || !servers[selected]) return;
    const ok = await ui.confirm({
      title: '删除 MCP 服务器？',
      message: `将删除服务器 "${selected}" 的配置。保存到文件前不会影响磁盘。`,
      confirmLabel: '删除',
      danger: true,
    });
    if (!ok) return;
    const removed = selected;
    updateConfig((next) => {
      delete next.mcpServers[removed];
    });
    const names = Object.keys(servers).filter((n) => n !== removed);
    const first = names[0] || null;
    setSelected(first);
    setNameDraft(first || '');
  };
  const commitRename = (raw: string, input: HTMLInputElement) => {
    const newName = raw.trim();
    if (!selected) return;
    if (!newName) {
      ui.toast('服务器名称不能为空', { type: 'error' });
      input.value = selected;
      return;
    }
    if (newName === selected) {
      input.value = newName;
      return;
    }
    if (Object.prototype.hasOwnProperty.call(servers, newName)) {
      ui.toast(`已存在名为 "${newName}" 的服务器`, { type: 'error' });
      input.value = selected;
      return;
    }
    const oldName = selected;
    updateConfig((next) => {
      const rebuilt: Record<string, any> = {};
      for (const [k, v] of Object.entries(next.mcpServers)) rebuilt[k === oldName ? newName : k] = v;
      next.mcpServers = rebuilt;
    });
    setSelected(newName);
    setNameDraft(newName);
  };
  const switchScope = async (next: McpScope) => {
    if (next === scope) return;
    if (dirty) {
      const ok = await ui.confirm({
        title: '切换 MCP 作用域？',
        message: `切换到「${scopeMeta[next]?.label || next}」会丢弃当前未保存的修改。`,
        confirmLabel: '丢弃并切换',
        danger: true,
      });
      if (!ok) return;
    }
    void load(next);
  };
  const handleSave = async () => {
    if (saving || fileInfo?.targetCorrupt || !dirty) return;
    setSaving(true);
    try {
      const res = await mcpSave(scope, cloneJson(config));
      setSaving(false);
      ui.toast(`已保存 MCP 配置（${scopeMeta[scope]?.label || scope}）`, {
        type: 'success',
        duration: 7000,
        action: {
          label: '撤销',
          onClick: async () => {
            try {
              await ws.rollbackHistory(res.historyId as string);
              await load(scope);
              ui.toast('已回滚 MCP 保存', { type: 'info' });
            } catch (e) {
              ui.toast(`回滚失败：${errorMessage(e)}`, { type: 'error' });
            }
          },
        },
      });
      await ws.refreshBootstrap('auto');
      await load(scope);
    } catch (err) {
      setSaving(false);
      const details = (err as { details?: { validation?: ValidationResult } })?.details;
      if (details?.validation) setValidation(details.validation);
      ui.toast(errorMessage(err), { type: 'error', duration: 6000 });
    }
  };

  const selectedType = srv
    ? typeof srv.type === 'string' && (TRANSPORT_ORDER as readonly string[]).includes(srv.type)
      ? srv.type
      : srv.command
        ? 'stdio'
        : srv.url
          ? 'http'
          : 'stdio'
    : 'stdio';
  const transport = fieldsCatalog.transports.find((t) => t.id === selectedType) || fieldsCatalog.transports[0];
  const setServerField = (field: string, value: unknown) => {
    updateServer((s) => {
      if (value === undefined || value === '') delete s[field];
      else s[field] = value;
    });
  };
  const setOauthField = (field: string, raw: string) => {
    updateServer((s) => {
      if (!isPlainObject(s.oauth)) s.oauth = {};
      if (field === 'callbackPort') {
        if (raw === '') delete s.oauth.callbackPort;
        else {
          const n = Number(raw);
          if (Number.isFinite(n)) s.oauth.callbackPort = n;
        }
      } else if (raw === '') delete s.oauth[field];
      else s.oauth[field] = raw;
      if (Object.keys(s.oauth).length === 0) delete s.oauth;
    });
  };

  const issues = validation?.issues || [];
  const eCount = validation?.errors?.length ?? 0;
  const wCount = validation?.warnings?.length ?? 0;
  const blocked = Boolean(fileInfo?.targetCorrupt);

  return (
    <div className="view-inner mcp-view">
      <header className="page-head">
        <div>
          <h1 className="page-title">MCP 服务</h1>
          <p className="lede">
            可视化编辑 MCP 服务器配置：本地 stdio 进程与远程 HTTP / SSE / WebSocket 传输，支持请求头、动态认证命令、OAuth 与超时。MCP 文件独立于配置方案直接写入，保存前自动备份并记录历史。
          </p>
        </div>
        <div className="page-actions">
          <span className="badge neutral">独立文件 · 写前备份</span>
          <a
            className="link-btn"
            href={fieldsCatalog.docsUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              ws.openExternal(fieldsCatalog.docsUrl);
            }}
          >
            <Icon name="external" size={13} /> MCP 官方文档
          </a>
        </div>
      </header>

      <div className="mcp-scope-bar panel">
        <div className="seg" role="tablist" aria-label="MCP 作用域">
          {scopeOrder.map((s) => (
            <button type="button" key={s} className={`seg-btn ${s === scope ? 'active' : ''}`} data-mcp-scope={s} onClick={() => void switchScope(s)}>
              {scopeMeta[s]?.label || s}
            </button>
          ))}
        </div>
        <div className="mcp-file-meta">
          <span className="mcp-file-path">
            {shortPath(fileInfo?.filePath || '', ws.workspace?.home) || '加载中…'}
            {fileInfo?.note ? ` · ${fileInfo.note}` : ''}
          </span>
          <span className="mcp-file-note">{scopeNote()}</span>
        </div>
      </div>

      {loading ? (
        <div className="panel loading-block">
          <span className="spinner" />正在读取 MCP 配置…
        </div>
      ) : loadError ? (
        <div className="panel fatal-card" style={{ maxWidth: 'none' }}>
          <h1>无法读取 MCP 配置</h1>
          <p>{loadError}</p>
          <div style={{ marginTop: 12 }}>
            <button type="button" className="btn primary" onClick={() => void load(scope)}>
              <Icon name="refresh" size={14} /> 重试
            </button>
          </div>
        </div>
      ) : (
        <>
          {fileInfo?.targetCorrupt || fileInfo?.parseError ? (
            <div className="panel" style={{ padding: '11px 14px' }}>
              <div className="modal-error" style={{ display: 'block', margin: 0 }}>
                {fileInfo?.targetCorrupt
                  ? `目标文件不是合法的 JSON 对象（${fileInfo.parseError || '解析失败'}），无法安全合并保存。请先修复文件；CCCT 不会覆盖包含账号与项目状态的 ~/.claude.json。`
                  : `现有文件不是合法 JSON（${fileInfo?.parseError}）。保存时会用当前编辑内容替换它，并在替换前备份原文件。`}
              </div>
            </div>
          ) : null}
          <div className="mcp-layout">
            <aside className="panel mcp-list-panel" aria-label="MCP 服务器列表">
              <div className="panel-head">
                <h2>
                  服务器 <span className="count">{serverNames.length} 个服务器</span>
                </h2>
                <button type="button" className="btn tiny primary" data-mcp-add disabled={blocked} onClick={addServer}>
                  <Icon name="plus" size={12} /> 添加
                </button>
              </div>
              <div id="mcp-server-list" className="mcp-server-list">
                {serverNames.length === 0 ? (
                  <div className="empty-state">
                    <Icon name="plug" size={22} />
                    <span>
                      这个作用域还没有 MCP 服务器。
                      <br />
                      点击右上角「添加」创建第一个。
                    </span>
                  </div>
                ) : (
                  serverNames.map((name) => {
                    const s = servers[name];
                    const type = isPlainObject(s) && typeof s.type === 'string' ? s.type : isPlainObject(s) && s.command ? 'stdio' : '?';
                    const sub = !isPlainObject(s) ? '配置不是对象' : type === 'stdio' ? s.command || '（未填写命令）' : s.url || '（未填写 URL）';
                    const errs = serverIssues(name).filter((i) => i.severity === 'error').length;
                    return (
                      <button
                        type="button"
                        key={name}
                        className={`mcp-server-btn ${name === selected ? 'active' : ''}`}
                        data-mcp-server={name}
                        onClick={() => {
                          setSelected(name);
                          setNameDraft(name);
                        }}
                      >
                        <span className="mcp-srv-top">
                          <span className="mcp-srv-name">{name}</span>
                          <span className={`transport-tag ${type}`}>{type}</span>
                        </span>
                        <span className="mcp-srv-sub">{truncate(sub, 44)}</span>
                        {errs ? <span className="mcp-srv-err-dot" title="存在校验错误" /> : null}
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            <section className="panel mcp-detail-panel" aria-label="服务器编辑">
              <div id="mcp-detail">
                {serverNames.length === 0 ? (
                  <div className="hook-empty" style={{ padding: '36px 20px' }}>
                    <Icon name="plug" size={28} />
                    <span>
                      还没有可编辑的服务器。
                      <br />
                      添加一个本地 stdio 进程，或连接远程 HTTP / SSE / WebSocket MCP 服务。
                    </span>
                    <button type="button" className="btn primary" data-mcp-add disabled={blocked} onClick={addServer}>
                      <Icon name="plus" size={14} /> 添加服务器
                    </button>
                  </div>
                ) : !srv ? (
                  <>
                    <div className="mcp-detail-head">
                      <h2>
                        <code>{selected}</code>
                      </h2>
                      <button type="button" className="btn tiny ghost danger" onClick={() => void deleteServer()}>
                        <Icon name="trash" size={13} /> 删除
                      </button>
                    </div>
                    <div className="mcp-detail-body">
                      <div className="modal-error" style={{ display: 'block' }}>
                        该服务器的配置不是 JSON 对象，无法编辑。删除后重新添加，或在 JSON 预览中修复。
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="mcp-detail-head">
                      <h2>
                        <code>{selected}</code> <span className={`transport-tag ${selectedType}`}>{selectedType}</span>
                      </h2>
                      <button type="button" className="btn tiny ghost danger" data-mcp-delete onClick={() => void deleteServer()}>
                        <Icon name="trash" size={13} /> 删除服务器
                      </button>
                    </div>
                    <div className="mcp-detail-body">
                      <div className="form-grid">
                        <label className="field">
                          <span className="field-label">服务器名称</span>
                          <input
                            className="input mono"
                            id="mcp-name"
                            value={nameDraft}
                            autoComplete="off"
                            spellCheck={false}
                            onChange={(e) => setNameDraft(e.target.value)}
                            onBlur={(e) => commitRename(e.target.value, e.target)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                e.currentTarget.blur();
                              }
                            }}
                          />
                          <span className="field-help">保存在 mcpServers 的键名；回车或失焦后生效。</span>
                        </label>
                        <label className="field">
                          <span className="field-label">
                            传输类型 <code>type</code>
                          </span>
                          <select
                            className="select mono"
                            id="mcp-type"
                            value={selectedType}
                            onChange={(e) => {
                              const newType = e.target.value;
                              updateConfig((next) => {
                                const old = next.mcpServers[selected!];
                                const replaced: Record<string, any> = { type: newType };
                                if (newType === 'stdio') {
                                  if (old.command !== undefined) replaced.command = old.command;
                                  if (Array.isArray(old.args)) replaced.args = cloneJson(old.args);
                                  if (isPlainObject(old.env)) replaced.env = cloneJson(old.env);
                                } else {
                                  if (old.url !== undefined) replaced.url = old.url;
                                  for (const k of ['headers', 'headersHelper', 'timeout', 'alwaysLoad']) {
                                    if (old[k] !== undefined) replaced[k] = cloneJson(old[k]);
                                  }
                                  if (newType !== 'ws' && isPlainObject(old.oauth)) replaced.oauth = cloneJson(old.oauth);
                                }
                                next.mcpServers[selected!] = replaced;
                              });
                            }}
                          >
                            {TRANSPORT_ORDER.map((t) => (
                              <option value={t} key={t}>
                                {t} · {TRANSPORT_LABELS[t]}
                              </option>
                            ))}
                          </select>
                          <span className="field-help">{transport?.description}</span>
                        </label>
                      </div>

                      {selectedType === 'stdio' ? (
                        <div className="form-grid" style={{ marginTop: 13 }}>
                          <label className="field span-2">
                            <span className="field-label">
                              启动命令 <code>command</code> <span className="req">*</span>
                            </span>
                            <input
                              className="input mono"
                              data-mcp-field="command"
                              value={srv.command ?? ''}
                              placeholder="npx、uvx 或可执行文件绝对路径"
                              autoComplete="off"
                              spellCheck={false}
                              onChange={(e) => setServerField('command', e.target.value)}
                            />
                          </label>
                          <div className="field span-2">
                            <div className="subhead">
                              <span>
                                参数 <code>args</code>
                              </span>
                              <span className="hint">按顺序逐个传递</span>
                            </div>
                            <div className="tag-list">
                              {(Array.isArray(srv.args) ? srv.args : []).map((a: string, i: number) => (
                                <div className="tag-item" key={i}>
                                  <input
                                    className="input mono"
                                    value={a}
                                    placeholder="参数"
                                    onChange={(e) =>
                                      updateServer((s) => {
                                        const arr = Array.isArray(s.args) ? [...s.args] : [];
                                        arr[i] = e.target.value;
                                        s.args = arr;
                                      })
                                    }
                                  />
                                  <button
                                    type="button"
                                    className="icon-btn danger"
                                    aria-label="移除参数"
                                    onClick={() =>
                                      updateServer((s) => {
                                        const arr = Array.isArray(s.args) ? [...s.args] : [];
                                        arr.splice(i, 1);
                                        if (arr.length) s.args = arr;
                                        else delete s.args;
                                      })
                                    }
                                  >
                                    <Icon name="x" size={14} />
                                  </button>
                                </div>
                              ))}
                            </div>
                            <div className="tag-add" style={{ marginTop: 5 }}>
                              <input
                                className="input mono"
                                placeholder="-y 或 airtable-mcp-server"
                                value={argNew}
                                onChange={(e) => setArgNew(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    if (!argNew.trim()) return;
                                    updateServer((s) => {
                                      const arr = Array.isArray(s.args) ? [...s.args] : [];
                                      arr.push(argNew);
                                      s.args = arr;
                                    });
                                    setArgNew('');
                                  }
                                }}
                              />
                              <button
                                type="button"
                                className="btn tiny ghost"
                                data-mcp-arg-add
                                onClick={() => {
                                  if (!argNew.trim()) return;
                                  updateServer((s) => {
                                    const arr = Array.isArray(s.args) ? [...s.args] : [];
                                    arr.push(argNew);
                                    s.args = arr;
                                  });
                                  setArgNew('');
                                }}
                              >
                                <Icon name="plus" size={12} /> 添加参数
                              </button>
                            </div>
                          </div>
                          <div className="field span-2">
                            <div className="subhead">
                              <span>
                                环境变量 <code>env</code>
                              </span>
                              <span className="hint">值支持 {'${VAR}'} 与 {'${VAR:-default}'} 展开</span>
                            </div>
                            <KvEditor
                              field="env"
                              obj={srv.env}
                              keyPlaceholder="AIRTABLE_API_KEY"
                              valuePlaceholder="${AIRTABLE_API_KEY}"
                              onError={(m) => ui.toast(m, { type: 'error' })}
                              onChange={(next) => setServerField('env', next)}
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="form-grid" style={{ marginTop: 13 }}>
                          <label className="field span-2">
                            <span className="field-label">
                              服务器 URL <code>url</code> <span className="req">*</span>
                            </span>
                            <input
                              className="input mono"
                              data-mcp-field="url"
                              value={srv.url ?? ''}
                              placeholder={selectedType === 'ws' ? 'wss://mcp.example.com/socket' : 'https://mcp.example.com/mcp'}
                              autoComplete="off"
                              spellCheck={false}
                              onChange={(e) => setServerField('url', e.target.value)}
                            />
                          </label>
                          <div className="field span-2">
                            <div className="subhead">
                              <span>
                                HTTP 请求头 <code>headers</code>
                              </span>
                              <span className="hint">值支持 $VAR 插值（需在下方声明允许的变量）</span>
                            </div>
                            <KvEditor
                              field="headers"
                              obj={srv.headers}
                              keyPlaceholder="Authorization"
                              valuePlaceholder="Bearer ${TOKEN}"
                              onError={(m) => ui.toast(m, { type: 'error' })}
                              onChange={(next) => setServerField('headers', next)}
                            />
                          </div>
                          <label className="field">
                            <span className="field-label">
                              动态请求头命令 <code>headersHelper</code>
                            </span>
                            <input
                              className="input mono"
                              data-mcp-field="headersHelper"
                              value={srv.headersHelper ?? ''}
                              placeholder="/opt/bin/get-mcp-auth-headers.sh"
                              autoComplete="off"
                              spellCheck={false}
                              onChange={(e) => setServerField('headersHelper', e.target.value)}
                            />
                            <span className="field-help">连接时运行，输出 JSON 对象并合并进请求头；留空表示不使用。</span>
                          </label>
                          <label className="field">
                            <span className="field-label">
                              工具执行超时（毫秒）<code>timeout</code>
                            </span>
                            <input
                              className="input"
                              type="number"
                              data-mcp-num="timeout"
                              value={srv.timeout ?? ''}
                              min={1000}
                              step={1000}
                              placeholder="≥ 1000，如 600000"
                              onChange={(e) => {
                                if (e.target.value === '') setServerField('timeout', undefined);
                                else {
                                  const n = Number(e.target.value);
                                  if (Number.isFinite(n)) setServerField('timeout', n);
                                }
                              }}
                            />
                            <span className="field-help">覆盖 MCP_TOOL_TIMEOUT；小于 1000 不合法。</span>
                          </label>
                          <div className="field span-2">
                            <div className="switch-row" style={{ border: 'none', padding: '3px 0' }}>
                              <div className="switch-row-info">
                                <div className="switch-row-title">
                                  始终加载该服务器的工具 <code>alwaysLoad</code>
                                </div>
                                <div className="switch-row-desc">跳过工具搜索的延迟加载，让所有工具从一开始就出现在上下文中。</div>
                              </div>
                              <label className="switch">
                                <input
                                  type="checkbox"
                                  checked={srv.alwaysLoad === true}
                                  onChange={(e) => setServerField('alwaysLoad', e.target.checked ? true : undefined)}
                                />
                                <span className="track" />
                              </label>
                            </div>
                          </div>
                          {selectedType !== 'ws' ? (
                            <div className="field span-2">
                              <div className="subhead">
                                <span>
                                  OAuth 预配置 <code>oauth</code>
                                </span>
                                <span className="hint">留空由 Claude Code 自动发现；客户端密钥不会保存在配置文件中</span>
                              </div>
                              <div className="oauth-fields">
                                <label className="field">
                                  <span className="field-label">Client ID</span>
                                  <input
                                    className="input mono"
                                    value={srv.oauth?.clientId ?? ''}
                                    placeholder="可选；不支持动态客户端注册时填写"
                                    onChange={(e) => setOauthField('clientId', e.target.value)}
                                  />
                                </label>
                                <label className="field">
                                  <span className="field-label">
                                    回调端口 <code>callbackPort</code>
                                  </span>
                                  <input
                                    className="input"
                                    type="number"
                                    min={1}
                                    max={65535}
                                    value={srv.oauth?.callbackPort ?? ''}
                                    placeholder="如 8080"
                                    onChange={(e) => setOauthField('callbackPort', e.target.value)}
                                  />
                                </label>
                                <label className="field span-2">
                                  <span className="field-label">
                                    授权服务器元数据 URL <code>authServerMetadataUrl</code>
                                  </span>
                                  <input
                                    className="input mono"
                                    value={srv.oauth?.authServerMetadataUrl ?? ''}
                                    placeholder="https://auth.example.com/.well-known/openid-configuration"
                                    onChange={(e) => setOauthField('authServerMetadataUrl', e.target.value)}
                                  />
                                </label>
                                <label className="field span-2">
                                  <span className="field-label">
                                    限定 Scopes <code>scopes</code>
                                  </span>
                                  <input
                                    className="input mono"
                                    value={srv.oauth?.scopes ?? ''}
                                    placeholder="channels:read chat:write（空格分隔）"
                                    onChange={(e) => setOauthField('scopes', e.target.value)}
                                  />
                                </label>
                              </div>
                            </div>
                          ) : (
                            <div className="field span-2">
                              <div className="section-note">
                                WebSocket 传输仅支持通过 <code>headers</code> 或 <code>headersHelper</code> 认证，不支持 OAuth 配置。
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </section>

            <aside className="panel mcp-side" aria-label="校验与保存">
              <div className="mcp-side-section">
                <div className="mcp-side-title">
                  <span>实时校验</span>
                  <span>
                    {validation ? (
                      <span className={`badge ${eCount ? 'err' : wCount ? 'warn' : 'ok'}`}>
                        {eCount ? `${eCount} 错误` : wCount ? `${wCount} 警告` : '通过'}
                      </span>
                    ) : null}
                  </span>
                </div>
                <div id="mcp-issues">
                  <IssueList issues={issues} compact emptyText="配置合法，可以保存。" />
                </div>
              </div>
              <div className="mcp-side-section" style={{ flex: 1 }}>
                <div className="mcp-side-title">
                  <span>JSON 预览</span>
                  <span className="hint">{scope === 'project' ? '.mcp.json' : '~/.claude.json 片段'}</span>
                </div>
                <pre className="code-block mcp-json" id="mcp-json" dangerouslySetInnerHTML={{ __html: highlightJson(config) }} />
              </div>
              <div className="mcp-save-bar">
                <button
                  type="button"
                  className="btn primary"
                  id="mcp-save"
                  disabled={saving || blocked || !dirty}
                  onClick={() => void handleSave()}
                >
                  {saving ? (
                    <>
                      <span className="spinner" />
                      正在保存…
                    </>
                  ) : blocked ? (
                    '目标文件损坏，无法保存'
                  ) : dirty ? (
                    <>
                      <Icon name="save" size={14} /> 保存到文件
                    </>
                  ) : (
                    <>
                      <Icon name="check" size={14} /> 没有未保存的修改
                    </>
                  )}
                </button>
                <span className="hint" id="mcp-dirty-label">
                  {fileInfo?.targetCorrupt ? '请先修复目标文件' : dirty ? '有未保存的修改' : '与磁盘内容一致'}
                </span>
              </div>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
