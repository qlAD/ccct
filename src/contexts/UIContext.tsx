import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../components/ui/Icon';

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface ToastOptions {
  type?: 'success' | 'error' | 'warn' | 'info';
  action?: ToastAction | null;
  duration?: number;
}

export interface ConfirmOptions {
  title?: string;
  message?: string;
  detail?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface ToastItem {
  id: number;
  message: string;
  type: NonNullable<ToastOptions['type']>;
  action?: ToastAction | null;
  leaving?: boolean;
}

interface UIContextValue {
  toast: (message: string, opts?: ToastOptions) => void;
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
}

const UIContext = createContext<UIContextValue | null>(null);

export function useUI(): UIContextValue {
  const ctx = useContext(UIContext);
  if (!ctx) throw new Error('useUI must be used within UIProvider');
  return ctx;
}

export function UIProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const idRef = useRef(1);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t) window.clearTimeout(t);
    timers.current.delete(id);
    setToasts((prev) => prev.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    window.setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 180);
  }, []);

  const toast = useCallback(
    (message: string, opts: ToastOptions = {}) => {
      const type = opts.type ?? 'info';
      const id = idRef.current++;
      setToasts((prev) => [...prev, { id, message, type, action: opts.action }]);
      const duration = opts.duration ?? 4200;
      if (duration > 0) {
        const timer = window.setTimeout(() => dismiss(id), duration);
        timers.current.set(id, timer);
      }
    },
    [dismiss],
  );

  const confirm = useCallback((opts: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setConfirmState({ ...opts, resolve });
    });
  }, []);

  const finishConfirm = useCallback(
    (ok: boolean) => {
      setConfirmState((cur) => {
        if (cur) cur.resolve(ok);
        return null;
      });
    },
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && confirmState) {
        e.preventDefault();
        finishConfirm(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [confirmState, finishConfirm]);

  useEffect(() => {
    return () => {
      for (const t of timers.current.values()) window.clearTimeout(t);
      timers.current.clear();
    };
  }, []);

  const value = useMemo(() => ({ toast, confirm }), [toast, confirm]);
  const toastRoot = document.getElementById('toast-root');
  const modalRoot = document.getElementById('modal-root');

  return (
    <UIContext.Provider value={value}>
      {children}
      {toastRoot &&
        createPortal(
          <>
            {toasts.map((t) => {
              const iconName = t.type === 'success' ? 'check' : t.type === 'error' || t.type === 'warn' ? 'alert' : 'info';
              return (
                <div
                  key={t.id}
                  className={`toast toast-${t.type}${t.leaving ? ' toast-out' : ''}`}
                  role={t.type === 'error' ? 'alert' : 'status'}
                >
                  <span className="toast-icon">
                    <Icon name={iconName} size={16} />
                  </span>
                  <span className="toast-msg">{t.message}</span>
                  {t.action && (
                    <button
                      type="button"
                      className="toast-action"
                      onClick={() => {
                        dismiss(t.id);
                        Promise.resolve(t.action?.onClick()).catch(() => {});
                      }}
                    >
                      {t.action.label}
                    </button>
                  )}
                  <button type="button" className="toast-close" aria-label="关闭提示" onClick={() => dismiss(t.id)}>
                    <Icon name="x" size={14} />
                  </button>
                </div>
              );
            })}
          </>,
          toastRoot,
        )}
      {confirmState &&
        modalRoot &&
        createPortal(
          <div
            className="modal-overlay modal-open"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) finishConfirm(false);
            }}
          >
            <div className="modal modal-small" role="dialog" aria-modal="true" aria-label={confirmState.title || '请确认'}>
              <header className="modal-head">
                <div className="modal-heading">
                  <h2 className="modal-title">{confirmState.title || '请确认'}</h2>
                </div>
                <button type="button" className="icon-btn modal-close" aria-label="关闭" onClick={() => finishConfirm(false)}>
                  <Icon name="x" size={18} />
                </button>
              </header>
              <div className="modal-body">
                <p className="confirm-msg">{confirmState.message || ''}</p>
                {confirmState.detail && <div className="confirm-detail">{confirmState.detail}</div>}
              </div>
              <footer className="modal-foot">
                <button type="button" className="btn ghost" onClick={() => finishConfirm(false)}>
                  {confirmState.cancelLabel || '取消'}
                </button>
                <button
                  type="button"
                  className={`btn ${confirmState.danger ? 'danger' : 'primary'}`}
                  data-confirm
                  onClick={() => finishConfirm(true)}
                >
                  {confirmState.confirmLabel || '确认'}
                </button>
              </footer>
            </div>
          </div>,
          modalRoot,
        )}
    </UIContext.Provider>
  );
}
