import { useEffect, useRef, useState } from 'react';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { cloneJson, focusSetting, highlightJson, isPlainObject, truncate } from '../../lib/utils';
import type { HookEventMeta, Issue } from '../../types';
import { Icon } from '../ui/Icon';
import { IssueList } from '../ui/IssueList';
import { JsonEditor } from '../ui/JsonEditor';

const TYPE_LABELS: Record<string, string> = {
  command: 'Shell 命令',
  http: 'HTTP 端点',
  mcp_tool: 'MCP 工具',
  prompt: 'LLM 提示',
  agent: '子代理验证',
};
const TYPE_HINTS: Record<string, string> = {
  command: '运行 shell 命令；stdin 收到事件 JSON，通过退出码与 stdout 返回结果。',
  http: '把事件 JSON POST 到 URL；响应体使用与命令 Hook 相同的 JSON 输出格式。',
  mcp_tool: '调用已配置 MCP 服务器上的工具，返回内容需包含 JSON 输出对象。',
  prompt: '单轮模型判定，返回 { ok, reason }；可用 $ARGUMENTS 引用输入 JSON。',
  agent: '启动可调用工具的验证子代理（实验性），用 $ARGUMENTS 引用输入 JSON。',
};
const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied']);

interface FieldSpec {
  name: string;
  label: string;
  kind: 'text' | 'textarea' | 'bool' | 'select' | 'num' | 'comma' | 'json';
  required?: boolean;
  span?: boolean;
  placeholder?: string;
  help?: string;
  rows?: number;
  enum?: string[];
}

function mainFields(type: string): FieldSpec[] {
  if (type === 'command') {
    return [
      {
        name: 'command',
        label: '命令',
        kind: 'textarea',
        required: true,
        span: true,
        placeholder: "echo 'hook' >> ~/.claude/hook.log",
        help: 'shell 形式交给 sh/bash 执行；设置 args 后改为 exec 形式直接启动可执行文件。',
      },
    ];
  }
  if (type === 'http') {
    return [
      { name: 'url', label: 'URL', kind: 'text', required: true, span: true, placeholder: 'https://hooks.example.com/pre-tool-use', help: '事件 JSON 会作为 POST 请求体发送。' },
      { name: 'headers', label: '请求头（JSON 对象）', kind: 'json', span: true, placeholder: '{ "Authorization": "Bearer $TOKEN" }', rows: 2 },
    ];
  }
  if (type === 'mcp_tool') {
    return [
      { name: 'server', label: 'MCP 服务器名', kind: 'text', required: true, placeholder: 'my_server 或 plugin:plugin-name:server' },
      { name: 'tool', label: '工具名', kind: 'text', required: true, placeholder: 'security_scan' },
      { name: 'input', label: '工具参数（JSON 对象）', kind: 'json', span: true, placeholder: '{ "file_path": "${tool_input.file_path}" }', rows: 2 },
    ];
  }
  if (type === 'prompt' || type === 'agent') {
    return [
      { name: 'prompt', label: '提示词', kind: 'textarea', required: true, span: true, placeholder: 'Evaluate if Claude should stop: $ARGUMENTS. Check if all tasks are complete.', help: '模型需返回 { "ok": true|false, "reason": "..." }。' },
      { name: 'model', label: '模型（可选）', kind: 'text', placeholder: '留空使用后台快速模型，如 sonnet / haiku' },
    ];
  }
  return [];
}

function advancedFields(type: string, eventName: string): FieldSpec[] {
  const fields: FieldSpec[] = [];
  if (type === 'command') {
    fields.push({ name: 'args', label: '参数列表（exec 形式，逗号分隔）', kind: 'comma', placeholder: '-y, prettier, --write', help: '设置后 command 作为可执行文件启动，不经过 shell。' });
    fields.push({ name: 'async', label: '后台异步运行 async', kind: 'bool', help: '不阻塞主流程；Interrupt 事件忽略此项。' });
    fields.push({ name: 'asyncRewake', label: '退出码 2 时唤醒 Claude asyncRewake', kind: 'bool', help: '后台运行，失败时把 stderr 反馈给 Claude。' });
    fields.push({ name: 'shell', label: 'Shell', kind: 'select', enum: ['bash', 'powershell'] });
    fields.push({ name: 'onFailure', label: '失败时动作 onFailure', kind: 'select', enum: ['continue', 'block'] });
  } else if (type === 'http') {
    fields.push({ name: 'allowedEnvVars', label: '允许插值的环境变量（逗号分隔）', kind: 'comma', placeholder: 'TOKEN, API_KEY' });
    fields.push({ name: 'onFailure', label: '失败时动作 onFailure', kind: 'select', enum: ['continue', 'block'] });
  } else if (type === 'mcp_tool') {
    fields.push({ name: 'onFailure', label: '失败时动作 onFailure', kind: 'select', enum: ['continue', 'block'] });
  } else if (type === 'prompt') {
    fields.push({ name: 'continueOnBlock', label: '拒绝后继续对话 continueOnBlock', kind: 'bool', help: 'ok:false 时把原因反馈给 Claude 并继续本轮。' });
  }
  fields.push({
    name: 'if',
    label: '条件过滤 if',
    kind: 'text',
    placeholder: 'Bash(git *) 或 Edit(*.ts)',
    help: `权限规则格式，仅对工具相关事件求值。${TOOL_EVENTS.has(eventName) ? '' : ' 此事件不是工具事件，设置 if 会让该 Hook 永远不运行。'}`,
  });
  fields.push({ name: 'timeout', label: '超时（秒）', kind: 'num', placeholder: type === 'prompt' ? '30' : type === 'agent' ? '60' : '600' });
  fields.push({ name: 'statusMessage', label: '运行中的提示文字 statusMessage', kind: 'text', placeholder: '例如：检查命令安全性…' });
  return fields;
}

function CommaInput({ value, onCommit, placeholder }: { value: unknown; onCommit: (arr: string[] | undefined) => void; placeholder?: string }) {
  const toText = (v: unknown) => (Array.isArray(v) ? v.join(', ') : typeof v === 'string' ? v : '');
  const [text, setText] = useState(toText(value));
  const valueKey = JSON.stringify(value);
  const lastKey = useRef(valueKey);
  useEffect(() => {
    if (valueKey !== lastKey.current) {
      lastKey.current = valueKey;
      setText(toText(value));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valueKey]);
  return (
    <input
      className="input mono"
      value={text}
      placeholder={placeholder || ''}
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => {
        setText(e.target.value);
        const arr = e.target.value.split(',').map((s) => s.trim()).filter(Boolean);
        lastKey.current = JSON.stringify(arr.length ? arr : undefined);
        onCommit(arr.length ? arr : undefined);
      }}
    />
  );
}

function HandlerField({
  spec,
  handler,
  onValue,
}: {
  spec: FieldSpec;
  handler: Record<string, any>;
  onValue: (name: string, value: unknown) => void;
}) {
  const value = handler[spec.name];
  const label = (
    <span className="field-label">
      {spec.label}
      {spec.required ? <span className="req"> *</span> : null}
    </span>
  );
  const help = spec.help ? <span className="field-help">{spec.help}</span> : null;
  const span = spec.span ? ' span-2' : '';
  if (spec.kind === 'bool') {
    return (
      <div className={`field${span}`}>
        <div className="switch-row" style={{ border: 'none', padding: '2px 0' }}>
          <div className="switch-row-info">
            <div className="switch-row-title">{label}</div>
            {spec.help ? <div className="switch-row-desc">{spec.help}</div> : null}
          </div>
          <label className="switch">
            <input type="checkbox" checked={value === true} onChange={(e) => onValue(spec.name, e.target.checked)} />
            <span className="track" />
          </label>
        </div>
      </div>
    );
  }
  if (spec.kind === 'select') {
    return (
      <label className={`field${span}`}>
        {label}
        <select className="select" value={typeof value === 'string' ? value : ''} onChange={(e) => onValue(spec.name, e.target.value === '' ? undefined : e.target.value)}>
          <option value="">未设置</option>
          {(spec.enum || []).map((v) => (
            <option value={v} key={v}>{v}</option>
          ))}
        </select>
        {help}
      </label>
    );
  }
  if (spec.kind === 'num') {
    return (
      <label className={`field${span}`}>
        {label}
        <input
          className="input"
          type="number"
          step="any"
          value={value ?? ''}
          placeholder={spec.placeholder || ''}
          onChange={(e) => {
            if (e.target.value === '') onValue(spec.name, undefined);
            else {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) onValue(spec.name, n);
            }
          }}
        />
        {help}
      </label>
    );
  }
  if (spec.kind === 'comma') {
    return (
      <label className={`field${span}`}>
        {label}
        <CommaInput value={value} placeholder={spec.placeholder} onCommit={(arr) => onValue(spec.name, arr)} />
        {help}
      </label>
    );
  }
  if (spec.kind === 'json') {
    return (
      <div className={`field${span}`}>
        {label}
        <JsonEditor
          value={value}
          rows={spec.rows || 3}
          placeholder={spec.placeholder || '{}'}
          onChange={(v) => onValue(spec.name, v)}
          validate={(v) => {
            if (spec.name === 'headers' && !isPlainObject(v)) return '请求头必须是 JSON 对象';
            if (spec.name === 'input' && !isPlainObject(v)) return '工具参数必须是 JSON 对象';
            return null;
          }}
        />
        {help}
      </div>
    );
  }
  if (spec.kind === 'textarea') {
    return (
      <label className={`field${span}`}>
        {label}
        <textarea
          className="textarea"
          rows={spec.rows || 3}
          value={value ?? ''}
          placeholder={spec.placeholder || ''}
          spellCheck={false}
          onChange={(e) => {
            const optional = !spec.required;
            onValue(spec.name, e.target.value === '' && optional ? undefined : e.target.value);
          }}
        />
        {help}
      </label>
    );
  }
  return (
    <label className={`field${span}`}>
      {label}
      <input
        className="input mono"
        type="text"
        value={value ?? ''}
        placeholder={spec.placeholder || ''}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => {
          const optional = !['command', 'url', 'prompt', 'server', 'tool'].includes(spec.name);
          onValue(spec.name, e.target.value === '' && optional ? undefined : e.target.value);
        }}
      />
      {help}
    </label>
  );
}

export function HooksView() {
  const ws = useWorkspace();
  const catalog = ws.catalog;
  const [eventName, setEventName] = useState(() => {
    const first = catalog?.hooks.events.some((e) => e.name === 'PreToolUse') ? 'PreToolUse' : catalog?.hooks.events[0]?.name;
    return first || 'PreToolUse';
  });
  const events = catalog?.hooks.events || [];
  const eventMeta: HookEventMeta | undefined = events.find((e) => e.name === eventName) || events[0];
  if (!catalog || !eventMeta) return null;
  const hooksAll: Record<string, any> = isPlainObject(ws.draft.hooks) ? cloneJson(ws.draft.hooks) : {};
  const groups: any[] = Array.isArray(hooksAll[eventName]) ? hooksAll[eventName] : [];

  const setGroups = (next: any[]) => {
    ws.mutateDraft((d) => {
      const hooks: Record<string, any> = isPlainObject(d.hooks) ? cloneJson(d.hooks) : {};
      if (next.length) hooks[eventName] = next;
      else delete hooks[eventName];
      if (Object.keys(hooks).length) d.hooks = hooks;
      else delete d.hooks;
    });
  };
  const cloneGroups = (): any[] => (Array.isArray(hooksAll[eventName]) ? cloneJson(hooksAll[eventName]) : []);
  const firstType = eventMeta.handlerTypes.includes('command') ? 'command' : eventMeta.handlerTypes[0];
  const addGroup = () => {
    const g: any = { hooks: [{ type: firstType }] };
    if (eventMeta.matcherSupported) g.matcher = '';
    setGroups([...cloneGroups(), g]);
  };
  const addHandler = (gi: number) => {
    const next = cloneGroups();
    if (!next[gi]) return;
    if (!Array.isArray(next[gi].hooks)) next[gi].hooks = [];
    next[gi].hooks.push({ type: firstType });
    setGroups(next);
  };
  const removeGroup = (gi: number) => {
    const next = cloneGroups();
    next.splice(gi, 1);
    setGroups(next);
  };
  const removeHandler = (gi: number, hi: number) => {
    const next = cloneGroups();
    if (!next[gi] || !Array.isArray(next[gi].hooks)) return;
    next[gi].hooks.splice(hi, 1);
    if (next[gi].hooks.length === 0) next.splice(gi, 1);
    setGroups(next);
  };
  const mutateHandler = (gi: number, hi: number, fn: (h: Record<string, any>) => void) => {
    const next = cloneGroups();
    if (!next[gi] || !Array.isArray(next[gi].hooks) || !next[gi].hooks[hi]) return;
    fn(next[gi].hooks[hi]);
    setGroups(next);
  };
  const setMatcher = (gi: number, value: string) => {
    const next = cloneGroups();
    if (!next[gi]) return;
    if (value === '' && eventMeta.matcherSupported) delete next[gi].matcher;
    else next[gi].matcher = value;
    setGroups(next);
  };
  const addSuggestion = (gi: number, v: string) => {
    const cur: string = typeof groups[gi]?.matcher === 'string' ? String(groups[gi].matcher).trim() : '';
    const parts: string[] = cur ? cur.split('|').map((s: string) => s.trim()).filter(Boolean) : [];
    if (!parts.includes(v)) parts.push(v);
    setMatcher(gi, parts.join('|'));
  };

  const issuesFor = (prefix: string): Issue[] => {
    if (!ws.validation) return [];
    return ws.validation.issues.filter((i) => i.path === prefix || i.path.startsWith(`${prefix}.`) || i.path.startsWith(`${prefix}[`));
  };
  const hooksIssues = (ws.validation?.issues || []).filter(
    (i) => i.path === 'hooks' || i.path.startsWith('hooks.') || i.key === 'hooks',
  );
  const eCount = hooksIssues.filter((i) => i.severity === 'error').length;
  const wCount = hooksIssues.filter((i) => i.severity === 'warning').length;
  const totalIssues = hooksIssues.length;

  const groupedEvents = catalog.hooks.groups?.map((g) => ({
    group: g,
    events: events.filter((e) => e.group === g.id),
  })) || [{ group: { id: 'all', label: '事件' }, events }];
  const typeLabels = Object.fromEntries((catalog.hooks.handlerTypes || []).map((t: any) => [t.id, t.label]));
  const configuredCount = (evName: string) => {
    const gs = hooksAll[evName];
    if (!Array.isArray(gs)) return 0;
    return gs.reduce((n: number, g: any) => n + (Array.isArray(g?.hooks) ? g.hooks.length : 0), 0);
  };

  return (
    <div className="view-inner hooks-view">
      <header className="page-head">
        <div>
          <h1 className="page-title">Hooks</h1>
          <p className="lede">
            在 Claude Code 生命周期的关键时刻自动执行命令、HTTP 请求、MCP 工具、LLM 提示或验证子代理。选择左侧事件，配置 matcher 过滤与处理器；编辑内容实时写入当前方案。
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn ghost" onClick={() => focusSetting('hooks')}>
            <Icon name="sliders" size={14} /> 查看原始 JSON
          </button>
          <span className="badge neutral">{events.length} 个事件</span>
        </div>
      </header>
      <div className="hooks-layout">
        <aside className="panel hooks-events" aria-label="Hook 事件">
          <div className="panel-head">
            <h2>
              <Icon name="bolt" size={16} /> 生命周期事件
            </h2>
            <span className="count" id="hooks-total-count">{totalIssues ? `${totalIssues} 问题` : '无问题'}</span>
          </div>
          <div className="hooks-events-scroll">
            {groupedEvents.map(({ group, events: evs }) => (
              <div className="hook-group" key={group.id}>
                <div className="hook-group-title">{group.label}</div>
                {evs.map((e) => {
                  const count = configuredCount(e.name);
                  const hasErr = (ws.validation?.issues || []).some(
                    (i) => (i.path === `hooks.${e.name}` || i.path.startsWith(`hooks.${e.name}.`) || i.path.startsWith(`hooks.${e.name}[`)) && i.severity === 'error',
                  );
                  return (
                    <button
                      type="button"
                      key={e.name}
                      className={`hook-event-btn ${e.name === eventName ? 'active' : ''}`}
                      data-hook-event={e.name}
                      title={e.summary}
                      onClick={() => setEventName(e.name)}
                    >
                      <span className="ev-name">{e.name}</span>
                      {hasErr ? <span className="hook-ev-err">!</span> : null}
                      <span className={`hook-ev-count ${count ? '' : 'zero'}`}>{count}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </aside>

        <section className="panel hooks-workspace" aria-label="事件配置">
          <div className="hook-event-head">
            <div>
              <h2>{eventMeta.name}</h2>
              <p>{eventMeta.description || eventMeta.summary}</p>
            </div>
            {eventMeta.docUrl ? (
              <a
                className="link-btn"
                href={eventMeta.docUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  e.preventDefault();
                  ws.openExternal(eventMeta.docUrl!);
                }}
              >
                <Icon name="external" size={13} /> 官方文档
              </a>
            ) : null}
          </div>
          <div className="hook-meta-row">
            <div className="hook-meta-item">
              <b>支持的处理器</b>
              {eventMeta.handlerTypes.map((t) => (
                <span className="badge neutral" key={t}>
                  {t} · {typeLabels[t] || TYPE_LABELS[t] || t}
                </span>
              ))}
            </div>
            <div className="hook-meta-item">
              <b>matcher</b>
              {eventMeta.matcherSupported ? (
                <>
                  按 {eventMeta.matcherFilters || '事件字段'} 过滤
                  {eventMeta.matcherExamples ? <code>{truncate(eventMeta.matcherExamples, 120)}</code> : null}
                </>
              ) : (
                '此事件不支持 matcher，每次触发都会运行'
              )}
            </div>
          </div>

          <div className="hook-groups">
            {groups.length === 0 ? (
              <div className="hook-empty">
                <Icon name="bolt" size={24} />
                <span>
                  还没有为 <code>{eventMeta.name}</code> 配置 Hook。
                  <br />
                  添加一个 matcher 组，再为其配置处理器。
                </span>
                <button type="button" className="btn primary" data-hook-add-group onClick={addGroup}>
                  <Icon name="plus" size={14} /> 添加第一个 Hook
                </button>
              </div>
            ) : (
              groups.map((g, gi) => {
                const handlers: any[] = Array.isArray(g.hooks) ? g.hooks : [];
                const values = (eventMeta.matcherValues || []).slice(0, 8);
                const groupIssues = (ws.validation?.issues || []).filter(
                  (i) => i.severity !== 'info' && (i.path === `hooks.${eventName}[${gi}]` || i.path === `hooks.${eventName}[${gi}].matcher` || i.path.startsWith(`hooks.${eventName}[${gi}].matcher`)),
                );
                return (
                  <article className="hook-group-card" data-hook-group={gi} key={gi}>
                    <header className="hook-group-head">
                      <label className="inline-field">
                        <span>matcher</span>
                        <input
                          className="input mono"
                          data-hook-matcher={gi}
                          value={g.matcher ?? ''}
                          placeholder={eventMeta.matcherSupported ? '留空或 * 匹配全部；如 Bash、Edit|Write' : '此事件不支持 matcher'}
                          disabled={!eventMeta.matcherSupported}
                          autoComplete="off"
                          spellCheck={false}
                          onChange={(e) => setMatcher(gi, e.target.value)}
                        />
                      </label>
                      {eventMeta.matcherSupported && values.length ? (
                        <div className="matcher-suggest">
                          {values.map((v) => (
                            <button type="button" className="chip" key={v} title="加入 matcher" onClick={() => addSuggestion(gi, v)}>
                              {v}
                            </button>
                          ))}
                        </div>
                      ) : null}
                      <button type="button" className="icon-btn danger" title="删除此 matcher 组" aria-label="删除此 matcher 组" onClick={() => removeGroup(gi)}>
                        <Icon name="trash" size={14} />
                      </button>
                    </header>
                    <div className="hook-handlers">
                      {handlers.length === 0 ? (
                        <div className="hook-empty" style={{ padding: 14 }}>
                          这个 matcher 组还没有处理器，点击下方按钮添加。
                        </div>
                      ) : (
                        handlers.map((h, hi) => {
                          const type = String(h?.type ?? '');
                          const allowed = eventMeta.handlerTypes;
                          const typeOptions = allowed.includes(type) ? allowed : [type, ...allowed];
                          const adv = advancedFields(type, eventName);
                          const advSet = adv.filter((s) => h?.[s.name] !== undefined && h?.[s.name] !== '').length;
                          const handlerIssues = issuesFor(`hooks.${eventName}[${gi}].hooks[${hi}]`);
                          return (
                            <article className="hook-handler" data-handler={`${gi}.${hi}`} key={hi}>
                              <header className="handler-head">
                                <div className="handler-type-pick">
                                  <span className="handler-index">#{hi + 1}</span>
                                  <select
                                    className="select mono"
                                    data-h-type={`${gi}.${hi}`}
                                    aria-label="处理器类型"
                                    value={type}
                                    onChange={(e) => {
                                      const newType = e.target.value;
                                      mutateHandler(gi, hi, (handler) => {
                                        const common: Record<string, any> = {};
                                        for (const k of ['if', 'timeout', 'statusMessage', 'once']) {
                                          if (handler[k] !== undefined) common[k] = handler[k];
                                        }
                                        for (const k of Object.keys(handler)) delete handler[k];
                                        Object.assign(handler, common, { type: newType });
                                      });
                                    }}
                                  >
                                    {typeOptions.map((t) => (
                                      <option value={t} key={t}>
                                        {t}
                                        {allowed.includes(t) ? ` · ${TYPE_LABELS[t] || t}` : '（此事件不支持）'}
                                      </option>
                                    ))}
                                  </select>
                                  <span className="handler-type-hint">{TYPE_HINTS[type] || '请选择处理器类型'}</span>
                                </div>
                                <button
                                  type="button"
                                  className="icon-btn danger"
                                  data-hook-remove-handler={`${gi}.${hi}`}
                                  title="删除此处理器"
                                  aria-label="删除此处理器"
                                  onClick={() => removeHandler(gi, hi)}
                                >
                                  <Icon name="trash" size={14} />
                                </button>
                              </header>
                              <div className="handler-fields">
                                {type && !['command', 'http', 'mcp_tool', 'prompt', 'agent'].includes(type) ? (
                                  <div className="field span-2">
                                    <span className="field-error" style={{ display: 'block' }}>
                                      未知或不受此事件支持的处理器类型 "{type}"。请改选一种支持的处理器类型。
                                    </span>
                                  </div>
                                ) : null}
                                {mainFields(type).map((spec) => (
                                  <HandlerField
                                    key={spec.name}
                                    spec={spec}
                                    handler={h || {}}
                                    onValue={(name, v) => mutateHandler(gi, hi, (handler) => {
                                      if (v === undefined) delete handler[name];
                                      else handler[name] = v;
                                    })}
                                  />
                                ))}
                                <details className="handler-advanced" open={advSet > 0}>
                                  <summary>
                                    高级与通用字段{advSet ? `（已设置 ${advSet} 项）` : ''}
                                  </summary>
                                  <div className="handler-fields">
                                    {adv.map((spec) => (
                                      <HandlerField
                                        key={spec.name}
                                        spec={spec}
                                        handler={h || {}}
                                        onValue={(name, v) => mutateHandler(gi, hi, (handler) => {
                                          if (v === undefined) delete handler[name];
                                          else handler[name] = v;
                                        })}
                                      />
                                    ))}
                                  </div>
                                </details>
                              </div>
                              <div className="handler-issues">{handlerIssues.length ? <IssueList issues={handlerIssues} compact /> : null}</div>
                            </article>
                          );
                        })
                      )}
                    </div>
                    <footer className="hook-group-foot">
                      <button type="button" className="btn tiny ghost" data-hook-add-handler={gi} onClick={() => addHandler(gi)}>
                        <Icon name="plus" size={12} /> 添加处理器
                      </button>
                      <span className="field-error">{groupIssues.map((i) => i.message).join(' ')}</span>
                    </footer>
                  </article>
                );
              })
            )}
          </div>
          {groups.length ? (
            <div className="hook-actions-bar">
              <button type="button" className="btn ghost" data-hook-add-group onClick={addGroup}>
                <Icon name="plus" size={14} /> 添加 matcher 组
              </button>
              <span className="hint">多个匹配的 Hook 会并行运行；修改会立即写入当前方案草稿。</span>
            </div>
          ) : null}
          <details className="detail-fold">
            <summary>此事件的当前 JSON</summary>
            <pre className="code-block" dangerouslySetInnerHTML={{ __html: highlightJson(groups.length ? { [eventName]: groups } : {}) }} />
          </details>
        </section>
      </div>
      <section className="panel issues-panel" aria-label="Hooks 校验">
        <div className="panel-head">
          <h2>
            <Icon name="signal" size={15} /> Hooks 校验
          </h2>
          <span className={`badge ${eCount ? 'err' : wCount ? 'warn' : 'ok'}`}>
            {eCount ? `${eCount} 错误` : wCount ? `${wCount} 警告` : '通过'}
          </span>
        </div>
        <div className="panel-body">
          <IssueList issues={hooksIssues} emptyText="Hooks 配置没有发现问题。" onOpenExternal={ws.openExternal} />
        </div>
      </section>
    </div>
  );
}
