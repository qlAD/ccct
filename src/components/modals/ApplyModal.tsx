import { useCallback, useEffect, useRef, useState } from 'react';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { useUI } from '../../contexts/UIContext';
import { errorMessage, previewApply } from '../../lib/api';
import { cloneJson, focusSetting, SCOPE_FULL_LABELS, SCOPE_LABELS, shortPath } from '../../lib/utils';
import type { PreviewResponse, Scope } from '../../types';
import { Modal } from '../ui/Modal';
import { Icon } from '../ui/Icon';
import { DiffView } from '../ui/DiffView';
import { IssueList, ValidationSummary } from '../ui/IssueList';

const SCOPES: Scope[] = ['user', 'project', 'local', 'global'];

export function ApplyModal({ initialScope, onClose }: { initialScope?: Scope; onClose: () => void }) {
  const ws = useWorkspace();
  const ui = useUI();
  const [scope, setScope] = useState<Scope>(initialScope || ws.targetScope || 'user');
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seqRef = useRef(0);

  const load = useCallback(
    async (targetScope: Scope) => {
      const seq = ++seqRef.current;
      setLoading(true);
      setError(null);
      setPreview(null);
      try {
        await ws.flushSave();
        const p = ws.activeProfile;
        if (!p) throw new Error('没有可应用的配置方案。');
        const settings = cloneJson(ws.draft || {});
        const res = await previewApply({ profileId: p.id, settings, scope: targetScope });
        if (seq !== seqRef.current) return;
        setPreview(res);
      } catch (err) {
        if (seq !== seqRef.current) return;
        setError(errorMessage(err));
      }
      setLoading(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ws.activeProfileId, ws.draft],
  );

  useEffect(() => {
    void load(scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const confirm = async () => {
    if (busy || !preview?.canApply) return;
    setBusy(true);
    try {
      const name = ws.activeProfile?.name || '方案';
      const res = await ws.applyCurrent(scope);
      onClose();
      ui.toast(`已应用「${name}」到 ${SCOPE_LABELS[scope]}`, {
        type: 'success',
        duration: 7000,
        action: {
          label: '撤销',
          onClick: async () => {
            try {
              await ws.rollbackHistory(res.historyId);
              ui.toast('已回滚本次应用', { type: 'info' });
            } catch (err) {
              ui.toast(`回滚失败：${errorMessage(err)}`, { type: 'error', duration: 6000 });
            }
          },
        },
      });
    } catch (err) {
      setBusy(false);
      setError(errorMessage(err));
      const details = (err as { details?: { validation?: PreviewResponse['validation'] } })?.details;
      if (details?.validation) {
        setPreview((cur) => (cur ? { ...cur, validation: details.validation!, canApply: false } : cur));
      }
    }
  };

  const v = preview?.validation;

  return (
    <Modal
      title="应用配置方案"
      subtitle="选择目标作用域并检查将要写入的内容。写入前会自动备份，可随时回滚。"
      size="xl"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <span className="foot-note">写前备份存入 {ws.workspace?.dataDir ? shortPath(ws.workspace.dataDir, ws.workspace.home) : 'ccct'}/ccct.db；校验错误会阻止写入。</span>
          <button type="button" className="btn ghost" data-cancel onClick={onClose}>取消</button>
          <button
            type="button"
            className="btn primary"
            data-primary
            data-confirm
            disabled={busy || loading || !preview?.canApply}
            onClick={() => void confirm()}
          >
            {busy ? (
              <>
                <span className="spinner" />正在写入…
              </>
            ) : (
              <>
                <Icon name="play" size={14} /> 确认应用
              </>
            )}
          </button>
        </>
      }
    >
      <div className="apply-scope-row">
        <div className="seg" role="group" aria-label="目标作用域">
          {SCOPES.map((s) => (
            <button
              type="button"
              key={s}
              className={`seg-btn ${s === scope ? 'active' : ''}`}
              data-apply-scope={s}
              disabled={busy}
              onClick={() => {
                if (busy || s === scope) return;
                setScope(s);
                ws.setTargetScope(s);
                void load(s);
              }}
            >
              {SCOPE_LABELS[s]}
            </button>
          ))}
        </div>
        {preview && v ? (
          <span className={`badge ${preview.canApply ? (v.warnings.length ? 'warn' : 'ok') : 'err'}`}>
            {preview.canApply ? (v.warnings.length ? `${v.warnings.length} 个警告` : '校验通过') : `${v.errors.length} 个错误`}
          </span>
        ) : null}
      </div>
      {loading ? (
        <div className="loading-block">
          <span className="spinner" />正在生成预览…
        </div>
      ) : error && !preview ? (
        <div className="modal-error" style={{ display: 'block' }}>{error}</div>
      ) : preview && v ? (
        <div className="apply-preview-body">
          {error ? <div className="modal-error" style={{ display: 'block' }}>{error}</div> : null}
          <div className="modal-section">
            <div className="modal-section-title">写入目标 · {preview.scopeLabel}</div>
            <div className="apply-target">
              <code>{shortPath(preview.target, ws.workspace?.home)}</code>
              <span>
                {preview.exists
                  ? preview.isSymlink
                    ? '现有文件（符号链接，将写入其指向的真实文件）'
                    : '现有文件将被替换，原内容先备份'
                  : '文件尚不存在，将新建'}{' '}
                · 写入后共 {preview.keyCount} 个键
              </span>
            </div>
            {preview.parseError ? (
              <div className="modal-error">
                当前文件不是合法 JSON（{preview.parseError}）
                {scope === 'global' ? '，无法安全合并。' : '，应用时会替换它并先备份原文件。'}
              </div>
            ) : null}
            {preview.ignoredKeys.length ? (
              <div className="apply-ignored" style={{ marginTop: 8 }}>
                以下键仅对其它作用域生效，写入 {scope} 时会被忽略：
                {preview.ignoredKeys.map((k) => (
                  <code key={k}>{k}</code>
                ))}
              </div>
            ) : null}
            {scope === 'global' ? (
              <p className="modal-note">
                全局作用域只把「全局配置」键（如 autoConnectIde、copyOnSelect 等）合并进 ~/.claude.json，账号、项目与 MCP 等其它字段保持不变。
              </p>
            ) : null}
          </div>
          {v.issues.length ? (
            <div className="modal-section">
              <div className="modal-section-title">
                校验结果 <ValidationSummary validation={v} />
              </div>
              <IssueList issues={v.issues.slice(0, 8)} compact onOpenExternal={ws.openExternal} />
              {v.issues.length > 8 ? <p className="hint">还有 {v.issues.length - 8} 条问题，可在“校验结果”中查看全部。</p> : null}
            </div>
          ) : null}
          {preview.diff && preview.diff.changes.length ? (
            <div className="modal-section">
              <div className="modal-section-title">
                文件差异 · +{preview.diff.additions} / -{preview.diff.deletions} 行 · {preview.diff.changes.length} 项
              </div>
              <DiffView diff={preview.diff} />
            </div>
          ) : (
            <div className="diff-empty">
              <Icon name="check" size={16} />
              <span>目标文件已经与方案内容一致，应用不会产生内容变化。</span>
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  );
}

export function ValidationModal({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const [scope, setScope] = useState<Scope>(() => (ws.targetScope in SCOPE_FULL_LABELS ? ws.targetScope : 'user'));
  const [validation, setValidation] = useState(ws.validation);
  const [loading, setLoading] = useState(ws.validationLoading);

  useEffect(() => {
    setValidation(ws.validation);
    setLoading(ws.validationLoading);
  }, [ws.validation, ws.validationLoading]);

  const switchScope = async (s: Scope) => {
    if (s === scope) return;
    setScope(s);
    ws.setTargetScope(s);
    setLoading(true);
    const res = await ws.validateNow();
    if (res) setValidation(res);
    setLoading(false);
  };

  const v = validation;
  const e = v?.errors.length ?? 0;
  const w = v?.warnings.length ?? 0;
  const i = v?.infos.length ?? 0;

  return (
    <Modal
      title="校验结果"
      subtitle="校验当前方案在目标作用域下是否合法。点击带键名的问题可跳转到对应配置项。"
      size="wide"
      onClose={onClose}
      footer={
        <button type="button" className="btn ghost" onClick={onClose}>
          关闭
        </button>
      }
    >
      <div className="val-modal-top">
        <div className="seg" role="group" aria-label="目标作用域">
          {SCOPES.map((s) => (
            <button type="button" key={s} className={`seg-btn ${s === scope ? 'active' : ''}`} data-val-scope={s} onClick={() => void switchScope(s)}>
              {SCOPE_LABELS[s]}
            </button>
          ))}
        </div>
        <div className="apply-summary-line">
          {v ? (
            <span className={`badge ${e ? 'err' : w ? 'warn' : 'ok'}`}>
              {e ? `${e} 个错误` : w ? `${w} 个警告` : '校验通过'}
            </span>
          ) : null}
          <span>目标作用域：{SCOPE_FULL_LABELS[scope] || scope}</span>
          {loading ? (
            <span className="hint">
              <span className="spinner" /> 更新中…
            </span>
          ) : null}
        </div>
      </div>
      {!v ? (
        <div className="loading-block">
          <span className="spinner" />正在校验…
        </div>
      ) : (
        <div className="val-modal-list">
          {e ? (
            <>
              <div className="val-group-title">
                <Icon name="alert" size={13} /> 错误（必须修正才能应用）
              </div>
              <IssueList
                issues={v.errors}
                onOpenExternal={ws.openExternal}
                onIssueClick={(issue) => {
                  if (issue.key) {
                    onClose();
                    window.setTimeout(() => focusSetting(issue.key!), 0);
                  }
                }}
              />
            </>
          ) : null}
          {w ? (
            <>
              <div className="val-group-title">
                <Icon name="alert" size={13} /> 警告（不阻止应用，但请确认影响）
              </div>
              <IssueList
                issues={v.warnings}
                onOpenExternal={ws.openExternal}
                onIssueClick={(issue) => {
                  if (issue.key) {
                    onClose();
                    window.setTimeout(() => {
                      focusSetting(issue.key!);
                    }, 0);
                  }
                }}
              />
            </>
          ) : null}
          {i ? (
            <>
              <div className="val-group-title">
                <Icon name="info" size={13} /> 提示
              </div>
              <IssueList
                issues={v.infos}
                onOpenExternal={ws.openExternal}
                onIssueClick={(issue) => {
                  if (issue.key) {
                    onClose();
                    window.setTimeout(() => {
                      focusSetting(issue.key!);
                    }, 0);
                  }
                }}
              />
            </>
          ) : null}
          {!e && !w && !i ? (
            <div className="diff-empty">
              <Icon name="check" size={16} />
              <span>在「{SCOPE_FULL_LABELS[scope]}」作用域下没有发现问题。</span>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
