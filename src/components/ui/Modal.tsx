import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

interface ModalProps {
  title: string;
  subtitle?: string;
  size?: 'small' | 'normal' | 'wide' | 'xl';
  footer?: ReactNode;
  children: ReactNode;
  onClose: () => void;
  canClose?: boolean;
  busy?: boolean;
}

export function Modal({ title, subtitle, size = 'normal', footer, children, onClose, canClose = true, busy = false }: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const canCloseRef = useRef(canClose);
  canCloseRef.current = canClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (canCloseRef.current && !busyRef.current) {
          e.preventDefault();
          onCloseRef.current();
        }
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    const t = window.setTimeout(() => {
      if (!dialogRef.current) return;
      const preferred =
        dialogRef.current.querySelector<HTMLElement>('[data-primary]') ||
        dialogRef.current.querySelector<HTMLElement>('button,input,select,textarea,a[href]');
      preferred?.focus();
    }, 20);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.clearTimeout(t);
      if (prev && prev.isConnected) {
        try {
          prev.focus();
        } catch {
          /* ignore */
        }
      }
    };
  }, []);

  const root = document.getElementById('modal-root') || document.body;
  const sizeClass = size === 'normal' ? '' : ` modal-${size}`;
  return createPortal(
    <div
      className={`modal-overlay modal-open${busy ? ' is-busy' : ''}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && canClose && !busy) onClose();
      }}
    >
      <div ref={dialogRef} className={`modal${sizeClass}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <div className="modal-heading">
            <h2 className="modal-title">{title}</h2>
            {subtitle && <p className="modal-sub">{subtitle}</p>}
          </div>
          <button
            type="button"
            className="icon-btn modal-close"
            aria-label="关闭"
            data-modal-close
            disabled={!canClose || busy}
            onClick={() => {
              if (canClose && !busy) onClose();
            }}
          >
            <Icon name="x" size={18} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>,
    root,
  );
}
