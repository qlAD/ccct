import { useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { useUI } from '../../contexts/UIContext';
import { chooseImportFile, errorMessage, importConfig, profileActivate } from '../../lib/api';
import { isPlainObject, navigate } from '../../lib/utils';
import type { CatalogData, ImportResult } from '../../types';
import { Modal } from '../ui/Modal';
import { Icon } from '../ui/Icon';

const KIND_LABELS: Record<string, string> = {
  settings: 'settings 配置',
  global: '全局配置键 (~/.claude.json)',
  profile: 'CCCT 单方案',
  bundle: 'CCCT 方案包',
  mcp: 'MCP 服务器配置 (.mcp.json)',
  keybindings: '键位配置 (keybindings.json)',
};

interface Detection {
  kind: string | null;
  data: any;
  error: string | null;
}

function detectKindClient(text: string, catalog: CatalogData): Detection {
  if (!text.trim()) return { kind: null, data: null, error: null };
  let data: any;
  try {
    data = JSON.parse(text);
  } catch (err) {
    return { kind: null, data: null, error: `不是合法的 JSON：${err instanceof Error ? err.message : String(err)}` };
  }
  if (!isPlainObject(data)) return { kind: null, data: null, error: '导入内容必须是 JSON 对象。' };
  if (data.kind === 'ccct-bundle') return { kind: 'bundle', data, error: null };
  if (data.kind === 'ccct-profile') return { kind: 'profile', data, error: null };
  if (data.kind === 'ccct-effective' && isPlainObject(data.settings)) return { kind: 'settings', data: data.settings, error: null };
  const keys = Object.keys(data);
  const known = (k: string) => Boolean(catalog.settings.keys[k]);
  if (keys.includes('mcpServers') && keys.every((k) => k === 'mcpServers' || !known(k))) return { kind: 'mcp', data, error: null };
  if (keys.includes('bindings') && keys.every((k) => ['$schema', '$docs', 'bindings'].includes(k) || !known(k))) return { kind: 'keybindings', data, error: null };
  if (
    keys.length > 0 &&
    keys.every((k) => {
      const e = catalog.settings.keys[k];
      return e && e.scopes.length === 1 && e.scopes[0] === 'global';
    })
  ) {
    return { kind: 'global', data, error: null };
  }
  return { kind: 'settings', data, error: null };
}

export function ImportModal({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const ui = useUI();
  const [text, setText] = useState('');
  const [detected, setDetected] = useState<Detection>({ kind: null, data: null, error: null });
  const [mode, setMode] = useState<'new' | 'merge' | 'replace'>('new');
  const [mcpScope, setMcpScope] = useState('project');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const catalog = ws.catalog;

  useEffect(() => {
    if (!text.trim() || !catalog) {
      setDetected({ kind: null, data: null, error: null });
      return;
    }
    const timer = window.setTimeout(() => {
      const d = detectKindClient(text, catalog);
      setDetected(d);
      if (d.kind === 'bundle' || d.kind === 'profile' || d.kind === 'settings' || d.kind === 'global') setMode('new');
      if (d.kind === 'mcp' || d.kind === 'keybindings') setMode('replace');
    }, 150);
    return () => window.clearTimeout(timer);
  }, [text, catalog]);

  const parsedProfile = useMemo(() => (detected.kind === 'profile' ? detected.data?.profile : null), [detected]);
  const kind = detected.kind;

  const chooseFile = async () => {
    try {
      const file = await chooseImportFile();
      if (file) {
        setText(file.text);
        setFileName(file.filename);
        setError('');
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const submit = async () => {
    if (!kind) return;
    setError('');
    setBusy(true);
    try {
      await ws.flushSave();
      const p = ws.activeProfile;
      const payload = {
        text,
        kind,
        mode,
        name: name.trim() || undefined,
        mcpScope,
        profileId: mode === 'merge' || mode === 'replace' ? p?.id : undefined,
      };
      const res: ImportResult = await importConfig(payload);
      if ((res.kind === 'settings' || res.kind === 'global' || res.kind === 'profile') && mode === 'new' && res.profile?.id) {
        try {
          await profileActivate(res.profile.id);
        } catch {
          /* ignore */
        }
      }
      onClose();
      if (res.kind === 'bundle') {
        await ws.refreshBootstrap('auto');
        ui.toast(`已导入方案包：${res.profiles?.length ?? 0} 套方案`, { type: 'success' });
        navigate('schemes');
      } else if (res.kind === 'mcp' || res.kind === 'keybindings') {
        await ws.refreshBootstrap('auto');
        const historyId = (res.result as { historyId?: string } | undefined)?.historyId;
        ui.toast(`已导入${res.kind === 'mcp' ? ' MCP 配置' : '键位配置'}并写入文件`, {
          type: 'success',
          duration: 7000,
          action: historyId
            ? {
                label: '撤销',
                onClick: async () => {
                  try {
                    await ws.rollbackHistory(historyId);
                    ui.toast('已回滚导入', { type: 'info' });
                  } catch (e) {
                    ui.toast(`回滚失败：${errorMessage(e)}`, { type: 'error' });
                  }
                },
              }
            : null,
        });
      } else {
        await ws.refreshBootstrap('force');
        const pname = res.profile?.name || '';
        ui.toast(
          mode === 'new' ? `已导入为新方案「${pname}」` : mode === 'merge' ? `已合并到方案「${pname}」` : `已替换方案「${pname}」的配置`,
          { type: 'success' },
        );
      }
    } catch (err) {
      setBusy(false);
      setError(errorMessage(err));
    }
  };

  const summary = (() => {
    if (!kind) return '';
    const data = detected.data;
    if (kind === 'bundle') {
      const profiles = Array.isArray(data.profiles) ? data.profiles : [];
      return `包含 ${profiles.length} 套方案：${profiles.map((p: any) => p?.name || '未命名').join('、')}。导入后会追加为新方案。`;
    }
    if (kind === 'profile') {
      const p = data.profile;
      return `方案「${p?.name || '未命名'}」${p?.description ? ` — ${p.description}` : ''}，包含 ${Object.keys(p?.settings || {}).length} 个顶层键。`;
    }
    if (kind === 'settings' || kind === 'global') {
      const keys = Object.keys(data);
      return `包含 ${keys.length} 个顶层键：${keys.slice(0, 10).join(' ')}${keys.length > 10 ? ' …' : ''}`;
    }
    if (kind === 'mcp') {
      const servers = isPlainObject(data.mcpServers) ? Object.keys(data.mcpServers) : [];
      return `包含 ${servers.length} 个 MCP 服务器：${servers.join(' ') || '（空）'}`;
    }
    if (kind === 'keybindings') {
      const blocks = Array.isArray(data.bindings) ? data.bindings : [];
      const bindCount = blocks.reduce((n: number, b: any) => n + (isPlainObject(b?.bindings) ? Object.keys(b.bindings).length : 0), 0);
      return `包含 ${blocks.length} 个上下文块、${bindCount} 条按键绑定。`;
    }
    return '';
  })();

  const active = ws.activeProfile;

  return (
    <Modal
      title="导入配置"
      subtitle="支持 settings.json、CCCT 方案 / 方案包、.mcp.json 与 keybindings.json。选择文件、粘贴或拖入内容，自动识别类型。"
      size="xl"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <span className="foot-note">导入方案不会直接写入 Claude 配置；MCP 与键位文件会直接写入并先备份。</span>
          <button type="button" className="btn ghost" data-cancel onClick={onClose}>取消</button>
          <button type="button" className="btn primary" data-primary data-import-submit disabled={!kind || busy} onClick={() => void submit()}>
            {busy ? (
              <>
                <span className="spinner" />正在导入…
              </>
            ) : (
              <>
                <Icon name="upload" size={14} /> 导入
              </>
            )}
          </button>
        </>
      }
    >
      <div
        className="import-drop"
        id="imp-drop"
        onDragOver={(e) => {
          e.preventDefault();
          e.currentTarget.classList.add('dragover');
        }}
        onDragLeave={(e) => e.currentTarget.classList.remove('dragover')}
        onDrop={(e) => {
          e.preventDefault();
          e.currentTarget.classList.remove('dragover');
          const file = e.dataTransfer?.files?.[0];
          if (file && typeof file.text === 'function') {
            void file.text().then((t) => {
              setText(t);
              setFileName(file.name);
              setError('');
            });
          }
        }}
      >
        <div className="import-drop-top">
          <span className="import-drop-label">{fileName ? `已选择 ${fileName}` : '粘贴 JSON，或把 .json 文件拖到这里'}</span>
          <span>
            <input type="file" id="imp-file" className="file-input-hidden" accept=".json,application/json" onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void file.text().then((t) => { setText(t); setFileName(file.name); setError(''); });
            }} />
            <button type="button" className="btn small ghost" id="imp-choose" onClick={() => void chooseFile()}>
              <Icon name="file" size={14} /> 选择文件…
            </button>
          </span>
        </div>
        <textarea
          className="textarea import-textarea"
          id="imp-text"
          spellCheck={false}
          placeholder={'例如：\n{\n  "model": "sonnet",\n  "permissions": { "allow": ["Bash(npm run *)"] }\n}'}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setFileName(null);
            setError('');
          }}
        />
      </div>
      <div className="import-detected" id="imp-detected">
        {kind ? (
          <>
            <span className="hint">识别为</span>
            <span className="badge info">{KIND_LABELS[kind] || kind}</span>
          </>
        ) : detected.error ? (
          <span className="badge err">{detected.error}</span>
        ) : (
          <span className="hint">等待输入 JSON 内容…</span>
        )}
      </div>
      <div className="import-preview-summary" id="imp-summary">{summary}</div>
      <div className="import-options" id="imp-options">
        {(kind === 'settings' || kind === 'global' || kind === 'profile') && (
          <>
            <div className="span-2">
              <div className="modal-section-title">导入方式</div>
              <div className="radio-list">
                <label className="radio-row">
                  <input type="radio" name="imp-mode" value="new" checked={mode === 'new'} onChange={() => setMode('new')} />
                  <span className="radio-row-body">
                    <span className="radio-row-title">新建方案</span>
                    <span className="radio-row-desc">保存为一套新的配置方案，不覆盖现有方案。</span>
                  </span>
                </label>
                <label className="radio-row">
                  <input type="radio" name="imp-mode" value="merge" checked={mode === 'merge'} onChange={() => setMode('merge')} />
                  <span className="radio-row-body">
                    <span className="radio-row-title">合并到当前方案（{active?.name || ''}）</span>
                    <span className="radio-row-desc">对象递归合并；数组去重合并；导入内容覆盖同名标量。</span>
                  </span>
                </label>
                <label className="radio-row">
                  <input type="radio" name="imp-mode" value="replace" checked={mode === 'replace'} onChange={() => setMode('replace')} />
                  <span className="radio-row-body">
                    <span className="radio-row-title">替换当前方案（{active?.name || ''}）</span>
                    <span className="radio-row-desc">用导入内容整体替换当前方案的 settings。</span>
                  </span>
                </label>
              </div>
            </div>
            <label className="field span-2">
              <span className="field-label">新方案名称（仅新建时使用）</span>
              <input className="input" id="imp-name" placeholder={(parsedProfile?.name as string) || '留空则自动命名'} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
          </>
        )}
        {kind === 'bundle' && (
          <div className="span-2">
            <p className="section-note">方案包中的每套方案都会作为新方案导入，已有方案保持不变。导入后可在「配置方案」中查看和切换。</p>
          </div>
        )}
        {kind === 'mcp' && (
          <>
            <label className="field">
              <span className="field-label">写入到 MCP 作用域</span>
              <select className="select" id="imp-mcp-scope" value={mcpScope} onChange={(e) => setMcpScope(e.target.value)}>
                <option value="project">项目共享 · .mcp.json</option>
                <option value="user">用户全局 · ~/.claude.json mcpServers</option>
                <option value="local">项目本地 · ~/.claude.json projects[项目]</option>
              </select>
            </label>
            <div className="field">
              <span className="field-label">写入方式</span>
              <div className="radio-list">
                <label className="radio-row">
                  <input type="radio" name="imp-mode" value="replace" checked={mode === 'replace'} onChange={() => setMode('replace')} />
                  <span className="radio-row-body">
                    <span className="radio-row-title">替换</span>
                    <span className="radio-row-desc">用导入的 mcpServers 整体替换该作用域列表。</span>
                  </span>
                </label>
                <label className="radio-row">
                  <input type="radio" name="imp-mode" value="merge" checked={mode === 'merge'} onChange={() => setMode('merge')} />
                  <span className="radio-row-body">
                    <span className="radio-row-title">合并</span>
                    <span className="radio-row-desc">按服务器名合并，同名服务器由导入内容覆盖。</span>
                  </span>
                </label>
              </div>
            </div>
            <p className="modal-note span-2">MCP 文件会直接写入磁盘（写前自动备份并记录历史），校验失败会被拒绝。</p>
          </>
        )}
        {kind === 'keybindings' && (
          <div className="span-2">
            <div className="modal-section-title">写入方式</div>
            <div className="radio-list">
              <label className="radio-row">
                <input type="radio" name="imp-mode" value="replace" checked={mode === 'replace'} onChange={() => setMode('replace')} />
                <span className="radio-row-body">
                  <span className="radio-row-title">替换</span>
                  <span className="radio-row-desc">整体替换 ~/.claude/keybindings.json。</span>
                </span>
              </label>
              <label className="radio-row">
                <input type="radio" name="imp-mode" value="merge" checked={mode === 'merge'} onChange={() => setMode('merge')} />
                <span className="radio-row-body">
                  <span className="radio-row-title">合并</span>
                  <span className="radio-row-desc">同一 context 的按键合并，导入内容优先。</span>
                </span>
              </label>
            </div>
            <p className="modal-note">键位文件会直接写入 ~/.claude/keybindings.json（写前自动备份并记录历史），校验失败会被拒绝。</p>
          </div>
        )}
      </div>
      {error ? <div className="modal-error">{error}</div> : null}
    </Modal>
  );
}
