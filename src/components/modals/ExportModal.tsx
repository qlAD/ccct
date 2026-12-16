import { useCallback, useEffect, useRef, useState } from 'react';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { useUI } from '../../contexts/UIContext';
import { errorMessage, exportContent, saveExportFile } from '../../lib/api';
import { copyText, highlightJson, SCOPE_LABELS } from '../../lib/utils';
import type { ExportContent } from '../../types';
import { Modal } from '../ui/Modal';
import { Icon } from '../ui/Icon';

const OPTIONS = [
  { id: 'profile', title: '当前方案', desc: '仅导出当前激活方案，可再次导入。' },
  { id: 'bundle', title: '全部方案包', desc: '打包导出所有方案，适合迁移与备份。' },
  { id: 'effective', title: '生效配置', desc: '合并磁盘上的用户 / 项目 / 本地 / 托管层后的最终 settings。' },
  { id: 'scope', title: '作用域当前文件', desc: '原样导出某个作用域配置文件的内容。' },
];

export function ExportModal({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const ui = useUI();
  const [option, setOption] = useState('profile');
  const [scope, setScope] = useState<string>(ws.targetScope || 'user');
  const [loading, setLoading] = useState(true);
  const [current, setCurrent] = useState<(ExportContent & { text: string }) | null>(null);
  const [saving, setSaving] = useState(false);
  const seqRef = useRef(0);

  const load = useCallback(
    async (what: string, targetScope: string) => {
      const mySeq = ++seqRef.current;
      setLoading(true);
      setCurrent(null);
      try {
        await ws.flushSave();
        const p = ws.activeProfile;
        const res = await exportContent({ what, profileId: p?.id, scope: targetScope });
        if (mySeq !== seqRef.current) return;
        const text = JSON.stringify(res.data, null, 2) + '\n';
        setCurrent({ ...res, text });
      } catch (err) {
        if (mySeq !== seqRef.current) return;
        setCurrent(null);
        setLoading(false);
        ui.toast(errorMessage(err), { type: 'error' });
        return;
      }
      setLoading(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ws.activeProfileId],
  );

  useEffect(() => {
    void load(option, scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [option, scope]);

  const copy = async () => {
    if (!current) return;
    const ok = await copyText(current.text);
    ui.toast(ok ? '已复制导出内容到剪贴板' : '复制失败，请手动选择文本复制', { type: ok ? 'success' : 'error' });
  };
  const save = async () => {
    if (!current || saving) return;
    setSaving(true);
    try {
      const saved = await saveExportFile(current.filename, current.text);
      if (saved) ui.toast(`已保存到 ${saved}`, { type: 'success', duration: 4000 });
    } catch (err) {
      ui.toast(`保存失败：${errorMessage(err)}`, { type: 'error', duration: 6000 });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="导出配置"
      subtitle="导出为 JSON 文件，可用于备份、分享或再次导入。"
      size="xl"
      onClose={onClose}
      footer={
        <>
          <span className="foot-note" id="exp-foot-note">
            {current ? `${current.filename} · ${(current.text.length / 1024).toFixed(1)} KB` : loading ? '正在生成…' : ''}
          </span>
          <button type="button" className="btn ghost" data-cancel onClick={onClose}>关闭</button>
          <button type="button" className="btn ghost" data-copy disabled={loading || !current} onClick={() => void copy()}>
            <Icon name="copy" size={14} /> 复制 JSON
          </button>
          <button type="button" className="btn primary" data-download disabled={loading || !current || saving} onClick={() => void save()}>
            {saving ? (
              <>
                <span className="spinner" />正在保存…
              </>
            ) : (
              <>
                <Icon name="download" size={14} /> 保存文件…
              </>
            )}
          </button>
        </>
      }
    >
      <div className="export-layout">
        <div className="export-options">
          {OPTIONS.map((o) => (
            <button type="button" key={o.id} className={`export-option ${o.id === option ? 'active' : ''}`} data-exp-option={o.id} onClick={() => setOption(o.id)}>
              <strong>{o.title}</strong>
              <span>{o.desc}</span>
            </button>
          ))}
          <div className="export-scope-row" hidden={option !== 'scope'}>
            <span className="hint">作用域</span>
            <select className="select" id="exp-scope" value={scope} onChange={(e) => setScope(e.target.value)}>
              {['user', 'project', 'local', 'global', 'managed'].map((s) => (
                <option value={s} key={s}>
                  {SCOPE_LABELS[s] || s}
                </option>
              ))}
            </select>
          </div>
          <p className="hint">当前方案：{ws.activeProfile?.name || '—'}</p>
          <p className="hint">生效配置来自磁盘上已写入的文件，不会包含尚未应用的方案草稿。</p>
        </div>
        <div className="export-preview">
          <div className="export-preview-head">
            <code id="exp-filename">{loading ? '生成中…' : current?.filename || '导出失败'}</code>
            <span id="exp-meta">{loading ? <span className="spinner" /> : ''}</span>
          </div>
          <pre
            className="code-block"
            id="exp-pre"
            dangerouslySetInnerHTML={{ __html: loading ? '正在生成导出内容…' : highlightJson(current?.text || '') }}
          />
        </div>
      </div>
    </Modal>
  );
}
