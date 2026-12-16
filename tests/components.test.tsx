import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Icon } from '../src/components/ui/Icon';
import { IssueList, ValidationSummary } from '../src/components/ui/IssueList';
import { DiffView } from '../src/components/ui/DiffView';
import { HistoryRow, historyDescription } from '../src/components/ui/HistoryRow';
import { JsonEditor } from '../src/components/ui/JsonEditor';
import { Modal } from '../src/components/ui/Modal';
import type { DiffResult, HistoryEntry, Issue, ValidationResult } from '../src/types';

function makeIssue(over: Partial<Issue> = {}): Issue {
  return { severity: 'error', code: 'TEST_CODE', path: 'model', message: '测试问题', ...over };
}

function makeValidation(over: Partial<ValidationResult> = {}): ValidationResult {
  return {
    ok: true,
    issues: [],
    errors: [],
    warnings: [],
    infos: [],
    byPath: {},
    stats: { errors: 0, warnings: 0, infos: 0 },
    ...over,
  };
}

beforeEach(() => {
  const root = document.createElement('div');
  root.id = 'modal-root';
  document.body.appendChild(root);
});

afterEach(() => {
  cleanup();
  document.getElementById('modal-root')?.remove();
  document.getElementById('toast-root')?.remove();
});

describe('Icon', () => {
  it('renders an svg with size and class', () => {
    const { container } = render(<Icon name="check" size={20} className="extra" />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('width', '20');
    expect(svg).toHaveAttribute('height', '20');
    expect(svg).toHaveClass('icon', 'extra');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('IssueList', () => {
  it('renders an empty state when there are no issues', () => {
    render(<IssueList issues={null} emptyText="很好" />);
    expect(screen.getByText('很好')).toBeInTheDocument();
  });

  it('renders issues and calls onIssueClick only for keyed issues', () => {
    const onIssueClick = vi.fn();
    const keyed = makeIssue({ key: 'model', message: '键问题' });
    const unkeyed = makeIssue({ key: undefined, path: 'hooks', message: '结构问题', severity: 'warning' });
    render(<IssueList issues={[keyed, unkeyed]} onIssueClick={onIssueClick} />);
    fireEvent.click(screen.getByText('键问题'));
    expect(onIssueClick).toHaveBeenCalledWith(keyed);
    fireEvent.click(screen.getByText('结构问题'));
    expect(onIssueClick).toHaveBeenCalledTimes(1);
    expect(screen.getByText('键问题').closest('li')).toHaveClass('issue-error');
  });

  it('opens documentation links without triggering row click', () => {
    const onIssueClick = vi.fn();
    const onOpenExternal = vi.fn();
    const issue = makeIssue({ key: 'model', docUrl: 'https://example.com/doc' });
    render(<IssueList issues={[issue]} onIssueClick={onIssueClick} onOpenExternal={onOpenExternal} />);
    fireEvent.click(screen.getByText('文档'));
    expect(onOpenExternal).toHaveBeenCalledWith('https://example.com/doc');
    expect(onIssueClick).not.toHaveBeenCalled();
  });
});

describe('ValidationSummary', () => {
  it('shows loading, empty, error, warning and ok states', () => {
    const { rerender } = render(<ValidationSummary validation={null} loading />);
    expect(screen.getByText('校验中')).toBeInTheDocument();
    rerender(<ValidationSummary validation={null} />);
    expect(document.querySelector('.val-pill')).toBeNull();
    rerender(<ValidationSummary validation={makeValidation({ errors: [makeIssue()] })} />);
    expect(screen.getByText('1 错误')).toBeInTheDocument();
    expect(document.querySelector('.val-pill')).toHaveClass('bad');
    rerender(<ValidationSummary validation={makeValidation({ warnings: [makeIssue({ severity: 'warning' })] })} />);
    expect(screen.getByText('1 警告')).toBeInTheDocument();
    expect(document.querySelector('.val-pill')).toHaveClass('warn');
    rerender(<ValidationSummary validation={makeValidation()} />);
    expect(screen.getByText('校验通过')).toBeInTheDocument();
    expect(document.querySelector('.val-pill')).toHaveClass('good');
  });
});

describe('DiffView', () => {
  const emptyDiff: DiffResult = { changes: [], lines: [{ type: 'context', text: '{}' }], additions: 0, deletions: 0, hunks: 0, changed: false };

  it('shows the empty message when nothing changed', () => {
    render(<DiffView diff={emptyDiff} emptyText="没有变化" />);
    expect(screen.getByText('没有变化')).toBeInTheDocument();
  });

  it('renders hunks and changed lines', () => {
    const diff: DiffResult = {
      ...emptyDiff,
      changed: true,
      additions: 1,
      deletions: 1,
      hunks: 1,
      lines: [
        { type: 'hunk', text: '@@ -1,1 +1,1 @@' },
        { type: 'del', text: '"a": 1', oldNo: 1 },
        { type: 'add', text: '"a": 2', newNo: 1 },
        { type: 'context', text: '}' },
      ],
    };
    const { container } = render(<DiffView diff={diff} />);
    expect(screen.getByText('@@ -1,1 +1,1 @@')).toBeInTheDocument();
    expect(container.querySelector('.diff-del')).not.toBeNull();
    expect(container.querySelector('.diff-add')).not.toBeNull();
    expect(container.querySelectorAll('.diff-row')).toHaveLength(4);
    expect(container.querySelector('.diff-add .diff-sign')?.textContent).toBe('+');
  });
});

describe('HistoryRow', () => {
  it('describes entries and triggers rollback only when a backup exists', () => {
    const entry: HistoryEntry = {
      id: 'h1',
      at: '2026-12-16T10:00:00.000Z',
      action: 'apply',
      profileName: '方案 A',
      scope: 'user',
      target: '/home/u/.claude/settings.json',
      backupId: 'b1',
      summary: { changes: 3 },
    };
    expect(historyDescription(entry)).toBe('方案 A → user · 3 项变更');
    const onRollback = vi.fn();
    const { rerender } = render(<HistoryRow entry={entry} onRollback={onRollback} />);
    expect(screen.getByText('应用方案')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /回滚/ }));
    expect(onRollback).toHaveBeenCalledWith('h1');

    rerender(<HistoryRow entry={{ ...entry, backupId: undefined }} onRollback={onRollback} />);
    expect(screen.getByRole('button', { name: /回滚/ })).toBeDisabled();
  });
});

describe('JsonEditor', () => {
  it('accepts valid JSON on blur and reports parsed value', () => {
    const onChange = vi.fn();
    render(<JsonEditor value={{ a: 1 }} onChange={onChange} />);
    const textarea = screen.getByRole('textbox');
    expect(textarea).toHaveValue('{\n  "a": 1\n}');
    fireEvent.change(textarea, { target: { value: '{"a":2}' } });
    fireEvent.blur(textarea);
    expect(onChange).toHaveBeenCalledWith({ a: 2 });
    expect(document.querySelector('.json-status')).toHaveClass('ok');
  });

  it('rejects invalid JSON and validation errors without calling onChange', () => {
    const onChange = vi.fn();
    render(<JsonEditor value={undefined} onChange={onChange} validate={(v) => ((v as { ok?: boolean }).ok ? null : '需要 ok')} />);
    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: '{invalid' } });
    fireEvent.blur(textarea);
    expect(onChange).not.toHaveBeenCalled();
    expect(document.querySelector('.json-status')).toHaveClass('err');
    expect(screen.getByText(/JSON 无效/)).toBeInTheDocument();

    fireEvent.change(textarea, { target: { value: '{"x":1}' } });
    fireEvent.blur(textarea);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('需要 ok')).toBeInTheDocument();

    fireEvent.change(textarea, { target: { value: '{"ok":true}' } });
    fireEvent.blur(textarea);
    expect(onChange).toHaveBeenCalledWith({ ok: true });
  });

  it('clears the value when emptied and allowClear is true', () => {
    const onChange = vi.fn();
    render(<JsonEditor value={{ a: 1 }} onChange={onChange} />);
    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: '   ' } });
    fireEvent.blur(textarea);
    expect(onChange).toHaveBeenCalledWith(undefined);
    expect(screen.getByText('留空：清除此项')).toBeInTheDocument();
  });

  it('rejects empty input when allowClear is false', () => {
    const onChange = vi.fn();
    render(<JsonEditor value={{ a: 1 }} onChange={onChange} allowClear={false} />);
    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: '' } });
    fireEvent.blur(textarea);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('此项不能为空')).toBeInTheDocument();
  });
});

describe('Modal', () => {
  it('renders into #modal-root and closes on Escape and overlay click', () => {
    const onClose = vi.fn();
    render(
      <Modal title="标题" subtitle="副标题" onClose={onClose}>
        <p>内容</p>
      </Modal>,
    );
    const root = document.getElementById('modal-root')!;
    expect(root.querySelector('.modal-title')?.textContent).toBe('标题');
    expect(screen.getByText('内容')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(root.querySelector('.modal-overlay')!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('does not close while busy', () => {
    const onClose = vi.fn();
    render(
      <Modal title="忙碌" onClose={onClose} busy>
        <p>处理中</p>
      </Modal>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.mouseDown(document.querySelector('.modal-overlay')!);
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(onClose).not.toHaveBeenCalled();
  });
});
