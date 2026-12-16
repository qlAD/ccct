import { useState } from 'react';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { useModals } from '../../contexts/ModalsContext';
import { useUI } from '../../contexts/UIContext';
import { errorMessage, exportContent, saveExportFile } from '../../lib/api';
import { navigate, SCOPE_FULL_LABELS, SCOPE_LABELS, timeAgo } from '../../lib/utils';
import type { Profile, Scope } from '../../types';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';

const SCOPES: Scope[] = ['user', 'project', 'local', 'global'];

function NewSchemeModal({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const ui = useUI();
  const templates = ws.catalog?.templates || [];
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [tags, setTags] = useState('');
  const [template, setTemplate] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const tpl = templates.find((t) => t.id === template);
  const submit = async () => {
    setError('');
    if (!name.trim()) {
      setError('请输入方案名称。');
      return;
    }
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        name: name.trim(),
        description: desc,
        tags: tags.split(',').map((s) => s.trim()).filter(Boolean),
      };
      if (template) payload.templateId = template;
      else payload.settings = {};
      const p = await ws.createProfile(payload, { activate: true });
      onClose();
      ui.toast(`已创建并切换到方案「${p.name}」`, { type: 'success' });
    } catch (err) {
      setBusy(false);
      setError(errorMessage(err));
    }
  };
  return (
    <Modal
      title="新建配置方案"
      subtitle="创建后可继续在配置项、权限、Hooks 等面板中编辑，再应用到目标作用域。"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>取消</button>
          <button type="button" className="btn primary" data-primary data-create disabled={busy} onClick={() => void submit()}>
            {busy ? <><span className="spinner" />正在创建…</> : <><Icon name="plus" size={14} /> 创建并编辑</>}
          </button>
        </>
      }
    >
      <form
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="field span-2">
          <span className="field-label">方案名称 <span className="req">*</span></span>
          <input className="input" id="scheme-new-name" placeholder="例如：后端 API 开发" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <label className="field span-2">
          <span className="field-label">说明</span>
          <textarea className="textarea" id="scheme-new-desc" rows={2} placeholder="这套方案适合什么场景？" value={desc} onChange={(e) => setDesc(e.target.value)} />
        </label>
        <label className="field span-2">
          <span className="field-label">标签（逗号分隔）</span>
          <input className="input" id="scheme-new-tags" placeholder="例如：日常, 后端" value={tags} onChange={(e) => setTags(e.target.value)} />
        </label>
        <label className="field span-2">
          <span className="field-label">初始内容</span>
          <select className="select" id="scheme-new-template" value={template} onChange={(e) => setTemplate(e.target.value)}>
            <option value="">空白方案（从零开始）</option>
            {templates.map((t) => (
              <option value={t.id} key={t.id}>
                模板：{t.name}（{Object.keys(t.settings || {}).length} 个顶层键）
              </option>
            ))}
          </select>
        </label>
        <div className="field-help span-2">{tpl ? tpl.description : '空白方案不包含任何配置键；创建后可在「配置项」中逐项添加。'}</div>
        {error && <div className="modal-error span-2">{error}</div>}
      </form>
    </Modal>
  );
}

function FromScopeModal({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const ui = useUI();
  const [scope, setScope] = useState<Scope>('user');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setError('');
    setBusy(true);
    try {
      const p = await ws.fromScope(scope, name.trim() || undefined);
      onClose();
      ui.toast(`已从 ${SCOPE_LABELS[scope] || scope} 配置创建方案「${p.name}」并切换`, { type: 'success' });
    } catch (err) {
      setBusy(false);
      setError(errorMessage(err));
    }
  };
  return (
    <Modal
      title="从磁盘读取现有配置"
      subtitle="读取一个作用域当前的配置文件，保存为新方案并设为当前方案。原文件不会被修改。"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>取消</button>
          <button type="button" className="btn primary" data-primary data-read disabled={busy} onClick={() => void submit()}>
            {busy ? <><span className="spinner" />正在读取…</> : <><Icon name="file" size={14} /> 读取并创建方案</>}
          </button>
        </>
      }
    >
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="field span-2">
          <span className="field-label">来源作用域</span>
          <div className="radio-list">
            {SCOPES.map((s) => {
              const info = ws.scopes[s];
              const pathText = info?.filePath || '';
              const stateText = !info?.exists ? '文件不存在（不能作为来源）' : info.parseError ? `不是合法 JSON：${info.parseError}` : `存在 · ${Object.keys(info.settings || {}).length} 个键`;
              return (
                <label className="radio-row" key={s}>
                  <input type="radio" name="from-scope" value={s} checked={scope === s} onChange={() => setScope(s)} />
                  <span className="radio-row-body">
                    <span className="radio-row-title">{SCOPE_FULL_LABELS[s]}</span>
                    <span className="radio-row-desc">{pathText ? `${pathText} · ` : ''}{stateText}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </div>
        <label className="field span-2">
          <span className="field-label">方案名称（可选）</span>
          <input className="input" id="scheme-scope-name" placeholder="留空自动命名，例如：项目配置 · 12-16 14:30" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {error && <div className="modal-error span-2">{error}</div>}
      </form>
    </Modal>
  );
}

function EditSchemeModal({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const ws = useWorkspace();
  const ui = useUI();
  const [name, setName] = useState(profile.name);
  const [desc, setDesc] = useState(profile.description || '');
  const [tags, setTags] = useState((profile.tags || []).join(', '));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setError('');
    if (!name.trim()) {
      setError('方案名称不能为空。');
      return;
    }
    setBusy(true);
    try {
      await ws.updateProfileMeta(profile.id, {
        name: name.trim(),
        description: desc,
        tags: tags.split(',').map((s) => s.trim()).filter(Boolean),
      });
      onClose();
      ui.toast('已更新方案信息', { type: 'success' });
    } catch (err) {
      setBusy(false);
      setError(errorMessage(err));
    }
  };
  return (
    <Modal
      title="编辑方案信息"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>取消</button>
          <button type="button" className="btn primary" data-primary data-save disabled={busy} onClick={() => void submit()}>
            {busy ? <><span className="spinner" />正在保存…</> : <><Icon name="save" size={14} /> 保存</>}
          </button>
        </>
      }
    >
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="field span-2">
          <span className="field-label">方案名称 <span className="req">*</span></span>
          <input className="input" id="scheme-edit-name" value={name} autoComplete="off" autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field span-2">
          <span className="field-label">说明</span>
          <textarea className="textarea" id="scheme-edit-desc" rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} />
        </label>
        <label className="field span-2">
          <span className="field-label">标签（逗号分隔）</span>
          <input className="input" id="scheme-edit-tags" value={tags} onChange={(e) => setTags(e.target.value)} />
        </label>
        {error && <div className="modal-error span-2">{error}</div>}
      </form>
    </Modal>
  );
}

function DuplicateModal({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const ws = useWorkspace();
  const ui = useUI();
  const [name, setName] = useState(`${profile.name} 副本`);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setError('');
    setBusy(true);
    try {
      const p = await ws.duplicateProfile(profile.id, name.trim() || `${profile.name} 副本`);
      onClose();
      ui.toast(`已复制为方案「${p.name}」`, { type: 'success' });
    } catch (err) {
      setBusy(false);
      setError(errorMessage(err));
    }
  };
  return (
    <Modal
      title="复制配置方案"
      size="small"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>取消</button>
          <button type="button" className="btn primary" data-primary disabled={busy} onClick={() => void submit()}>
            {busy ? <><span className="spinner" />复制中…</> : '复制'}
          </button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          <span className="field-label">新方案名称</span>
          <input className="input" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        {error && <div className="modal-error">{error}</div>}
      </form>
    </Modal>
  );
}

export function SchemesView() {
  const ws = useWorkspace();
  const modals = useModals();
  const ui = useUI();
  const [newOpen, setNewOpen] = useState(false);
  const [fromScopeOpen, setFromScopeOpen] = useState(false);
  const [editing, setEditing] = useState<Profile | null>(null);
  const [duplicating, setDuplicating] = useState<Profile | null>(null);

  const activate = async (id: string) => {
    try {
      await ws.activateProfile(id);
      const p = ws.profiles.find((x) => x.id === id);
      ui.toast(`已切换到方案「${p?.name || ''}」`, { type: 'success' });
    } catch (err) {
      ui.toast(errorMessage(err), { type: 'error' });
    }
  };
  const exportOne = async (p: Profile) => {
    try {
      const res = await exportContent({ what: 'profile', profileId: p.id });
      const text = JSON.stringify(res.data, null, 2) + '\n';
      const savedPath = await saveExportFile(res.filename, text);
      if (savedPath) ui.toast(`已导出「${p.name}」到 ${savedPath}`, { type: 'success', duration: 4000 });
    } catch (err) {
      ui.toast(errorMessage(err), { type: 'error' });
    }
  };
  const remove = async (p: Profile) => {
    const ok = await ui.confirm({
      title: '删除配置方案？',
      message: `将删除方案「${p.name}」及其配置草稿。已写入 Claude Code 配置文件的设置不会受影响。`,
      detail: ws.activeProfileId === p.id ? '这是当前方案，删除后会自动切换到另一套方案。' : '',
      confirmLabel: '删除方案',
      danger: true,
    });
    if (!ok) return;
    try {
      await ws.deleteProfile(p.id);
      ui.toast(`已删除方案「${p.name}」`, { type: 'success' });
    } catch (err) {
      ui.toast(errorMessage(err), { type: 'error' });
    }
  };

  const active = ws.activeProfile;
  return (
    <div className="view-inner schemes-view">
      <header className="page-head">
        <div>
          <h1 className="page-title">配置方案</h1>
          <p className="lede">
            把不同的工作方式保存成多套方案，按需切换并一键应用到用户、项目或本地作用域。当前正在编辑：<b>{active?.name || '—'}</b>；共 {ws.profiles.length} 套方案。
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn ghost" data-schemes-from-scope onClick={() => setFromScopeOpen(true)}>
            <Icon name="file" size={14} /> 从磁盘读取配置
          </button>
          <button type="button" className="btn ghost" data-schemes-import onClick={() => modals.openImport()}>
            <Icon name="upload" size={14} /> 导入方案包
          </button>
          <button type="button" className="btn primary" data-scheme-new onClick={() => setNewOpen(true)}>
            <Icon name="plus" size={14} /> 新建方案
          </button>
        </div>
      </header>
      <div className="scheme-list" id="scheme-list">
        {ws.profiles.map((p, idx) => {
          const isActive = p.id === ws.activeProfileId;
          const keys = Object.keys(p.settings || {}).length;
          const applied = Object.keys(p.applied || {});
          return (
            <article className={`scheme-row ${isActive ? 'active' : ''}`} data-scheme-row={p.id} key={p.id}>
              <div className={`scheme-spine spine-${idx % 5}`} />
              <div className="scheme-body">
                <div className="scheme-row-head">
                  <h2 className="scheme-row-name">{p.name}</h2>
                  {isActive ? <span className="stamp-current">当前方案</span> : null}
                  {p.dirty ? <span className="state-chip dirty">未应用修改</span> : <span className="state-chip ok">已应用到配置</span>}
                  {p.templateId ? <span className="mini-tag">内置模板</span> : null}
                </div>
                <p className="scheme-row-desc">{p.description || '还没有说明。'}</p>
                <div className="scheme-row-meta">
                  <span><code>{keys}</code> 个顶层键</span>
                  <span>更新于 {timeAgo(p.updatedAt)}</span>
                  {applied.length ? <span>已应用：{applied.map((s) => SCOPE_LABELS[s] || s).join('、')}</span> : <span>尚未应用</span>}
                  {p.tags?.length ? (
                    <span className="tag-row">
                      {p.tags.map((t) => (
                        <span className="tag" key={t}>{t}</span>
                      ))}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="scheme-row-actions">
                {isActive ? (
                  <a className="btn small primary" href="#/settings" onClick={(e) => { e.preventDefault(); navigate('settings'); }}>
                    <Icon name="edit" size={13} /> 继续编辑
                  </a>
                ) : (
                  <button type="button" className="btn small primary" data-scheme-activate={p.id} onClick={() => void activate(p.id)}>
                    设为当前
                  </button>
                )}
                <button type="button" className="btn small ghost" data-scheme-edit={p.id} onClick={() => setEditing(p)}>
                  <Icon name="edit" size={13} /> 编辑信息
                </button>
                <button type="button" className="btn small ghost" data-scheme-duplicate={p.id} onClick={() => setDuplicating(p)}>
                  <Icon name="copy" size={13} /> 复制
                </button>
                <button type="button" className="btn small ghost" data-scheme-export={p.id} onClick={() => void exportOne(p)}>
                  <Icon name="download" size={13} /> 导出
                </button>
                <button
                  type="button"
                  className="btn small ghost danger"
                  data-scheme-delete={p.id}
                  disabled={ws.profiles.length <= 1}
                  title={ws.profiles.length <= 1 ? '至少保留一套方案' : undefined}
                  aria-label={`删除方案 ${p.name}`}
                  onClick={() => void remove(p)}
                >
                  <Icon name="trash" size={13} /> 删除
                </button>
              </div>
            </article>
          );
        })}
      </div>
      <div className="section-note">
        切换“当前方案”只会改变正在编辑的方案，不会写入 Claude Code 的配置文件。要把方案真正写入磁盘，请使用顶部的「应用…」按钮或「预览与应用」页面。
      </div>
      {newOpen && <NewSchemeModal onClose={() => setNewOpen(false)} />}
      {fromScopeOpen && <FromScopeModal onClose={() => setFromScopeOpen(false)} />}
      {editing && <EditSchemeModal profile={editing} onClose={() => setEditing(null)} />}
      {duplicating && <DuplicateModal profile={duplicating} onClose={() => setDuplicating(null)} />}
    </div>
  );
}
