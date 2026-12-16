import type { HistoryEntry } from '../../types';
import { hms } from '../../lib/utils';
import { Icon } from './Icon';

const ACTION_LABELS: Record<string, string> = {
  apply: '应用方案',
  rollback: '回滚',
  mcp: '保存 MCP',
  keybindings: '保存键位',
};

export function historyDescription(entry: HistoryEntry): string {
  const summary = entry.summary || {};
  if (entry.action === 'apply') {
    return `${entry.profileName || '方案'} → ${entry.scope}${summary.changes !== undefined ? ` · ${summary.changes} 项变更` : ''}`;
  }
  if (entry.action === 'rollback') return `恢复历史 ${entry.rollbackOf || ''}`;
  if (entry.action === 'mcp') return `${entry.scope || ''}${summary.servers !== undefined ? ` · ${summary.servers} 个服务器` : ''}`;
  if (entry.action === 'keybindings') return `${summary.blocks ?? ''} 个上下文块`;
  return entry.action;
}

export function HistoryRow({
  entry,
  compact = false,
  onRollback,
}: {
  entry: HistoryEntry;
  compact?: boolean;
  onRollback?: (id: string) => void;
}) {
  const target = Array.isArray(entry.target) ? entry.target.join(', ') : entry.target || '';
  return (
    <div className="history-row" data-history-id={entry.id}>
      <span className={`history-action action-${entry.action}`}>{ACTION_LABELS[entry.action] || entry.action}</span>
      <div className="history-main">
        <div className="history-desc">{historyDescription(entry)}</div>
        <div className="history-meta">
          <code className="mono-sm">{target}</code> · {hms(entry.at)} · 备份 {entry.backupId || '—'}
        </div>
      </div>
      {!compact && (
        <button
          type="button"
          className="btn tiny ghost"
          data-history-rollback={entry.id}
          disabled={!entry.backupId}
          onClick={() => onRollback?.(entry.id)}
        >
          <Icon name="undo" size={13} />
          回滚
        </button>
      )}
    </div>
  );
}
