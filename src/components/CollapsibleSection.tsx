import { useId, useState, type ReactNode } from 'react';
import { Icon } from './Icon';

const STORAGE_PREFIX = 'steady.collapsed.';

function readStored(id: string | undefined, fallback: boolean): boolean {
  if (!id) return fallback;
  try {
    const value = localStorage.getItem(STORAGE_PREFIX + id);
    return value === null ? fallback : value === 'true';
  } catch {
    return fallback;
  }
}

interface CollapsibleSectionProps {
  title: ReactNode;
  /** Remembers open/closed between visits when given. */
  storageId?: string;
  defaultOpen?: boolean;
  /** Short text shown next to the title, e.g. a count. */
  meta?: ReactNode;
  /** Marks the section as optional information. */
  optional?: boolean;
  headingLevel?: 2 | 3;
  actions?: ReactNode;
  /** Controlled mode: the parent owns open/closed (e.g. saved in settings). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  id?: string;
  children: ReactNode;
}

/** Hides detail until wanted, to reduce information overload. Remembers its state. */
export function CollapsibleSection({ title, storageId, defaultOpen = true, meta, optional, headingLevel = 2, actions, children, open: controlledOpen, onOpenChange, id }: CollapsibleSectionProps) {
  const [uncontrolledOpen, setOpen] = useState(() => readStored(storageId, defaultOpen));
  const open = controlledOpen ?? uncontrolledOpen;
  const contentId = useId();
  const Heading = headingLevel === 2 ? 'h2' : 'h3';

  const toggle = () => {
    const next = !open;
    if (onOpenChange) return onOpenChange(next);
    setOpen(next);
    if (storageId) {
      try {
        localStorage.setItem(STORAGE_PREFIX + storageId, String(next));
      } catch {
        /* storage unavailable: state just won't persist */
      }
    }
  };

  return (
    <section className={`collapsible ${open ? 'is-open' : ''}`} id={id}>
      <div className="collapsible-header">
        <Heading className="collapsible-heading">
          <button type="button" className="collapsible-toggle" aria-expanded={open} aria-controls={contentId} onClick={toggle}>
            <Icon name="chevronRight" className="collapsible-chevron" />
            <span className="collapsible-title">{title}</span>
            {optional && <span className="tag tag-optional">Optional</span>}
            {meta !== undefined && <span className="collapsible-meta">{meta}</span>}
          </button>
        </Heading>
        {actions && open && <div className="row">{actions}</div>}
      </div>
      <div id={contentId} className="collapsible-content" hidden={!open}>
        {children}
      </div>
    </section>
  );
}
