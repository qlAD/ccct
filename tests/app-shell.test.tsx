import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const validation = {
  ok: true,
  issues: [],
  errors: [],
  warnings: [],
  infos: [],
  byPath: {},
  stats: { errors: 0, warnings: 0, infos: 0, keys: 1 },
};

const emptyDiff = { changes: [], lines: [], additions: 0, deletions: 0, hunks: 0, changed: false };

vi.mock('../src/lib/api', async () => {
  const [settingsMod, envMod, hooksMod, toolsMod, kbMod, mcpMod, templatesMod, metaMod] = await Promise.all([
    import('../catalog/settings.json'),
    import('../catalog/env-vars.json'),
    import('../catalog/hooks.json'),
    import('../catalog/tools.json'),
    import('../catalog/keybindings.json'),
    import('../catalog/mcp-fields.json'),
    import('../catalog/templates.json'),
    import('../catalog/meta.json'),
  ]);
  const catalog = {
    settings: settingsMod.default,
    envVars: envMod.default,
    hooks: hooksMod.default,
    tools: toolsMod.default,
    keybindings: kbMod.default,
    mcpFields: mcpMod.default,
    templates: (templatesMod.default as { templates: unknown[] }).templates,
    meta: metaMod.default,
    app: { name: 'claude-code-configure-tool', version: '2.0.0' },
  };
  const paths = {
    user: '/home/u/.claude/settings.json',
    project: '/tmp/proj/.claude/settings.json',
    local: '/tmp/proj/.claude/settings.local.json',
    globalConfig: '/home/u/.claude.json',
    mcpProject: '/tmp/proj/.mcp.json',
    keybindings: '/home/u/.claude/keybindings.json',
  };
  const workspace = {
    home: '/home/u',
    project: '/tmp/proj',
    configDir: '/home/u/.claude',
    dataDir: '/home/u/.claude/ccct',
    managedDir: null,
    globalConfigFile: '/home/u/.claude.json',
    paths,
  };
  const scope = (name: string, filePath: string | null, writable = true) => ({
    scope: name,
    label: name,
    filePath,
    exists: false,
    parseError: null,
    settings: null,
    validation: null,
    writable,
  });
  const profile = {
    id: 'p1',
    name: '默认方案',
    description: '测试方案',
    tags: [],
    settings: { model: 'sonnet' },
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    applied: {},
    dirty: true,
  };
  const boot = {
    version: 1,
    workspace,
    scopes: {
      user: scope('user', paths.user),
      project: scope('project', paths.project),
      local: scope('local', paths.local),
      managed: scope('managed', null, false),
      global: scope('global', paths.globalConfig),
    },
    profiles: [profile],
    activeProfileId: 'p1',
    history: [],
    mcp: {
      project: { scope: 'project', exists: false, count: 0 },
      user: { scope: 'user', exists: false, count: 0 },
      local: { scope: 'local', exists: false, count: 0 },
    },
    keybindings: {
      filePath: paths.keybindings,
      exists: false,
      parseError: null,
      blockCount: 0,
      validation: { ok: true, errors: 0, warnings: 0 },
    },
  };
  const effective = {
    effective: { tree: {}, entries: [], layers: [] },
    draftUsed: true,
    layers: [],
    global: { entries: [], filePath: paths.globalConfig, exists: false, parseError: null },
  };
  const preview = (scopeName: string) => ({
    scope: scopeName,
    scopeLabel: scopeName,
    profileId: 'p1',
    profileName: '默认方案',
    target: paths.user,
    exists: false,
    isSymlink: false,
    parseError: null,
    currentRaw: '',
    nextData: { model: 'sonnet' },
    nextRaw: '{"model":"sonnet"}\n',
    diff: emptyDiff,
    validation,
    canApply: true,
    ignoredKeys: [],
    keyCount: 1,
    payloadKeyCount: 1,
    willBackup: false,
  });
  return {
    getCatalog: async () => catalog,
    getBootstrap: async () => boot,
    frontendReady: async () => true,
    validateSettings: async () => validation,
    validateMcp: async () => validation,
    validateKeybindings: async () => validation,
    effectiveConfig: async () => effective,
    previewApply: async (p: { scope?: string }) => preview(p?.scope || 'user'),
    applyProfile: async (p: { scope?: string }) => ({
      ok: true,
      scope: p.scope || 'user',
      target: paths.user,
      backupId: 'b1',
      historyId: 'h1',
      at: '2026-12-16T00:00:00.000Z',
      validation,
      diff: emptyDiff,
      ignoredKeys: [],
      nextRaw: '{"model":"sonnet"}\n',
    }),
    rollbackApply: async () => ({ ok: true, rollbackOf: 'h1', backupId: 'b2', historyId: 'h2', restored: [] }),
    exportContent: async (p: { what?: string }) => ({ filename: `export-${p?.what || 'profile'}.json`, data: { kind: 'ccct-profile' } }),
    saveExportFile: async () => '/tmp/export.json',
    chooseImportFile: async () => null,
    importConfig: async () => ({ kind: 'settings' }),
    profileGet: async () => profile,
    profileCreate: async (input: { name?: string }) => ({ ...profile, id: 'p-new', name: input?.name || '新方案' }),
    profileUpdate: async (_id: string, patch: Record<string, unknown>) => ({ ...profile, ...patch }),
    profileDelete: async () => ({ ok: true, activeProfileId: 'p1' }),
    profileActivate: async () => profile,
    profileDuplicate: async (_id: string, name?: string) => ({ ...profile, id: 'p-dup', name: name || '副本' }),
    profileFromScope: async () => ({ ...profile, id: 'p-from', name: '来自磁盘' }),
    mcpRead: async (scopeName: string) => ({
      scope: scopeName,
      filePath: paths.mcpProject,
      exists: false,
      raw: null,
      parseError: null,
      config: { mcpServers: {} },
      validation,
      writable: true,
      targetCorrupt: false,
    }),
    mcpSave: async () => ({ ok: true, historyId: 'hm' }),
    keybindingsRead: async () => ({
      filePath: paths.keybindings,
      exists: false,
      raw: null,
      parseError: null,
      config: { bindings: [] },
      validation,
      writable: true,
    }),
    keybindingsSave: async () => ({ ok: true, historyId: 'hk' }),
    chooseProject: async () => null,
    openConfigDir: async () => true,
    openExternal: async () => true,
    getDesktopInfo: async () => ({ version: '2.0.0', platform: 'linux', paths: {}, files: paths, dbFile: 'db', deviceSettingsFile: 'ds' }),
    errorMessage: (err: unknown) => (err instanceof Error ? err.message : String(err)),
  };
});

import { UIProvider } from '../src/contexts/UIContext';
import { WorkspaceProvider } from '../src/contexts/WorkspaceContext';
import { App } from '../src/App';

function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <UIProvider>
        <WorkspaceProvider>
          <App />
        </WorkspaceProvider>
      </UIProvider>
    </QueryClientProvider>,
  );
}

function pageTitle() {
  return document.querySelector('.page-title')?.textContent;
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  document.documentElement.dataset.theme = 'light';
  try {
    localStorage.clear();
  } catch {
    /* ignore */
  }
  for (const id of ['modal-root', 'toast-root']) {
    const el = document.createElement('div');
    el.id = id;
    document.body.appendChild(el);
  }
});

afterEach(() => {
  cleanup();
  document.getElementById('modal-root')?.remove();
  document.getElementById('toast-root')?.remove();
  document.body.classList.remove('rail-open');
});

describe('App shell integration', () => {
  it('boots from catalog/bootstrap IPC and renders every route', async () => {
    renderApp();
    await waitFor(() => expect(pageTitle()).toBe('配置信号台'));
    expect(document.getElementById('scheme-select')).toHaveValue('p1');
    expect(document.querySelectorAll('.nav-item').length).toBe(9);

    const routes: [string, string][] = [
      ['settings', '配置项'],
      ['permissions', '权限'],
      ['hooks', 'Hooks'],
      ['mcp', 'MCP 服务'],
      ['env', '环境变量'],
      ['keybindings', '键位'],
      ['schemes', '配置方案'],
      ['preview', '预览与应用'],
      ['overview', '配置信号台'],
    ];
    for (const [route, title] of routes) {
      const link = document.querySelector<HTMLAnchorElement>(`.nav-item[data-route="${route}"]`)!;
      fireEvent.click(link);
      await waitFor(() => expect(pageTitle()).toBe(title));
    }
  }, 20000);

  it('opens apply, validation, import, export modals and the command palette', async () => {
    renderApp();
    await waitFor(() => expect(pageTitle()).toBe('配置信号台'));

    fireEvent.click(document.querySelector('[data-action="open-apply"]')!);
    await waitFor(() => expect(document.querySelector('.modal-title')?.textContent).toBe('应用配置方案'));
    await waitFor(() => expect(document.querySelector('[data-confirm]')).not.toBeNull());
    fireEvent.click(document.querySelector('.modal-overlay [data-cancel]')!);
    await waitFor(() => expect(document.querySelector('.modal-overlay')).toBeNull());

    fireEvent.click(document.querySelector('[data-action="open-validation"]')!);
    await waitFor(() => expect(document.querySelector('.modal-title')?.textContent).toBe('校验结果'));
    fireEvent.click(document.querySelector('.modal-overlay [data-modal-close]')!);
    await waitFor(() => expect(document.querySelector('.modal-overlay')).toBeNull());

    fireEvent.click(document.querySelector('[data-action="open-import"]')!);
    await waitFor(() => expect(document.querySelector('.modal-title')?.textContent).toBe('导入配置'));
    fireEvent.click(document.querySelector('.modal-overlay [data-cancel]')!);
    await waitFor(() => expect(document.querySelector('.modal-overlay')).toBeNull());

    fireEvent.click(document.querySelector('[data-action="open-export"]')!);
    await waitFor(() => expect(document.querySelector('.modal-title')?.textContent).toBe('导出配置'));
    await waitFor(() => expect(document.getElementById('exp-filename')?.textContent).toBe('export-profile.json'));
    fireEvent.click(document.querySelector('.modal-overlay [data-cancel]')!);
    await waitFor(() => expect(document.querySelector('.modal-overlay')).toBeNull());

    // Command palette searches and runs actions.
    fireEvent.click(document.querySelector('[data-action="open-palette"]')!);
    const input = await waitFor(() => {
      const el = document.getElementById('palette-input') as HTMLInputElement | null;
      if (!el) throw new Error('palette not open');
      return el;
    });
    fireEvent.change(input, { target: { value: '配置方案' } });
    await waitFor(() => expect(document.querySelectorAll('.palette-item').length).toBeGreaterThan(0));
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(pageTitle()).toBe('配置方案'));
  }, 20000);

  it('toggles the theme and opens the mobile rail', async () => {
    renderApp();
    await waitFor(() => expect(pageTitle()).toBe('配置信号台'));
    expect(document.documentElement.dataset.theme).toBe('light');
    fireEvent.click(document.getElementById('theme-toggle')!);
    expect(document.documentElement.dataset.theme).toBe('dark');
    fireEvent.click(document.querySelector('[data-action="open-rail"]')!);
    expect(document.body).toHaveClass('rail-open');
    fireEvent.click(document.querySelector('.rail-backdrop')!);
    expect(document.body).not.toHaveClass('rail-open');
  }, 15000);
});
