import { useMemo, useState, type ReactNode } from 'react';
import { exportTableCsv, csvFileName } from '../db/csv';
import { getEntity, type FieldDef } from '../db/entities';
import { repo, type ReferenceSummary } from '../db/repository';
import type { AnyRecord, RecordTableName } from '../db/types';
import { useRecords, useReferenceNames } from '../hooks/useRecords';
import { downloadText } from '../lib/download';
import { formatBps } from '../lib/money';
import { useSettings } from '../state/SettingsContext';
import { useToast } from '../state/ToastContext';
import { Button } from './Button';
import { ConfirmDialog } from './ConfirmDialog';
import { DataTable, type Column, type FilterDef } from './DataTable';
import { Amount, EmptyState, StatusBadge } from './display';
import { RecordFormModal } from './RecordForm';
import type { IconName } from './Icon';

interface RecordManagerProps {
  table: RecordTableName;
  /** Columns added after the generated ones (e.g. a due-status badge). */
  extraColumns?: Column<AnyRecord>[];
  emptyIcon?: IconName;
  emptyText?: ReactNode;
  /** Save through a module's own action instead of writing the record directly. */
  onSubmit?: (values: Record<string, unknown>, record: AnyRecord | null | undefined) => Promise<AnyRecord>;
}

/**
 * Complete list + add/edit/archive/delete for any record table, generated from its entity definition.
 * Module pages can use it as-is or wrap it with specialised views.
 */
export function RecordManager({ table, extraColumns = [], emptyIcon = 'sparkle', emptyText, onSubmit }: RecordManagerProps) {
  const entity = getEntity(table);
  const rows = useRecords(table) as AnyRecord[] | undefined;
  const { date } = useSettings();
  const { notify } = useToast();
  const [editing, setEditing] = useState<AnyRecord | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<{ record: AnyRecord; refs: ReferenceSummary[] } | null>(null);

  const refTables = useMemo(() => entity.fields.filter((f) => f.type === 'reference').map((f) => f.ref as RecordTableName), [entity]);
  const references = useReferenceNames(refTables);

  const titleOf = (record: AnyRecord) => String((record as unknown as Record<string, unknown>)[entity.titleField] ?? entity.singular);

  const renderValue = (field: FieldDef, record: AnyRecord): ReactNode => {
    const value = (record as unknown as Record<string, unknown>)[field.key];
    if (value === null || value === undefined || value === '') return <span className="muted">—</span>;
    switch (field.type) {
      case 'money':
        return <Amount cents={value as number} />;
      case 'date':
        return <span className="num">{date(value as string)}</span>;
      case 'boolean':
        return value ? 'Yes' : 'No';
      case 'percent':
        return formatBps(value as number);
      case 'select':
        return field.options?.find((o) => o.value === value)?.label ?? String(value);
      case 'reference':
        return references.get(String(value))?.name ?? <span className="muted">—</span>;
      default:
        return String(value);
    }
  };

  const columns: Column<AnyRecord>[] = [
    ...entity.fields
      .filter((f) => f.column && !f.hidden)
      .map((field, index) => ({
        key: field.key,
        label: field.shortLabel ?? field.label,
        align: field.type === 'money' ? ('end' as const) : ('start' as const),
        hideOnMobile: index > 3,
        render: (row: AnyRecord) => {
          const content = renderValue(field, row);
          if (index === 0) {
            return (
              <span className="cell-title">
                {content}
                {row.isDemo ? <span className="tag tag-demo">Sample</span> : null}
              </span>
            );
          }
          return content;
        },
        sortValue: (row: AnyRecord) => {
          const value = (row as unknown as Record<string, unknown>)[field.key];
          if (field.type === 'reference') return value ? (references.get(String(value))?.name ?? null) : null;
          if (field.type === 'select') return field.options?.find((o) => o.value === value)?.label ?? value;
          return value;
        },
      })),
    ...extraColumns,
  ];

  const filters: FilterDef[] = entity.fields
    .filter((f) => f.filterable)
    .map((f) => ({
      key: f.key,
      label: f.label,
      options:
        f.type === 'boolean'
          ? [
              { value: 'true', label: 'Yes' },
              { value: 'false', label: 'No' },
            ]
          : f.type === 'reference'
            ? [...references.entries()].filter(([, r]) => r.table === f.ref).map(([id, r]) => ({ value: id, label: r.name }))
            : (f.options ?? []),
    }));

  const searchFields = entity.fields.filter((f) => f.searchable).map((f) => f.key);
  const searchText = (row: AnyRecord) =>
    refTables.length ? entity.fields.filter((f) => f.type === 'reference').map((f) => references.get(String((row as unknown as Record<string, unknown>)[f.key]))?.name ?? '').join(' ') : '';

  const archive = async (record: AnyRecord) => {
    await repo(table).archive(record.id);
    notify(`Archived ${titleOf(record)}. It is hidden but not deleted.`, {
      tone: 'info',
      action: { label: 'Undo', onClick: async () => void (await repo(table).restore(record.id)) },
    });
  };

  const restore = async (record: AnyRecord) => {
    await repo(table).restore(record.id);
    notify(`Restored ${titleOf(record)}.`);
  };

  const askDelete = async (record: AnyRecord) => {
    setDeleting({ record, refs: await repo(table).findReferences(record.id) });
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const deleted = await repo(table).delete(deleting.record.id);
    setDeleting(null);
    notify(`Deleted ${titleOf(deleting.record)}.`, {
      tone: 'info',
      action: { label: 'Undo', onClick: async () => void (await repo(table).undoDelete(deleted as never)) },
    });
  };

  const exportCsv = async () => {
    downloadText(csvFileName(table), await exportTableCsv(table), 'text/csv');
    notify(`Downloaded ${entity.plural} as a CSV file.`);
  };

  if (!rows) return <p className="muted">Loading…</p>;

  return (
    <div className="stack">
      <div className="row-between">
        <p className="muted small">
          {rows.length === 0 ? `No ${entity.plural} yet.` : `${rows.filter((r) => !r.archived).length} active ${rows.filter((r) => !r.archived).length === 1 ? entity.singular : entity.plural}`}
        </p>
        <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
          Add {entity.singular}
        </Button>
      </div>

      <DataTable<AnyRecord>
        caption={`Your ${entity.plural}`}
        itemNoun={entity.plural}
        rows={rows}
        columns={columns}
        searchFields={searchFields}
        searchText={searchText}
        filters={filters}
        defaultSort={{ key: entity.defaultSort.field, direction: entity.defaultSort.direction }}
        toolbarExtra={
          rows.length > 0 ? (
            <Button variant="ghost" icon="download" onClick={exportCsv}>
              Export CSV
            </Button>
          ) : undefined
        }
        emptyState={
          <EmptyState icon={emptyIcon} title={`No ${entity.plural} yet`} action={<Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Add your first {entity.singular}</Button>}>
            {emptyText ?? `Add one when you are ready. You can also import a CSV file from Settings.`}
          </EmptyState>
        }
        rowActions={(row) =>
          row.archived ? (
            <>
              <Button size="sm" variant="ghost" icon="restore" label={`Restore ${titleOf(row)}`} onClick={() => restore(row)} />
              <Button size="sm" variant="ghost" icon="trash" label={`Delete ${titleOf(row)}`} onClick={() => askDelete(row)} />
            </>
          ) : (
            <>
              <Button size="sm" variant="ghost" icon="edit" label={`Edit ${titleOf(row)}`} onClick={() => setEditing(row)} />
              <Button size="sm" variant="ghost" icon="archive" label={`Archive ${titleOf(row)}`} onClick={() => archive(row)} />
              <Button size="sm" variant="ghost" icon="trash" label={`Delete ${titleOf(row)}`} onClick={() => askDelete(row)} />
            </>
          )
        }
      />

      <RecordFormModal entity={entity} open={adding} onClose={() => setAdding(false)} onSubmit={onSubmit} />
      <RecordFormModal entity={entity} record={editing} open={Boolean(editing)} onClose={() => setEditing(null)} onSubmit={onSubmit} />

      <ConfirmDialog
        open={Boolean(deleting)}
        title={`Delete ${deleting ? titleOf(deleting.record) : ''}?`}
        confirmLabel="Delete"
        onCancel={() => setDeleting(null)}
        onConfirm={confirmDelete}
      >
        <p>This removes it permanently. You will have a few seconds to undo.</p>
        {deleting && deleting.refs.length > 0 && (
          <p className="small">
            <StatusBadge tone="info">Linked</StatusBadge>{' '}
            {deleting.refs.map((r) => `${r.count} ${r.label}`).join(', ')} {deleting.refs.reduce((n, r) => n + r.count, 0) === 1 ? 'is' : 'are'} linked to this. They will be kept, just no longer linked.
          </p>
        )}
        <p className="muted small">Tip: Archive instead if you might want it again later.</p>
      </ConfirmDialog>
    </div>
  );
}
