import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';

interface ModalProps {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
}

/** Accessible dialog built on the native <dialog> element (focus is kept inside while open). */
export function Modal({ open, title, description, onClose, children, footer, size = 'md' }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);

  // A body that scrolls must be reachable by keyboard, so it becomes focusable only while it scrolls.
  useEffect(() => {
    const body = bodyRef.current;
    if (!open || !body) return;
    const check = () => setScrolls(body.scrollHeight > body.clientHeight + 1);
    check();
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : null;
    resize?.observe(body);
    const mutation = typeof MutationObserver === 'function' ? new MutationObserver(check) : null;
    mutation?.observe(body, { childList: true, subtree: true });
    return () => { resize?.disconnect(); mutation?.disconnect(); };
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    } else if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`modal modal-${size}`}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose(); // click on backdrop
      }}
    >
      {open && (
        <div className="modal-inner">
          <header className="modal-header">
            <div className="stack-sm" style={{ gap: 'var(--space-1)' }}>
              <h2 id={titleId} className="modal-title">{title}</h2>
              {description && <p id={descId} className="muted small">{description}</p>}
            </div>
            <button type="button" className="btn btn-ghost btn-md btn-icon" onClick={onClose} aria-label="Close">
              <Icon name="x" />
            </button>
          </header>
          <div ref={bodyRef} className="modal-body" {...(scrolls ? { tabIndex: 0, role: 'region', 'aria-labelledby': titleId } : {})}>{children}</div>
          {footer && <footer className="modal-footer">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}
