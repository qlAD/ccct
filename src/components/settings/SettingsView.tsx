import { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { useUI } from '../../contexts/UIContext';
import type { CompositeField, Issue, SettingEntry } from '../../types';
import {
  cloneJson,
  fmtJson,
  getPath,
  highlightJson,
  isPlainObject,
  kindLabel,
  navigate,
  parseRoute,
  SCOPE_FULL_LABELS,
  SCOPE_LABELS,
  valuePreview,
} from '../../lib/utils';
import { Icon } from '../ui/Icon';
import { IssueList } from '../ui/IssueList';
import { JsonEditor } from '../ui/JsonEditor';

const SCOPE_CODES = ['user', 'project', 'local', 'managed', 'global'];

function TagListEditor({
  values,
  onChange,
  suggestions = [],
  placeholder = '输入后按 Enter 添加',
}: {
  values: string[];
  onChange: (next: string[] | undefined) => void;
  suggestions?: string[];
  placeholder?: string;
}) {
  const [newVal, setNewVal] = useState('');
  const listId = useMemo(() => `dl-${Math.random().toString(36).slice(2)}`, []);
  const add = () => {
    const v = newVal.trim();
    if (!v) return;
    onChange([...values, v]);
    setNewVal('');
  };
  return (
    <>
      <div className="tag-list">
        {values.map((v, i) => (
          <div className="tag-item" key={i}>
            <input
              className="input mono"
              value={typeof v === 'string' ? v : JSON.stringify(v)}
              aria-label={`第 ${i + 1} 项`}
              onChange={(e) => {
                const arr = [...values];
                arr[i] = e.target.value;
                onChange(arr);
              }}
            />
            <button
              type="button"
              className="icon-btn danger"
              aria-label={`移除第 ${i + 1} 项`}
              onClick={() => {
                const arr = values.filter((_, idx) => idx !== i);
                onChange(arr.length ? arr : undefined);
              }}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        ))}
      </div>
      <div className="tag-add">
        <input
          className="input mono"
          list={listId}
          value={newVal}
          placeholder={values.length ? '继续添加…' : placeholder}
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
        <button type="button" className="btn tiny ghost" onClick={add}>
          <Icon name="plus" size={12} /> 添加
        </button>
      </div>
      <datalist id={listId}>
        {suggestions.map((s) => (
          <option value={s} key={s} />
        ))}
      </datalist>
    </>
  );
}

function MapEditor({
  entry,
  value,
  onChange,
}: {
  entry: SettingEntry;
  value: Record<string, any>;
  onChange: (next: Record<string, any> | undefined) => void;
}) {
  const [newKey, setNewKey] = useState('');
  const [newVal, setNewVal] = useState('');
  const entries = Object.entries(isPlainObject(value) ? value : {});
  const updateKey = (idx: number, raw: string) => {
    const obj = { ...(value || {}) };
    const oldKey = Object.keys(obj)[idx];
    const nk = raw.trim();
    if (!nk || nk === oldKey) return;
    if (Object.prototype.hasOwnProperty.call(obj, nk)) return;
    const rebuilt: Record<string, any> = {};
    for (const [k, v] of Object.entries(obj)) rebuilt[k === oldKey ? nk : k] = v;
    onChange(rebuilt);
  };
  const updateValue = (oldKey: string, raw: string) => {
    const obj = { ...(value || {}) };
    let val: any = raw;
    if (entry.valueControl === 'toggle') val = raw === 'true';
    else if (entry.valueControl === 'list') {
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || !parsed.every((x) => typeof x === 'string')) return;
        val = parsed;
      } catch {
        return;
      }
    }
    obj[oldKey] = val;
    onChange(obj);
  };
  const add = () => {
    const nk = newKey.trim();
    if (!nk) return;
    const obj = { ...(value || {}) };
    if (Object.prototype.hasOwnProperty.call(obj, nk)) return;
    let val: any = newVal;
    if (entry.valueControl === 'toggle') val = ['true', '1', 'yes', 'on'].includes(newVal.trim().toLowerCase());
    else if (entry.valueControl === 'list') {
      try {
        val = JSON.parse(newVal || '[]');
        if (!Array.isArray(val)) return;
      } catch {
        return;
      }
    }
    obj[nk] = val;
    onChange(obj);
    setNewKey('');
    setNewVal('');
  };
  const valueInput = (k: string, v: any) => {
    if (entry.valueControl === 'toggle') {
      return (
        <select className="select" value={v === true ? 'true' : 'false'} onChange={(e) => updateValue(k, e.target.value)}>
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
      );
    }
    if (entry.valueControl === 'select') {
      return (
        <select className="select" value={typeof v === 'string' ? v : ''} onChange={(e) => updateValue(k, e.target.value)}>
          {(entry.valueEnum || []).map((x) => (
            <option value={x} key={x}>{x}</option>
          ))}
        </select>
      );
    }
    if (entry.valueControl === 'list') {
      return (
        <input
          className="input mono"
          defaultValue={JSON.stringify(Array.isArray(v) ? v : [])}
          key={`${k}-${JSON.stringify(v)}`}
          onBlur={(e) => updateValue(k, e.target.value)}
          placeholder='["a","b"]'
        />
      );
    }
    return (
      <input
        className="input mono"
        defaultValue={typeof v === 'string' ? v : JSON.stringify(v)}
        key={`${k}-${JSON.stringify(v)}`}
        onBlur={(e) => updateValue(k, e.target.value)}
      />
    );
  };
  return (
    <>
      <div className="kv-list-editor">
        {entries.map(([k, v]) => (
          <div className="kv-row-editor" key={k}>
            <input
              className="input mono"
              defaultValue={k}
              key={`key-${k}`}
              aria-label="键"
              onBlur={(e) => updateKey(entries.findIndex(([ek]) => ek === k), e.target.value)}
            />
            {valueInput(k, v)}
            <button
              type="button"
              className="icon-btn danger"
              aria-label={`移除 ${k}`}
              onClick={() => {
                const obj = { ...(value || {}) };
                delete obj[k];
                onChange(Object.keys(obj).length ? obj : undefined);
              }}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        ))}
      </div>
      <div className="kv-row-editor" style={{ marginTop: 6 }}>
        <input
          className="input mono"
          placeholder={entry.key === 'enabledPlugins' ? 'plugin@marketplace' : '键'}
          value={newKey}
          autoComplete="off"
          onChange={(e) => setNewKey(e.target.value)}
        />
        <input
          className="input mono"
          placeholder={entry.valueControl === 'toggle' ? 'true / false' : entry.valueControl === 'select' ? (entry.valueEnum || []).join(' / ') : '值'}
          value={newVal}
          autoComplete="off"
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
      <span className="field-help">{entry.typeText || ''}</span>
    </>
  );
}

function CompositeFields({
  entry,
  fields,
  value,
  onChange,
}: {
  entry: SettingEntry;
  fields: CompositeField[];
  value: Record<string, any>;
  onChange: (next: Record<string, any> | undefined) => void;
}) {
  const readObj = () => (isPlainObject(value) ? cloneJson(value) : {});
  const writeField = (name: string, val: unknown) => {
    const obj = readObj();
    if (val === undefined) delete obj[name];
    else obj[name] = val;
    for (const f of fields) {
      if (f.required && f.default !== undefined && f.name !== name && obj[f.name] === undefined) obj[f.name] = f.default;
    }
    onChange(Object.keys(obj).length === 0 ? undefined : obj);
  };
  return (
    <>
      <div className="form-grid">
        {fields.map((f) => {
          const v = value?.[f.name];
          const label = (
            <span className="field-label">
              {f.label || f.name}
              {f.required ? <span className="req"> *</span> : null}
            </span>
          );
          const help = f.help ? <span className="field-help">{f.help}</span> : null;
          if (f.control === 'toggle') {
            return (
              <div className="field" key={f.name}>
                <div className="switch-row" style={{ border: 'none', padding: 0 }}>
                  <div className="switch-row-info">
                    {label}
                    {help}
                  </div>
                  <label className="switch">
                    <input type="checkbox" checked={v === true} onChange={(e) => writeField(f.name, e.target.checked)} />
                    <span className="track" />
                  </label>
                </div>
              </div>
            );
          }
          if (f.control === 'select') {
            return (
              <label className="field" key={f.name}>
                {label}
                <select className="select" value={typeof v === 'string' ? v : ''} onChange={(e) => writeField(f.name, e.target.value === '' ? undefined : e.target.value)}>
                  <option value="">未设置</option>
                  {(f.enum || []).map((x) => (
                    <option value={x} key={x}>{x}</option>
                  ))}
                </select>
                {help}
              </label>
            );
          }
          if (f.control === 'number') {
            return (
              <label className="field" key={f.name}>
                {label}
                <input
                  className="input"
                  type="number"
                  value={v ?? ''}
                  min={f.minimum}
                  max={f.maximum}
                  step={f.integer ? 1 : 'any'}
                  onChange={(e) => {
                    if (e.target.value === '') writeField(f.name, undefined);
                    else {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n)) writeField(f.name, n);
                    }
                  }}
                />
                {help}
              </label>
            );
          }
          if (f.control === 'list') {
            return (
              <div className="field span-2" key={f.name}>
                {label}
                <TagListEditor values={Array.isArray(v) ? v : []} placeholder={f.placeholder} onChange={(next) => writeField(f.name, next)} />
                {help}
              </div>
            );
          }
          if (f.control === 'json') {
            return (
              <div className="field span-2" key={f.name}>
                {label}
                <JsonEditor
                  value={v}
                  rows={4}
                  placeholder={f.placeholder || 'JSON'}
                  validate={f.name === 'tips' ? (parsed) => (Array.isArray(parsed) ? null : '应为数组，例如 ["提示一", { "id": "t2", "text": "提示二" }]') : undefined}
                  onChange={(next) => writeField(f.name, next)}
                />
                {help}
              </div>
            );
          }
          if (f.control === 'textarea') {
            return (
              <label className="field span-2" key={f.name}>
                {label}
                <textarea
                  className="textarea"
                  rows={3}
                  value={v ?? ''}
                  placeholder={f.placeholder || ''}
                  onChange={(e) => writeField(f.name, e.target.value === '' && !f.required ? undefined : e.target.value)}
                />
                {help}
              </label>
            );
          }
          return (
            <label className={`field ${f.name === 'command' || f.name === 'prompt' ? 'span-2' : ''}`} key={f.name}>
              {label}
              <input
                className="input mono"
                type="text"
                value={v ?? ''}
                placeholder={f.placeholder || ''}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => writeField(f.name, e.target.value === '' && !f.required ? undefined : e.target.value)}
              />
              {help}
            </label>
          );
        })}
      </div>
      <span className="field-help">
        修改任意字段会写入整个对象{isPlainObject(value) ? '' : '；必填的默认字段（如 type）会自动补齐'}。
      </span>
    </>
  );
}

function SettingEditor({
  entry,
  value,
  issues,
  targetScope,
  onChange,
}: {
  entry: SettingEntry;
  value: any;
  issues: Issue[];
  targetScope: string;
  onChange: (value: unknown) => void;
}) {
  const ws = useWorkspace();
  const ui = useUI();
  const catalog = ws.catalog!;
  const set = value !== undefined;
  const isVirtual = Boolean(entry.virtual);
  const fields = entry.control === 'object' && entry.fields ? catalog.settings.composite[entry.fields] : null;
  const scopeWarn = !isVirtual && !entry.scopes.includes(targetScope);
  const scopeLadder = (
    <div className="scope-ladder" aria-label="允许的作用域">
      {SCOPE_CODES.map((sc) => (
        <div
          key={sc}
          className={`scope-step ${entry.scopes.includes(sc) ? 'on' : ''} ${targetScope === sc ? 'current' : ''}`}
          title={`${SCOPE_FULL_LABELS[sc]}${entry.scopes.includes(sc) ? '' : '（不适用）'}`}
        >
          <span className="s-name">{SCOPE_LABELS[sc]}</span>
          <span className="s-code">{sc}</span>
        </div>
      ))}
    </div>
  );
  const defaultHint = entry.hasDefaultValue ? `默认：${String(entry.defaultValue)}` : entry.defaultText ? `默认：${entry.defaultText}` : '默认：未设置';
  const jsonEditor = (
    <>
      <JsonEditor
        value={value}
        rows={8}
        placeholder={entry.placeholder || (entry as any).exampleRaw || '{ ... }'}
        onChange={(v) => onChange(v)}
      />
      <div className="field-row">
        {set && <button type="button" className="clear-link" onClick={() => onChange(undefined)}>清除此项</button>}
      </div>
      <span className="field-help">
        期望类型：<code>{(entry.allowedTypes || []).join(' | ') || entry.kind}</code>。{entry.placeholder || ''}
      </span>
    </>
  );

  let editor: React.ReactNode;
  if (isVirtual) {
    editor = (
      <div className="section-note">
        这是 <code>{entry.parent}</code> 的取值说明条目，不是独立的 JSON 键，因此不能单独编辑。请在父项中设置，例如 <code>true</code> 或 <code>["skills","hooks","mcp"]</code>。
        <div style={{ marginTop: 8 }}>
          <button type="button" className="btn small ghost" onClick={() => entry.parent && navigate('settings', { key: entry.parent })}>
            前往 {entry.parent} <Icon name="arrowRight" size={13} />
          </button>
        </div>
      </div>
    );
  } else {
    const linkBar = entry.editorLink ? (
      <div className="editor-link-bar">
        <span>
          {entry.control === 'json' && (entry.key === 'permissions' || entry.key === 'hooks' || entry.key === 'env')
            ? '这类配置有专用的可视化编辑器'
            : '也可以使用专用面板编辑'}
        </span>
        <a
          className="btn small"
          href={entry.editorLink}
          onClick={(e) => {
            e.preventDefault();
            const route = entry.editorLink!.replace(/^#\//, '');
            navigate(route);
          }}
        >
          {entry.editorLinkLabel || '打开专用编辑器'} <Icon name="arrowRight" size={13} />
        </a>
      </div>
    ) : null;

    let body: React.ReactNode;
    if (entry.control === 'toggle') {
      body = (
        <>
          <div className="toggle-bool-wrap">
            <label className="switch">
              <input
                type="checkbox"
                data-control="toggle"
                aria-label={entry.key}
                checked={value === true}
                onChange={(e) => onChange(e.target.checked)}
              />
              <span className="track" />
            </label>
            <span className="bool-state-text">
              {set ? (value === true ? 'true · 开启' : 'false · 关闭') : `未设置（${defaultHint}）`}
            </span>
          </div>
          <div className="field-row">
            {!set && (
              <button type="button" className="clear-link" onClick={() => onChange(false)}>
                直接设为 false
              </button>
            )}
            {set && (
              <button type="button" className="clear-link" onClick={() => onChange(undefined)}>
                清除此项（恢复默认）
              </button>
            )}
          </div>
        </>
      );
    } else if (entry.control === 'select') {
      const options = [...(entry.enum || [])];
      if (typeof value === 'string' && !options.includes(value)) options.push(value);
      body = (
        <select
          className="select"
          data-control="select"
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        >
          <option value="">未设置（{defaultHint}）</option>
          {options.map((v) => (
            <option key={v} value={v}>
              {v}
              {entry.enum?.includes(v) ? '' : '（当前值）'}
            </option>
          ))}
        </select>
      );
    } else if (entry.control === 'combobox') {
      const list = entry.suggestions || entry.enum || [];
      const listId = `dl-${entry.key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      body = (
        <>
          <input
            className="input mono"
            type="text"
            data-control="combobox"
            list={listId}
            value={value ?? ''}
            placeholder={entry.placeholder || list[0] || ''}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => onChange(e.target.value)}
          />
          <datalist id={listId}>
            {list.map((s) => (
              <option value={s} key={s} />
            ))}
          </datalist>
        </>
      );
    } else if (entry.control === 'number') {
      body = (
        <>
          <input
            className="input"
            type="number"
            data-control="number"
            value={value ?? ''}
            step={entry.integer ? 1 : 'any'}
            min={entry.minimum}
            max={entry.maximum}
            placeholder="输入数字"
            onChange={(e) => {
              if (e.target.value === '') onChange(undefined);
              else {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) onChange(n);
              }
            }}
          />
          {entry.minimum !== undefined || entry.maximum !== undefined ? (
            <span className="field-help">
              范围：
              {entry.exclusiveMinimum !== undefined ? `> ${entry.exclusiveMinimum}` : entry.minimum !== undefined ? `≥ ${entry.minimum}` : '不限'} ～
              {entry.exclusiveMaximum !== undefined ? `< ${entry.exclusiveMaximum}` : entry.maximum !== undefined ? `≤ ${entry.maximum}` : '不限'}
              {entry.integer ? ' · 整数' : ''}
            </span>
          ) : null}
        </>
      );
    } else if (entry.control === 'list') {
      if (value !== undefined && !Array.isArray(value)) {
        body = (
          <>
            <div className="field-error">当前值不是数组，请用 JSON 修正。</div>
            {jsonEditor}
          </>
        );
      } else {
        body = (
          <>
            <TagListEditor
              values={Array.isArray(value) ? value : []}
              suggestions={entry.itemSuggestions || entry.itemEnum || []}
              placeholder={entry.placeholder || (value?.length ? '继续添加…' : '输入后按 Enter 添加')}
              onChange={(next) => onChange(next)}
            />
            {entry.itemEnum ? (
              <span className="field-help">
                可选值：{entry.itemEnum.map((x) => <code key={x}>{x}</code>)}
              </span>
            ) : null}
          </>
        );
      }
    } else if (entry.control === 'map') {
      if (value !== undefined && !isPlainObject(value)) {
        body = (
          <>
            <div className="field-error">当前值不是对象，请用 JSON 修正。</div>
            {jsonEditor}
          </>
        );
      } else {
        body = (
          <MapEditor
            entry={entry}
            value={value}
            onChange={(next) => {
              onChange(next);
            }}
          />
        );
      }
    } else if (entry.control === 'object' && fields) {
      if (value !== undefined && !isPlainObject(value)) {
        body = <div className="field-error">当前值不是对象，请清除后重新编辑。</div>;
      } else {
        body = <CompositeFields entry={entry} fields={fields} value={value || {}} onChange={(next) => onChange(next)} />;
      }
    } else if (entry.control === 'json') {
      body = jsonEditor;
    } else if (entry.control === 'textarea' || entry.key === 'claudeMd' || entry.key === 'companyAnnouncements') {
      body = (
        <textarea
          className="textarea"
          data-control="text"
          rows={entry.key === 'claudeMd' ? 7 : 4}
          value={value ?? ''}
          placeholder={entry.placeholder || (entry.control === 'textarea' ? '输入内容（支持多行）' : '')}
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    } else {
      const placeholder =
        entry.placeholder ||
        (entry.control === 'path' ? '~/... 或绝对路径' : entry.control === 'url' ? 'https://...' : entry.example ? String(Object.values(entry.example)[0] ?? '') : '');
      body = (
        <input
          className={`input ${entry.control === 'path' || entry.control === 'url' ? 'mono' : ''}`}
          type={entry.control === 'url' ? 'url' : 'text'}
          data-control="text"
          value={value ?? ''}
          placeholder={placeholder || '输入字符串'}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    }

    const collapseJson = entry.editorLink && (entry.key === 'permissions' || entry.key === 'hooks' || entry.key === 'env');
    editor = (
      <>
        {linkBar}
        <div className="edit-zone">
          <div className="edit-zone-head">
            <span className="edit-zone-title">{set ? '当前方案中的值' : '设置一个值'}</span>
            <div className="edit-actions">
              <button
                type="button"
                className="btn tiny ghost"
                title="复制键名"
                onClick={async () => {
                  const ok = await navigator.clipboard?.writeText(entry.key).then(() => true).catch(() => false);
                  ui.toast(ok ? '已复制键名' : '复制失败，请手动选择键名', { type: ok ? 'success' : 'error', duration: 1800 });
                }}
              >
                <Icon name="copy" size={12} /> 复制键名
              </button>
              {set && entry.control !== 'json' && !collapseJson && (
                <button type="button" className="clear-link" onClick={() => onChange(undefined)}>
                  清除此项
                </button>
              )}
            </div>
          </div>
          {collapseJson ? (
            <details className="detail-fold" style={{ padding: 0, border: 'none' }}>
              <summary>高级：直接编辑 JSON</summary>
              {jsonEditor}
            </details>
          ) : (
            body
          )}
        </div>
      </>
    );
  }

  const example = (entry as any).exampleRaw || (entry.example ? fmtJson(entry.example) : '');
  return (
    <>
      <div className="detail-head">
        <div className="detail-tags">
          <span className="topic-badge">{entry.topicLabel}</span>
          <span className={`state-badge mini-tag ${set ? 'set' : ''}`}>{set ? '已在方案中设置' : '未设置'}</span>
          {entry.deprecated ? <span className="mini-tag warn">已弃用 / 已移除</span> : null}
          {(entry as any).since ? <span className="mini-tag">{(entry as any).since}+</span> : null}
        </div>
        <h2 className="detail-key">{entry.key}</h2>
        <p className="detail-summary">{entry.summary}</p>
      </div>
      <div className="detail-body">
        {scopeLadder}
        {scopeWarn && (
          <div className="detail-scope-warn">
            {entry.scopes.includes('global')
              ? `此键只对 ~/.claude.json 全局配置生效；在「${SCOPE_FULL_LABELS[targetScope] || targetScope}」目标下会被忽略。`
              : `此键仅适用于 ${entry.scopes.map((s) => SCOPE_FULL_LABELS[s] || s).join('、')}；在「${SCOPE_FULL_LABELS[targetScope] || targetScope}」目标下会被忽略。`}
          </div>
        )}
        {editor}
      </div>
      <div className="detail-issues">{issues.length ? <IssueList issues={issues} compact /> : null}</div>
      <details className="detail-fold">
        <summary>类型、默认值与作用域</summary>
        <dl className="meta-grid">
          <dt>类型</dt>
          <dd>{entry.typeText || entry.control}</dd>
          <dt>默认值</dt>
          <dd>{entry.defaultText || '未说明'}</dd>
          <dt>作用域</dt>
          <dd>
            {(entry as any).scopeRaw || entry.scopeLabel}（{entry.scopes.map((s) => SCOPE_LABELS[s] || s).join(' / ')}）
          </dd>
          {(entry as any).overridesText ? (
            <>
              <dt>会话级覆盖</dt>
              <dd>{(entry as any).overridesText}</dd>
            </>
          ) : null}
          {entry.detail ? (
            <>
              <dt>补充说明</dt>
              <dd>{entry.detail}</dd>
            </>
          ) : null}
        </dl>
      </details>
      {example ? (
        <details className="detail-fold">
          <summary>官方示例</summary>
          <pre className="code-block" dangerouslySetInnerHTML={{ __html: highlightJson(example) }} />
        </details>
      ) : null}
      <div className="detail-foot">
        {entry.docUrl ? (
          <a
            className="link-btn"
            href={entry.docUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              ws.openExternal(entry.docUrl!);
            }}
          >
            <Icon name="external" size={13} /> 官方文档：{entry.key}
          </a>
        ) : null}
        <span className="hint">{entry.topicName}</span>
      </div>
    </>
  );
}

export function SettingsView() {
  const ws = useWorkspace();
  const catalog = ws.catalog;
  const initialParams = useMemo(() => parseRoute().params, []);
  const initialKey = initialParams.get('key');
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState('all');
  const [scope, setScope] = useState('all');
  const [onlyModified, setOnlyModified] = useState(false);
  const [showNested, setShowNested] = useState(true);
  const [selectedKey, setSelectedKey] = useState<string | null>(initialKey);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Route-driven initial filters (topic / scope / key) applied once on mount.
  useEffect(() => {
    if (!catalog) return;
    if (initialKey && catalog.settings.keys[initialKey]) {
      setTopic('all');
      setScope('all');
      setQuery('');
      setOnlyModified(false);
      setShowNested(true);
      setSelectedKey(initialKey);
      return;
    }
    const t = initialParams.get('topic');
    if (t && catalog.settings.topics.some((x) => x.id === t)) setTopic(t);
    const sc = initialParams.get('scope');
    if (sc && (sc === 'all' || SCOPE_CODES.includes(sc))) setScope(sc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const t = e.target as HTMLElement | null;
        const tag = t?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable) return;
        if (document.querySelector('.modal-overlay')) return;
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  if (!catalog) return null;
  const settings = ws.draft || {};
  const entries = catalog.settings.order.map((k) => catalog.settings.keys[k]).filter(Boolean);
  const q = query.trim().toLowerCase();
  const filtered = entries.filter((e) => {
    if (topic !== 'all' && e.topic !== topic) return false;
    if (scope !== 'all' && !e.scopes.includes(scope)) return false;
    if (!showNested && e.depth > 0) return false;
    if (onlyModified && getPath(settings, e.key) === undefined) return false;
    if (q) {
      const hay = `${e.key} ${e.summary} ${e.topicLabel} ${e.topicName || ''} ${e.detail || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  let currentKey = selectedKey;
  if (!currentKey || !filtered.some((e) => e.key === currentKey)) {
    currentKey = filtered[0]?.key ?? null;
  }
  const selected = currentKey ? catalog.settings.keys[currentKey] : null;

  // Group rows by topic preserving order.
  const groups: { topicId: string; label: string; items: SettingEntry[] }[] = [];
  for (const e of filtered) {
    let g = groups.find((x) => x.topicId === e.topic);
    if (!g) {
      const t = catalog.settings.topics.find((x) => x.id === e.topic);
      g = { topicId: e.topic, label: t?.label || e.topicLabel, items: [] };
      groups.push(g);
    }
    g.items.push(e);
  }

  return (
    <div className="view-inner catalog-view">
      <header className="page-head">
        <div>
          <h1 className="page-title">配置项</h1>
          <p className="lede">
            浏览官方文档定义的 {catalog.settings.order.length} 个配置键。按主题、作用域或关键词筛选；选中任意一项即可查看说明、作用域与示例，并在右侧直接修改当前方案。
          </p>
        </div>
        <div className="page-actions">
          <span className="badge neutral">{catalog.settings.topics.length} 个主题</span>
          <span className="badge neutral">{catalog.settings.order.length} 个键</span>
          <span className="badge neutral">目标作用域：{SCOPE_LABELS[ws.targetScope]}</span>
        </div>
      </header>
      <div className="catalog-toolbar panel">
        <div className="catalog-toolbar-row">
          <label className="search-box">
            <Icon name="search" size={16} />
            <input
              ref={searchRef}
              id="cat-search"
              type="search"
              placeholder="搜索键名、说明、主题…"
              value={query}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setQuery(e.target.value)}
            />
            <kbd>/</kbd>
          </label>
          <div className="toolbar-controls">
            <label className="toolbar-select">
              作用域
              <select className="select" id="cat-scope" value={scope} onChange={(e) => setScope(e.target.value)}>
                <option value="all">全部作用域 ({catalog.settings.order.length})</option>
                {SCOPE_CODES.filter((s) => s !== 'global').map((s) => (
                  <option value={s} key={s}>
                    {SCOPE_FULL_LABELS[s]} ({catalog.settings.order.filter((k) => catalog.settings.keys[k].scopes.includes(s)).length})
                  </option>
                ))}
                <option value="global">全局配置 (~/.claude.json) ({catalog.settings.order.filter((k) => catalog.settings.keys[k].scopes.includes('global')).length})</option>
              </select>
            </label>
            <label className="check-chip">
              <input type="checkbox" checked={showNested} onChange={(e) => setShowNested(e.target.checked)} /> 显示子键
            </label>
            <label className="check-chip">
              <input type="checkbox" checked={onlyModified} onChange={(e) => setOnlyModified(e.target.checked)} /> 仅看已设置
            </label>
          </div>
        </div>
        <div className="topic-scroller" role="tablist" aria-label="配置主题">
          <button type="button" className={`topic-chip ${topic === 'all' ? 'active' : ''}`} onClick={() => setTopic('all')}>
            全部主题 <span className="n">{catalog.settings.order.length}</span>
          </button>
          {catalog.settings.topics.map((t) => (
            <button type="button" key={t.id} className={`topic-chip ${topic === t.id ? 'active' : ''}`} onClick={() => setTopic(t.id)}>
              {t.label} <span className="n">{t.count}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="catalog-split">
        <section className="panel cat-list-panel" aria-label="配置项列表">
          <div className="cat-list-head">
            <span>{filtered.length} 项</span>
            <span className="hint">点击一行查看说明并编辑 · 圆点表示已在当前方案中设置</span>
          </div>
          <div id="cat-list" className="cat-list" ref={listRef}>
            {filtered.length === 0 ? (
              <div className="empty-list">
                <Icon name="search" size={22} />
                <p style={{ marginTop: 6 }}>没有符合条件的配置项。试试清空搜索或切换主题 / 作用域筛选。</p>
              </div>
            ) : (
              groups.map((g) => (
                <div key={g.topicId}>
                  <div className="cat-topic-head">
                    <span>{g.label}</span>
                    <span>{g.items.length}</span>
                  </div>
                  {g.items.map((e) => {
                    const value = getPath(settings, e.key);
                    const set = value !== undefined;
                    const errs = ws.issuesForPath(e.key).filter((i) => i.severity === 'error').length;
                    return (
                      <button
                        type="button"
                        key={e.key}
                        className={`setting-row ${e.key === currentKey ? 'selected' : ''} ${set ? 'modified' : ''} ${e.depth > 0 ? 'nested' : ''} ${e.virtual ? 'virtual' : ''} ${errs ? 'has-error' : ''}`}
                        data-key={e.key}
                        onClick={() => setSelectedKey(e.key)}
                      >
                        <span className="row-main">
                          <span className="row-key-wrap">
                            <code className="row-key">{e.key}</code>
                            {e.deprecated && <span className="mini-tag warn">弃用</span>}
                            {e.virtual && <span className="mini-tag">说明</span>}
                            {set && (
                              <span className="mini-tag set" title={valuePreview(value, 240)}>
                                {valuePreview(value, 28)}
                              </span>
                            )}
                          </span>
                          <span className="row-summary">{e.summary}</span>
                        </span>
                        <span className="row-meta">
                          <span className="mod-dot" title="已在当前方案中设置" />
                          <span className="mini-tag">{kindLabel(e as any)}</span>
                          <span className="scope-ticks" title={`允许的作用域：${e.scopeLabel || ''}`}>
                            {SCOPE_CODES.map((sc) => (
                              <i key={sc} className={`scope-tick ${e.scopes.includes(sc) ? `on ${sc}` : ''}`} />
                            ))}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </section>
        <aside className="panel cat-detail-panel" id="cat-detail" aria-live="polite">
          {selected ? (
            <SettingEditor
              key={selected.key}
              entry={selected}
              value={getPath(settings, selected.key)}
              issues={ws.issuesForPath(selected.key)}
              targetScope={ws.targetScope}
              onChange={(v) => ws.setDraftPath(selected.key, v)}
            />
          ) : (
            <div className="empty-state">
              <Icon name="sliders" size={26} />
              <span>从左侧选择一个配置项查看说明并编辑。</span>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
