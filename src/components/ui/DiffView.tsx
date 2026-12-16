import type { DiffResult } from '../../types';
import { Icon } from './Icon';

export function DiffView({ diff, emptyText = '内容一致，无需变更。' }: { diff: DiffResult | null | undefined; emptyText?: string }) {
  const lines = diff?.lines ?? [];
  if (!diff || !lines.some((l) => l.type !== 'context')) {
    return (
      <div className="diff-empty">
        <Icon name="check" size={16} />
        <span>{emptyText}</span>
      </div>
    );
  }
  return (
    <div className="diff-view" role="region" aria-label="配置差异">
      {lines.map((l, i) => {
        if (l.type === 'hunk') {
          return (
            <div key={i} className="diff-row diff-hunk">
              <span className="diff-gutter" />
              <span className="diff-gutter" />
              <span className="diff-sign" />
              <span className="diff-text">{l.text}</span>
            </div>
          );
        }
        const sign = l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' ';
        return (
          <div key={i} className={`diff-row diff-${l.type}`}>
            <span className="diff-gutter">{l.oldNo ?? ''}</span>
            <span className="diff-gutter">{l.newNo ?? ''}</span>
            <span className="diff-sign">{sign}</span>
            <span className="diff-text">{l.text || ' '}</span>
          </div>
        );
      })}
    </div>
  );
}
