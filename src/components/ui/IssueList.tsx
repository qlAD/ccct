import type { Issue, ValidationResult } from '../../types';
import { Icon } from './Icon';

export function IssueList({
  issues,
  compact = false,
  emptyText = '没有问题。',
  onIssueClick,
  onOpenExternal,
}: {
  issues: Issue[] | null | undefined;
  compact?: boolean;
  emptyText?: string;
  onIssueClick?: (issue: Issue) => void;
  onOpenExternal?: (url: string) => void;
}) {
  if (!issues || !issues.length) {
    return (
      <div className="empty-inline">
        <Icon name="check" size={15} />
        <span>{emptyText}</span>
      </div>
    );
  }
  return (
    <ul className="issue-list">
      {issues.map((issue, idx) => {
        const iconName = issue.severity === 'error' ? 'x' : issue.severity === 'warning' ? 'alert' : 'info';
        return (
          <li
            key={`${issue.code}-${issue.path}-${idx}`}
            className={`issue issue-${issue.severity}`}
            data-path={issue.path || ''}
            data-key={issue.key || undefined}
            style={onIssueClick && issue.key ? { cursor: 'pointer' } : undefined}
            onClick={
              onIssueClick && issue.key
                ? (e) => {
                    if ((e.target as HTMLElement).closest('a')) return;
                    onIssueClick(issue);
                  }
                : undefined
            }
          >
            <span className="issue-icon">
              <Icon name={iconName} size={14} />
            </span>
            <div className="issue-body">
              <div className="issue-main">{issue.message}</div>
              <div className="issue-meta">
                <span className="issue-code">{issue.code}</span>
                {issue.path && <code className="issue-path">{issue.path}</code>}
                {!compact && issue.hint && <span className="issue-hint">{issue.hint}</span>}
                {issue.docUrl && (
                  <a
                    className="issue-link"
                    href={issue.docUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (onOpenExternal) {
                        e.preventDefault();
                        onOpenExternal(issue.docUrl!);
                      }
                    }}
                  >
                    文档 <Icon name="external" size={11} />
                  </a>
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function ValidationSummary({ validation, loading = false }: { validation: ValidationResult | null; loading?: boolean }) {
  if (loading && !validation) {
    return (
      <span className="val-pill loading">
        <span className="spinner" />
        校验中
      </span>
    );
  }
  if (!validation) return null;
  const e = validation.errors.length;
  const w = validation.warnings.length;
  const cls = e ? 'bad' : w ? 'warn' : 'good';
  return (
    <span className={`val-pill ${cls}`}>
      <Icon name={e || w ? 'alert' : 'check'} size={14} />
      {e ? `${e} 错误` : w ? `${w} 警告` : '校验通过'}
    </span>
  );
}
