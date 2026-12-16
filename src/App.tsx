import { useCallback, useEffect, useMemo, useState } from 'react';
import { useWorkspace } from './contexts/WorkspaceContext';
import { useUI } from './contexts/UIContext';
import { ModalsContext, type ModalsApi } from './contexts/ModalsContext';
import { errorMessage } from './lib/api';
import { isPlainObject, parseRoute, shortPath, SCOPE_FULL_LABELS } from './lib/utils';
import type { Scope, ScopeInfo } from './types';
import { Icon } from './components/ui/Icon';
import { OverviewView } from './components/overview/OverviewView';
import { SettingsView } from './components/settings/SettingsView';
import { PermissionsView } from './components/permissions/PermissionsView';
import { HooksView } from './components/hooks/HooksView';
import { McpView } from './components/mcp/McpView';
import { EnvView } from './components/env/EnvView';
import { KeybindingsView } from './components/keybindings/KeybindingsView';
import { SchemesView } from './components/schemes/SchemesView';
import { PreviewView } from './components/preview/PreviewView';
import { ApplyModal, ValidationModal } from './components/modals/ApplyModal';
import { ImportModal } from './components/modals/ImportModal';
import { ExportModal } from './components/modals/ExportModal';
import { CommandPalette } from './components/CommandPalette';

const ROUTE_TITLES: Record<string, string> = {
  overview: '总览',
  settings: '配置项',
  permissions: '权限',
  hooks: 'Hooks',
  mcp: 'MCP 服务',
  env: '环境变量',
  keybindings: '键位',
  schemes: '配置方案',
  preview: '预览与应用',
};

interface NavItem {
  route: string;
  label: string;
  icon: string;
  badge?: string;
  signal?: boolean;
}

const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: '工作台',
    items: [
      { route: 'overview', label: '总览', icon: 'overview' },
      { route: 'settings', label: '配置项', icon: 'sliders' },
      { route: 'preview', label: '预览与应用', icon: 'eye', signal: true },
    ],
  },
  {
    group: '专项编辑',
    items: [
      { route: 'permissions', label: '权限', icon: 'shield' },
      { route: 'hooks', label: 'Hooks', icon: 'bolt' },
      { route: 'mcp', label: 'MCP 服务', icon: 'plug' },
      { route: 'env', label: '环境变量', icon: 'terminal' },
      { route: 'keybindings', label: '键位', icon: 'keyboard' },
    ],
  },
  {
    group: '方案',
    items: [{ route: 'schemes', label: '配置方案', icon: 'layers' }],
  },
];

const RAIL_LAYERS = [
  { id: 'managed', label: '托管' },
  { id: 'local', label: '本地' },
  { id: 'project', label: '项目' },
  { id: 'user', label: '用户' },
];

type ModalState =
  | { kind: 'apply'; scope?: Scope }
  | { kind: 'validation' }
  | { kind: 'import' }
  | { kind: 'export' }
  | { kind: 'palette' }
  | null;

function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 40 40" aria-hidden="true">
      <rect x="1" y="1" width="38" height="38" rx="7" fill="#17304a" stroke="rgba(235,242,247,.22)" />
      <path d="M8 12h15M8 20h24M8 28h17" stroke="#ebf2f7" strokeWidth="2.4" strokeLinecap="square" />
      <rect x="23" y="8" width="8" height="8" fill="#7d94ff" />
      <rect x="27" y="24" width="7" height="8" fill="#ebf2f7" />
      <rect x="12" y="16" width="8" height="8" fill="#ebf2f7" />
    </svg>
  );
}

function RailStack({ scopes }: { scopes: Record<string, ScopeInfo> }) {
  const counts = RAIL_LAYERS.map((l) => {
    const s = scopes[l.id];
    if (!s || !s.exists) return 0;
    if (s.parseError) return 1;
    return isPlainObject(s.settings) ? Object.keys(s.settings).length : 0;
  });
  const max = Math.max(1, ...counts);
  return (
    <div className="rail-stack" id="rail-stack" aria-label="作用域概览">
      {RAIL_LAYERS.map((l, i) => {
        const s = scopes[l.id];
        const on = Boolean(s?.exists);
        const width = on ? Math.max(12, Math.round((counts[i] / max) * 100)) : 0;
        const title = `${l.label}：${on ? (s?.parseError ? '解析错误' : `${counts[i]} 个键`) : '未创建/未部署'}`;
        return (
          <div className={`rail-stack-row ${on ? 'on' : ''}`} title={title} key={l.id}>
            <span>{l.label}</span>
            <span className="rail-stack-bar">
              <i style={{ width: `${width}%` }} />
            </span>
          </div>
        );
      })}
    </div>
  );
}

function FatalScreen({ message }: { message: string }) {
  return (
    <div className="fatal-screen">
      <div className="fatal-card">
        <h1>无法读取配置工作区</h1>
        <p>{message || '未知错误'}</p>
        <p style={{ marginTop: 8 }}>请检查项目目录或配置目录是否有读取权限，或使用 --project &lt;目录&gt; 参数重新启动 CCCT。</p>
        <div style={{ marginTop: 14 }}>
          <button type="button" className="btn primary" onClick={() => window.location.reload()}>
            <Icon name="refresh" size={14} /> 重新加载
          </button>
        </div>
      </div>
    </div>
  );
}

function BootScreen() {
  return (
    <div className="boot-screen">
      <div className="boot-mark" aria-hidden="true" />
      <p>正在读取 Claude Code 配置…</p>
    </div>
  );
}

function AppShell() {
  const ws = useWorkspace();
  const ui = useUI();
  const [route, setRoute] = useState(() => parseRoute());
  const [railOpen, setRailOpen] = useState(false);
  const [modal, setModal] = useState<ModalState>(null);
  const [switchingScheme, setSwitchingScheme] = useState(false);

  useEffect(() => {
    const onHash = () => {
      setRoute(parseRoute());
      setRailOpen(false);
    };
    window.addEventListener('hashchange', onHash);
    if (!window.location.hash) history.replaceState(null, '', '#/overview');
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.title = `${ROUTE_TITLES[route.name] || '总览'} · CCCT`;
    try {
      window.scrollTo(0, 0);
    } catch {
      /* ignore */
    }
  }, [route]);

  useEffect(() => {
    document.body.classList.toggle('rail-open', railOpen);
    return () => document.body.classList.remove('rail-open');
  }, [railOpen]);

  const closeModal = useCallback(() => setModal(null), []);
  const modalsApi = useMemo<ModalsApi>(
    () => ({
      openApply: (scope?: Scope) => setModal({ kind: 'apply', scope }),
      openValidation: () => setModal({ kind: 'validation' }),
      openImport: () => setModal({ kind: 'import' }),
      openExport: () => setModal({ kind: 'export' }),
      openPalette: () => setModal({ kind: 'palette' }),
    }),
    [],
  );

  const chooseProjectFlow = useCallback(async () => {
    if (document.querySelector('.modal-overlay')) return;
    try {
      await ws.chooseProject();
    } catch (err) {
      ui.toast(`切换项目失败：${errorMessage(err)}`, { type: 'error', duration: 5000 });
    }
  }, [ws, ui]);

  // Keyboard shortcuts (mirrors the former desktop menu accelerators).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        if (!modal) modalsApi.openPalette();
        return;
      }
      if (modal) return;
      if (e.shiftKey && key === 'e') {
        e.preventDefault();
        modalsApi.openExport();
      } else if (e.shiftKey && key === 'o') {
        e.preventDefault();
        void chooseProjectFlow();
      } else if (!e.shiftKey && key === 'o') {
        e.preventDefault();
        modalsApi.openImport();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [modal, modalsApi, chooseProjectFlow]);

  const wsInfo = ws.workspace;
  const projectShort = shortPath(wsInfo?.project || '', wsInfo?.home) || wsInfo?.project || '';
  const configShort = shortPath(wsInfo?.configDir || '', wsInfo?.home) || wsInfo?.configDir || '';
  const active = ws.activeProfile;

  // Validation pill state.
  const v = ws.validation;
  let valCls = '';
  let valText = '校验中…';
  if (ws.validationLoading && !v) {
    valCls = 'loading';
    valText = '校验中…';
  } else if (v) {
    const e = v.errors.length;
    const w = v.warnings.length;
    if (e) {
      valCls = 'bad';
      valText = `${e} 错误 · ${w} 警告`;
    } else if (w) {
      valCls = 'warn';
      valText = `${w} 警告`;
    } else {
      valCls = 'good';
      valText = '校验通过';
    }
    if (ws.validationLoading) valText += ' …';
  }

  // Save indicator state.
  const st = ws.saveState.state;
  let saveCls = '';
  let saveText = '草稿已同步';
  let saveTitle = '方案草稿与 CCCT 数据目录一致';
  if (st === 'saving') {
    saveCls = 'saving';
    saveText = '草稿保存中…';
    saveTitle = '正在把方案草稿保存到 CCCT 数据目录';
  } else if (st === 'error') {
    saveCls = 'error';
    saveText = '草稿保存失败';
    saveTitle = ws.saveState.error || '';
  } else if (st === 'saved') {
    saveCls = 'saved';
    saveText = '草稿已保存';
    saveTitle = '方案草稿已保存到 CCCT 数据目录';
  }

  const handleSchemeChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const target = e.target.value;
    const prev = ws.activeProfileId;
    if (!target || target === prev) return;
    const p = ws.profiles.find((x) => x.id === target);
    setSwitchingScheme(true);
    try {
      await ws.activateProfile(target);
      if (p) ui.toast(`已切换到方案「${p.name}」`, { type: 'success', duration: 2000 });
    } catch (err) {
      e.target.value = prev || '';
      ui.toast(`切换方案失败：${errorMessage(err)}`, { type: 'error', duration: 5000 });
    } finally {
      setSwitchingScheme(false);
    }
  };

  const viewKey = `${route.name}?${route.params.toString()}`;
  let view: JSX.Element;
  switch (route.name) {
    case 'settings':
      view = <SettingsView />;
      break;
    case 'permissions':
      view = <PermissionsView />;
      break;
    case 'hooks':
      view = <HooksView />;
      break;
    case 'mcp':
      view = <McpView />;
      break;
    case 'env':
      view = <EnvView />;
      break;
    case 'keybindings':
      view = <KeybindingsView />;
      break;
    case 'schemes':
      view = <SchemesView />;
      break;
    case 'preview':
      view = <PreviewView />;
      break;
    default:
      view = <OverviewView />;
      break;
  }

  const navSignalCls = valCls === 'bad' || valCls === 'warn' || valCls === 'good' ? valCls : '';

  return (
    <ModalsContext.Provider value={modalsApi}>
      <div className="shell" id="shell">
        <aside className="rail" id="rail" aria-label="主导航">
          <a className="brand" href="#/overview" aria-label="CCCT 首页" onClick={() => setRailOpen(false)}>
            <BrandMark />
            <span className="brand-text">
              <strong>CCCT</strong>
              <small>Claude Code Configure Tool</small>
            </span>
          </a>
          <div className="rail-workspace" title={wsInfo?.configDir || ''}>
            <span className="rail-ws-label">配置目录</span>
            <code className="rail-ws-path">{configShort}</code>
          </div>
          <nav className="nav">
            {NAV.map((g) => (
              <div className="nav-group" key={g.group}>
                <span className="nav-title">{g.group}</span>
                {g.items.map((it) => (
                  <a
                    className={`nav-item ${route.name === it.route ? 'active' : ''}`}
                    href={`#/${it.route}`}
                    data-route={it.route}
                    key={it.route}
                    onClick={() => setRailOpen(false)}
                  >
                    <Icon name={it.icon} size={16} />
                    <span className="nav-label">{it.label}</span>
                    {it.route === 'settings' ? (
                      <span className="nav-count" data-badge="settings">
                        {ws.catalog?.settings.order.length ?? ''}
                      </span>
                    ) : null}
                    {it.signal ? (
                      <span className={`nav-signal ${navSignalCls}`} id="nav-preview-signal" title={`当前方案：${valText}`} />
                    ) : null}
                  </a>
                ))}
              </div>
            ))}
          </nav>
          <div className="rail-foot">
            <RailStack scopes={ws.scopes} />
            <div className="rail-foot-row">
              <button type="button" className="rail-btn" data-action="open-palette" title="打开命令面板" onClick={() => modalsApi.openPalette()}>
                <Icon name="search" size={14} /> 命令 <kbd>⌘K</kbd>
              </button>
              <button
                type="button"
                className="rail-btn icon-only"
                data-action="toggle-theme"
                id="theme-toggle"
                aria-label="切换深浅主题"
                title="切换深浅主题"
                onClick={() => ws.toggleTheme()}
              >
                <Icon name={ws.theme === 'dark' ? 'sun' : 'moon'} size={15} />
              </button>
            </div>
          </div>
        </aside>
        <div className="rail-backdrop" data-action="close-rail" onClick={() => setRailOpen(false)} />
        <div className="main-col">
          <header className="topbar">
            <button type="button" className="icon-btn mobile-menu" data-action="open-rail" aria-label="打开导航" onClick={() => setRailOpen(true)}>
              <Icon name="menu" size={20} />
            </button>
            <button
              type="button"
              className="topbar-heading topbar-heading-btn"
              id="project-switch"
              data-action="choose-project"
              title={`当前项目：${wsInfo?.project || ''} · 点击切换项目目录`}
              onClick={() => void chooseProjectFlow()}
            >
              <span className="topbar-eyebrow">当前项目</span>
              <span className="topbar-project-row">
                <span className="topbar-project">{projectShort || '—'}</span>
                <span className="topbar-switch-hint">
                  <Icon name="folder" size={12} /> 切换
                </span>
              </span>
            </button>
            <div className="topbar-controls">
              <div className="scheme-switch" title="切换当前配置方案">
                <span className="scheme-switch-icon">
                  <Icon name="layers" size={15} />
                </span>
                <select
                  id="scheme-select"
                  aria-label="当前配置方案"
                  value={ws.activeProfileId || ''}
                  disabled={switchingScheme}
                  onChange={(e) => void handleSchemeChange(e)}
                >
                  {ws.profiles.map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <span
                  className={`scheme-dirty ${active?.dirty ? 'show' : ''}`}
                  id="scheme-dirty"
                  title={active?.dirty ? '当前方案有未应用的修改' : '当前方案已应用'}
                />
              </div>
              <button
                type="button"
                className={`val-button ${valCls}`}
                id="val-button"
                data-action="open-validation"
                title={`目标作用域：${SCOPE_FULL_LABELS[ws.targetScope] || ws.targetScope} · 点击查看校验结果`}
                onClick={() => modalsApi.openValidation()}
              >
                <span className="signal-dot" />
                <span id="val-button-text">{valText}</span>
              </button>
              <span className={`save-state ${saveCls}`} id="save-state" aria-live="polite" title={saveTitle}>
                <span className="save-dot" />
                <span id="save-state-text">{saveText}</span>
              </span>
              <div className="topbar-actions">
                <button type="button" className="btn ghost" data-action="open-import" title="导入配置" onClick={() => modalsApi.openImport()}>
                  <Icon name="upload" size={15} />
                  <span className="btn-text">导入</span>
                </button>
                <button type="button" className="btn ghost" data-action="open-export" title="导出配置" onClick={() => modalsApi.openExport()}>
                  <Icon name="download" size={15} />
                  <span className="btn-text">导出</span>
                </button>
                <button type="button" className="btn primary" data-action="open-apply" title="应用当前方案" onClick={() => modalsApi.openApply()}>
                  <Icon name="play" size={15} />
                  <span className="btn-text">应用…</span>
                </button>
              </div>
            </div>
          </header>
          <div id="view-host">
            <div className="view" tabIndex={-1} key={viewKey}>
              {view}
            </div>
          </div>
        </div>
      </div>
      {modal?.kind === 'apply' && <ApplyModal initialScope={modal.scope} onClose={closeModal} />}
      {modal?.kind === 'validation' && <ValidationModal onClose={closeModal} />}
      {modal?.kind === 'import' && <ImportModal onClose={closeModal} />}
      {modal?.kind === 'export' && <ExportModal onClose={closeModal} />}
      {modal?.kind === 'palette' && <CommandPalette onClose={closeModal} />}
    </ModalsContext.Provider>
  );
}

export function App() {
  const ws = useWorkspace();
  if (ws.error) return <FatalScreen message={ws.error} />;
  if (!ws.ready || !ws.catalog || !ws.boot) return <BootScreen />;
  return <AppShell />;
}

export default App;
