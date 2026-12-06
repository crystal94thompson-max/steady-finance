import type { ReactNode } from 'react';
import { MODULES } from '../app/modules';
import { Card } from '../components/Card';
import { CollapsibleSection } from '../components/CollapsibleSection';
import { PageHeader } from '../components/display';
import { Icon } from '../components/Icon';

/** Shared layout for module pages in Phase 1: a header, the basic records, and what is planned next. */
export function ModulePage({ moduleId, children, actions }: { moduleId: string; children?: ReactNode; actions?: ReactNode }) {
  const module = MODULES.find((m) => m.id === moduleId)!;
  return (
    <div className="page stack">
      <PageHeader title={module.label} description={module.description} icon={module.icon} actions={actions} />
      {children}
      {module.planned.length > 0 && <PlannedFeatures items={module.planned} storageId={`planned-${module.id}`} />}
    </div>
  );
}

export function PlannedFeatures({ items, storageId }: { items: string[]; storageId: string }) {
  return (
    <CollapsibleSection title="Coming in the next phase" storageId={storageId} defaultOpen={false} optional meta={`${items.length} features`}>
      <Card tone="subtle">
        <p className="muted small" style={{ marginBottom: 'var(--space-3)' }}>
          This section is being built step by step. The basics above already work and are saved on this device.
        </p>
        <ul className="planned-list">
          {items.map((item) => (
            <li key={item}>
              <Icon name="sparkle" size={16} />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </Card>
    </CollapsibleSection>
  );
}
