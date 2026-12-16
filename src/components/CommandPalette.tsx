import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useUI } from '../contexts/UIContext';
import { useModals } from '../contexts/ModalsContext';
import { errorMessage } from '../lib/api';
import { focusSetting, navigate, truncate } from '../lib/utils';
import type { CatalogData } from '../types';
import { Icon } from './ui/Icon';

interface PaletteAction {
  id: string;
  group: string;
  icon: string;
  title: string;
  sub: string;
  run: () => void | Promise<void>;
}

function buildActions(catalog: CatalogData | null, modals: ReturnType<typeof useModals>, ws: ReturnType<typeof useWorkspace>, ui: ReturnType<typeof useUI>): PaletteAction[] {
  const actions: PaletteAction[] = [
    { id: 'go-overview', group: '页面', icon: 'overview', title: '总览', sub: '作用域路由与当前方案', run: () => navigate('overview') },
    { id: 'go-settings', group: '页面', icon: 'sliders', title: '配置项', sub: `浏览与编辑全部 ${catalog?.settings.order.length ?? 262} 个配置键`, run: () => navigate('settings') },
    { id: 'go-permissions', group: '页面', icon: 'shield', title: '权限', sub: 'allow / ask / deny 规则与默认模式', run: () => navigate('permissions') },
    { id: 'go-hooks', group: '页面', icon: 'bolt', title: 'Hooks', sub: '生命周期事件与处理器', run: () => navigate('hooks') },
    { id: 'go-mcp', group: '页面', icon: 'plug', title: 'MCP 服务', sub: '管理 .mcp.json 与用户级服务器', run: () => navigate('mcp') },
    { id: 'go-env', group: '页面', icon: 'terminal', title: '环境变量', sub: 'env 块与 461 个变量参考', run: () => navigate('env') },
    { id: 'go-keybindings', group: '页面', icon: 'keyboard', title: '键位', sub: 'keybindings.json 编辑器', run: () => navigate('keybindings') },
    { id: 'go-schemes', group: '页面', icon: 'layers', title: '配置方案', sub: '多套方案管理', run: () => navigate('schemes') },
    { id: 'go-preview', group: '页面', icon: 'eye', title: '预览与应用', sub: '差异、生效来源、历史与回滚', run: () => navigate('preview') },
    { id: 'act-apply', group: '操作', icon: 'play', title: '应用当前方案…', sub: '选择作用域并预览差异', run: () => modals.openApply() },
    { id: 'act-import', group: '操作', icon: 'upload', title: '导入配置…', sub: 'settings / 方案包 / MCP / 键位', run: () => modals.openImport() },
    { id: 'act-export', group: '操作', icon: 'download', title: '导出配置…', sub: '当前方案、全部方案包或生效配置', run: () => modals.openExport() },
    { id: 'act-validate', group: '操作', icon: 'signal', title: '查看校验结果', sub: '按目标作用域查看错误与警告', run: () => modals.openValidation() },
    { id: 'act-theme', group: '操作', icon: 'moon', title: '切换浅色 / 深色主题', sub: '界面外观', run: () => ws.toggleTheme() },
    {
      id: 'act-project',
      group: '操作',
      icon: 'folder',
      title: '切换项目目录…',
      sub: '选择要管理的项目目录',
      run: async () => {
        try {
          await ws.chooseProject();
        } catch (err) {
          ui.toast(`切换项目失败：${errorMessage(err)}`, { type: 'error', duration: 5000 });
        }
      },
    },
  ];
  return actions;
}

function buildItems(query: string, actions: PaletteAction[], catalog: CatalogData | null): PaletteAction[] {
  const q = query.trim().toLowerCase();
  const out: PaletteAction[] = [];
  for (const a of actions) {
    if (!q || `${a.title} ${a.sub}`.toLowerCase().includes(q) || a.group.includes(q)) out.push(a);
  }
  if (q && catalog) {
    const matched: CatalogData['settings']['keys'][string][] = [];
    for (const k of catalog.settings.order) {
      const e = catalog.settings.keys[k];
      if (!e) continue;
      const hay = `${k} ${e.summary} ${e.topicLabel}`.toLowerCase();
      if (hay.includes(q)) matched.push(e);
    }
    matched.sort((a, b) => {
      const as = a.key.toLowerCase().startsWith(q) ? 0 : 1;
      const bs = b.key.toLowerCase().startsWith(q) ? 0 : 1;
      return as - bs;
    });
    for (const e of matched.slice(0, 14)) {
      out.push({ id: `key-${e.key}`, group: '配置项', icon: 'sliders', title: e.key, sub: e.summary, run: () => focusSetting(e.key) });
    }
  }
  return out;
}

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const ui = useUI();
  const modals = useModals();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const actions = useMemo(() => buildActions(ws.catalog, modals, ws, ui), [ws.catalog, modals, ws, ui]);
  const items = useMemo(() => buildItems(query, actions, ws.catalog), [query, actions, ws.catalog]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('.palette-item.active');
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  }, [active, items]);

  const execute = (idx: number) => {
    const it = items[idx];
    if (!it) return;
    onClose();
    window.setTimeout(() => {
      try {
        const r = it.run();
        if (r && typeof (r as Promise<void>).catch === 'function') {
          (r as Promise<void>).catch((err) => ui.toast(errorMessage(err), { type: 'error' }));
        }
      } catch (err) {
        ui.toast(errorMessage(err), { type: 'error' });
      }
    }, 0);
  };

  const root = document.getElementById('modal-root') ?? document.body;

  return createPortal(
    <div
      className="modal-overlay palette-overlay modal-open"
      id="ccct-palette"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          setActive((a) => Math.min(Math.max(0, items.length - 1), a + 1));
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setActive((a) => Math.max(0, a - 1));
        } else if (e.key === 'Enter') {
          e.preventDefault();
          execute(active);
        }
      }}
    >
      <div className="palette" role="dialog" aria-modal="true" aria-label="命令面板">
        <div className="palette-input-row">
          <Icon name="search" size={18} />
          <input
            id="palette-input"
            ref={inputRef}
            type="text"
            placeholder="搜索页面、操作或配置键…"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="palette-list" id="palette-list" ref={listRef}>
          {items.length === 0 ? (
            <div className="palette-empty">没有找到匹配的页面、操作或配置项。</div>
          ) : (
            (() => {
              const nodes: JSX.Element[] = [];
              let lastGroup: string | null = null;
              items.forEach((it, idx) => {
                if (it.group !== lastGroup) {
                  nodes.push(
                    <div className="palette-group" key={`g-${it.group}`}>
                      {it.group}
                    </div>,
                  );
                  lastGroup = it.group;
                }
                nodes.push(
                  <button
                    type="button"
                    key={it.id}
                    className={`palette-item ${idx === active ? 'active' : ''}`}
                    data-idx={idx}
                    onMouseEnter={() => setActive(idx)}
                    onClick={() => execute(idx)}
                  >
                    <span className="p-icon">
                      <Icon name={it.icon} size={15} />
                    </span>
                    <span className="p-title">{it.title}</span>
                    <span className="p-sub">{truncate(it.sub || '', 60)}</span>
                  </button>,
                );
              });
              return nodes;
            })()
          )}
        </div>
        <div className="palette-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> 选择
          </span>
          <span>
            <kbd>Enter</kbd> 执行
          </span>
          <span>
            <kbd>Esc</kbd> 关闭
          </span>
        </div>
      </div>
    </div>,
    root,
  );
}
