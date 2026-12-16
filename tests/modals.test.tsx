import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => {
  const ws: Record<string, any> = {
    flushSave: vi.fn(),
    refreshBootstrap: vi.fn(),
    rollbackHistory: vi.fn(),
    activeProfile: { id: 'p1', name: '方案 A' },
    activeProfileId: 'p1',
    targetScope: 'user',
    catalog: null,
  };
  return {
    ws,
    ui: { toast: vi.fn() },
    api: {
      importConfig: vi.fn(),
      profileActivate: vi.fn(),
      chooseImportFile: vi.fn(),
      exportContent: vi.fn(),
      saveExportFile: vi.fn(),
      errorMessage: (err: unknown) => (err instanceof Error ? err.message : String(err)),
    },
  };
});

vi.mock('../src/contexts/WorkspaceContext', () => ({ useWorkspace: () => mocks.ws }));
vi.mock('../src/contexts/UIContext', () => ({ useUI: () => mocks.ui }));
vi.mock('../src/lib/api', () => mocks.api);

import { ImportModal } from '../src/components/modals/ImportModal';
import { ExportModal } from '../src/components/modals/ExportModal';

const catalog = {
  settings: {
    order: ['model', 'permissions', 'theme'],
    keys: {
      model: { key: 'model', scopes: ['user', 'project', 'local'], summary: '模型', topicLabel: '模型' },
      permissions: { key: 'permissions', scopes: ['user', 'project', 'local'], summary: '权限', topicLabel: '权限' },
      theme: { key: 'theme', scopes: ['global'], summary: '主题', topicLabel: '外观' },
    },
  },
};

let clipboardWrite: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.ws.catalog = catalog;
  mocks.ws.flushSave.mockResolvedValue(undefined);
  mocks.ws.refreshBootstrap.mockResolvedValue(null);
  mocks.ws.rollbackHistory.mockResolvedValue({ ok: true });
  mocks.api.profileActivate.mockResolvedValue({});
  mocks.api.chooseImportFile.mockResolvedValue(null);
  mocks.api.saveExportFile.mockResolvedValue(null);
  clipboardWrite = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: clipboardWrite }, configurable: true });
  const root = document.createElement('div');
  root.id = 'modal-root';
  document.body.appendChild(root);
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
  document.getElementById('modal-root')?.remove();
});

function paste(text: string) {
  const ta = document.getElementById('imp-text') as HTMLTextAreaElement;
  fireEvent.change(ta, { target: { value: text } });
}

describe('ImportModal', () => {
  it('detects settings JSON and imports as a new profile', async () => {
    mocks.api.importConfig.mockResolvedValue({
      kind: 'settings',
      mode: 'new',
      profile: { id: 'p2', name: '我的方案' },
      validation: {},
    });
    const onClose = vi.fn();
    render(<ImportModal onClose={onClose} />);
    paste('{"model":"sonnet"}');
    expect(await screen.findByText('settings 配置')).toBeInTheDocument();
    fireEvent.change(document.getElementById('imp-name')!, { target: { value: '我的方案' } });
    fireEvent.click(document.querySelector('[data-import-submit]')!);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.api.importConfig).toHaveBeenCalledWith({
      text: '{"model":"sonnet"}',
      kind: 'settings',
      mode: 'new',
      name: '我的方案',
      mcpScope: 'project',
      profileId: undefined,
    });
    expect(mocks.api.profileActivate).toHaveBeenCalledWith('p2');
    expect(mocks.ws.refreshBootstrap).toHaveBeenCalledWith('force');
    expect(mocks.ui.toast).toHaveBeenCalledWith('已导入为新方案「我的方案」', { type: 'success' });
  });

  it('merges into the active profile', async () => {
    mocks.api.importConfig.mockResolvedValue({ kind: 'settings', mode: 'merge', profile: { id: 'p1', name: '方案 A' } });
    const onClose = vi.fn();
    render(<ImportModal onClose={onClose} />);
    paste('{"permissions":{"allow":["Bash(ls)"]}}');
    await screen.findByText('settings 配置');
    fireEvent.click(document.querySelector('#imp-options input[value="merge"]')!);
    fireEvent.click(document.querySelector('[data-import-submit]')!);

    await waitFor(() => expect(mocks.api.importConfig).toHaveBeenCalled());
    const payload = mocks.api.importConfig.mock.calls[0][0];
    expect(payload.mode).toBe('merge');
    expect(payload.profileId).toBe('p1');
    expect(mocks.api.profileActivate).not.toHaveBeenCalled();
    expect(mocks.ui.toast).toHaveBeenCalledWith('已合并到方案「方案 A」', { type: 'success' });
  });

  it('detects global-only keys and bundle envelopes', async () => {
    mocks.api.importConfig.mockResolvedValue({ kind: 'bundle', profiles: [{ id: 'n1', name: '甲' }] });
    const onClose = vi.fn();
    render(<ImportModal onClose={onClose} />);

    paste('{"theme":"dark"}');
    expect(await screen.findByText('全局配置键 (~/.claude.json)')).toBeInTheDocument();

    paste('{"kind":"ccct-bundle","profiles":[{"name":"甲"}]}');
    expect(await screen.findByText('CCCT 方案包')).toBeInTheDocument();
    fireEvent.click(document.querySelector('[data-import-submit]')!);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.api.importConfig).toHaveBeenCalledWith(expect.objectContaining({ kind: 'bundle', mode: 'new' }));
    expect(mocks.ws.refreshBootstrap).toHaveBeenCalledWith('auto');
    expect(mocks.ui.toast).toHaveBeenCalledWith('已导入方案包：1 套方案', { type: 'success' });
    expect(window.location.hash).toBe('#/schemes');
  });

  it('imports MCP config into the chosen scope and offers undo', async () => {
    mocks.api.importConfig.mockResolvedValue({ kind: 'mcp', mode: 'replace', result: { historyId: 'h9' }, validation: {} });
    const onClose = vi.fn();
    render(<ImportModal onClose={onClose} />);
    paste('{"mcpServers":{"demo":{"command":"npx","args":["demo"]}}}');
    expect(await screen.findByText('MCP 服务器配置 (.mcp.json)')).toBeInTheDocument();
    fireEvent.change(document.getElementById('imp-mcp-scope')!, { target: { value: 'user' } });
    fireEvent.click(document.querySelector('[data-import-submit]')!);

    await waitFor(() => expect(mocks.api.importConfig).toHaveBeenCalled());
    expect(mocks.api.importConfig).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'mcp', mode: 'replace', mcpScope: 'user' }),
    );
    expect(mocks.ws.refreshBootstrap).toHaveBeenCalledWith('auto');
    const calls = mocks.ui.toast.mock.calls;
    const lastToast = calls[calls.length - 1]!;
    expect(lastToast[0]).toBe('已导入 MCP 配置并写入文件');
    expect(lastToast[1].action.label).toBe('撤销');
    await lastToast[1].action.onClick();
    expect(mocks.ws.rollbackHistory).toHaveBeenCalledWith('h9');
    expect(mocks.ui.toast).toHaveBeenCalledWith('已回滚导入', { type: 'info' });
  });

  it('reports invalid JSON and disables submit', async () => {
    render(<ImportModal onClose={vi.fn()} />);
    paste('{oops');
    expect(await screen.findByText(/不是合法的 JSON/)).toBeInTheDocument();
    expect(document.querySelector('[data-import-submit]')).toBeDisabled();
  });

  it('loads a file through the native dialog', async () => {
    mocks.api.chooseImportFile.mockResolvedValue({ filename: 'theme.json', text: '{"theme":"dark"}' });
    render(<ImportModal onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /选择文件/ }));
    await waitFor(() => expect(document.getElementById('imp-text')).toHaveValue('{"theme":"dark"}'));
    expect(screen.getByText(/已选择 theme\.json/)).toBeInTheDocument();
    expect(await screen.findByText('全局配置键 (~/.claude.json)')).toBeInTheDocument();
  });
});

describe('ExportModal', () => {
  const exportData = { kind: 'ccct-profile', version: 1, profile: { name: 'A' } };

  beforeEach(() => {
    mocks.api.exportContent.mockResolvedValue({ filename: 'ccct-profile-a.json', data: exportData });
  });

  it('loads the active profile export, copies and saves it', async () => {
    mocks.api.saveExportFile.mockResolvedValue('/tmp/out.json');
    render(<ExportModal onClose={vi.fn()} />);
    await waitFor(() => expect(document.getElementById('exp-filename')?.textContent).toBe('ccct-profile-a.json'));
    expect(mocks.api.exportContent).toHaveBeenCalledWith({ what: 'profile', profileId: 'p1', scope: 'user' });
    expect(document.getElementById('exp-pre')?.innerHTML).toContain('class="j-key"');

    fireEvent.click(screen.getByRole('button', { name: /复制 JSON/ }));
    await waitFor(() => expect(clipboardWrite).toHaveBeenCalled());
    expect(clipboardWrite.mock.calls[0][0]).toBe(JSON.stringify(exportData, null, 2) + '\n');
    expect(mocks.ui.toast).toHaveBeenCalledWith('已复制导出内容到剪贴板', { type: 'success' });

    fireEvent.click(screen.getByRole('button', { name: /保存文件/ }));
    await waitFor(() => expect(mocks.api.saveExportFile).toHaveBeenCalled());
    expect(mocks.api.saveExportFile).toHaveBeenCalledWith('ccct-profile-a.json', JSON.stringify(exportData, null, 2) + '\n');
    await waitFor(() => expect(mocks.ui.toast).toHaveBeenCalledWith('已保存到 /tmp/out.json', { type: 'success', duration: 4000 }));
  });

  it('switches export options and scopes', async () => {
    mocks.api.exportContent.mockResolvedValue({ filename: 'bundle.json', data: { kind: 'ccct-bundle', profiles: [] } });
    render(<ExportModal onClose={vi.fn()} />);
    await waitFor(() => expect(mocks.api.exportContent).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /全部方案包/ }));
    await waitFor(() =>
      expect(mocks.api.exportContent).toHaveBeenLastCalledWith({ what: 'bundle', profileId: 'p1', scope: 'user' }),
    );

    fireEvent.click(screen.getByRole('button', { name: /作用域当前文件/ }));
    await waitFor(() =>
      expect(mocks.api.exportContent).toHaveBeenLastCalledWith({ what: 'scope', profileId: 'p1', scope: 'user' }),
    );
    fireEvent.change(document.getElementById('exp-scope')!, { target: { value: 'global' } });
    await waitFor(() =>
      expect(mocks.api.exportContent).toHaveBeenLastCalledWith({ what: 'scope', profileId: 'p1', scope: 'global' }),
    );
  });

  it('reports save failures via toast', async () => {
    mocks.api.saveExportFile.mockRejectedValue(new Error('磁盘已满'));
    render(<ExportModal onClose={vi.fn()} />);
    await waitFor(() => expect(document.getElementById('exp-filename')?.textContent).toBe('ccct-profile-a.json'));
    fireEvent.click(screen.getByRole('button', { name: /保存文件/ }));
    await waitFor(() => expect(mocks.ui.toast).toHaveBeenCalledWith('保存失败：磁盘已满', { type: 'error', duration: 6000 }));
  });
});
