import { useEffect, useMemo, useRef, useState } from 'react';
import type { EntityDef, FieldDef } from '../db/entities';
import { repo } from '../db/repository';
import type { AnyRecord, RecordTableName } from '../db/types';
import { fieldIsRelevant, initialValues, validateRecord, type FieldErrors } from '../db/validation';
import { useReferenceNames } from '../hooks/useRecords';
import { useToast } from '../state/ToastContext';
import { Button } from './Button';
import { CollapsibleSection } from './CollapsibleSection';
import { Notice } from './display';
import { DateInput, MoneyInput, Select, TextArea, TextInput, Toggle } from './fields';
import { Modal } from './Modal';
import { centsToDecimalString } from '../lib/money';

function toFormValue(field: FieldDef, value: unknown): unknown {
  if (field.type === 'percent') return typeof value === 'number' ? String(value / 100) : (value ?? '');
  if (field.type === 'integer') return typeof value === 'number' ? String(value) : (value ?? '');
  if (field.type === 'money') return typeof value === 'number' ? centsToDecimalString(value) : (value ?? '');
  return value;
}

interface RecordFormProps {
  entity: EntityDef;
  record?: AnyRecord | null;
  /** Prefilled values for a new record (e.g. the account when adding from an account). */
  initial?: Record<string, unknown>;
  onSaved: (record: AnyRecord) => void;
  onCancel: () => void;
  /** Save through a module action instead of the generic repository (it receives the checked values). */
  onSubmit?: (values: Record<string, unknown>, record: AnyRecord | null | undefined) => Promise<AnyRecord>;
}

/**
 * Generic add/edit form generated from an entity definition.
 * Required and key fields come first; everything optional sits in a collapsed "More details" area.
 */
export function RecordForm({ entity, record, initial, onSaved, onCancel, onSubmit }: RecordFormProps) {
  const [values, setValues] = useState<Record<string, unknown>>(() => {
    const base = record ? { ...initialValues(entity), ...(record as unknown as Record<string, unknown>) } : { ...initialValues(entity), ...initial };
    return Object.fromEntries(entity.fields.map((f) => [f.key, toFormValue(f, base[f.key])]));
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const { notify } = useToast();

  // Fields that do not apply to the current choices (e.g. credit limit on a checking account) are not shown.
  const visibleFields = entity.fields.filter((f) => !f.hidden && fieldIsRelevant(f, values));
  const mainFields = visibleFields.filter((f) => f.required || f.primary);
  const moreFields = visibleFields.filter((f) => !f.required && !f.primary);
  const refTables = useMemo(() => entity.fields.filter((f) => !f.hidden && f.type === 'reference' && f.ref).map((f) => f.ref as RecordTableName), [entity]);
  const references = useReferenceNames(refTables);

  useEffect(() => {
    // Focus the first input when the form opens, so typing can start immediately.
    formRef.current?.querySelector<HTMLElement>('input, select, textarea')?.focus();
  }, []);

  const set = (key: string, value: unknown) => {
    setValues((v) => ({ ...v, [key]: value }));
    if (errors[key]) setErrors(({ [key]: _removed, ...rest }) => rest);
  };

  const renderField = (field: FieldDef) => {
    const common = { label: field.label, required: field.required, help: field.help, error: errors[field.key], name: field.key };
    const value = values[field.key];
    switch (field.type) {
      case 'text':
        return <TextInput key={field.key} {...common} value={String(value ?? '')} placeholder={field.placeholder} onChange={(v) => set(field.key, v)} />;
      case 'textarea':
        return <TextArea key={field.key} {...common} value={String(value ?? '')} onChange={(v) => set(field.key, v)} />;
      case 'money':
        return <MoneyInput key={field.key} {...common} value={(value as string) ?? ''} onChange={(raw) => set(field.key, raw)} />;
      case 'percent':
      case 'integer':
        return <TextInput key={field.key} {...common} inputMode="decimal" value={String(value ?? '')} onChange={(v) => set(field.key, v)} />;
      case 'date':
        return <DateInput key={field.key} {...common} value={(value as string) ?? ''} onChange={(v) => set(field.key, v)} />;
      case 'select':
        return (
          <Select key={field.key} {...common} value={(value as string) ?? ''} options={field.options ?? []} placeholder={field.required ? undefined : 'Not set'} onChange={(v) => set(field.key, v)} />
        );
      case 'boolean':
        return <Toggle key={field.key} label={field.label} help={field.help} checked={Boolean(value)} onChange={(v) => set(field.key, v)} name={field.key} />;
      case 'reference': {
        const options = [...references.entries()]
          .filter(([id, ref]) => ref.table === field.ref && (!ref.archived || id === value))
          .map(([id, ref]) => ({ value: id, label: ref.archived ? `${ref.name} (archived)` : ref.name }))
          .sort((a, b) => a.label.localeCompare(b.label));
        return (
          <Select
            key={field.key}
            {...common}
            value={(value as string) ?? ''}
            options={options}
            placeholder="None"
            help={options.length === 0 ? `No ${field.ref ? field.ref.replace(/([A-Z])/g, ' $1').toLowerCase() : 'items'} yet. You can link one later.` : field.help}
            onChange={(v) => set(field.key, v)}
          />
        );
      }
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const result = validateRecord(entity, values);
    if (!result.ok) {
      setErrors(result.errors);
      // Move focus to the first problem so it is easy to find.
      window.setTimeout(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
      return;
    }
    setSaving(true);
    try {
      const { notes, ...data } = result.values;
      const payload = { ...data, notes: (notes as string) ?? '' };
      const saved = onSubmit ? await onSubmit(payload, record) : record ? await repo(entity.table).update(record.id, payload as never) : await repo(entity.table).create(payload as never);
      notify(record ? `Saved changes to ${String((saved as unknown as Record<string, unknown>)[entity.titleField])}.` : `Added ${String((saved as unknown as Record<string, unknown>)[entity.titleField])}.`);
      onSaved(saved as AnyRecord);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Something went wrong while saving. Your entry is still here; please try again.');
    } finally {
      setSaving(false);
    }
  };

  const errorCount = Object.keys(errors).length;
  const moreHasError = moreFields.some((f) => errors[f.key]);

  return (
    <form ref={formRef} className="stack record-form" onSubmit={submit} noValidate>
      {errorCount > 0 && (
        <Notice tone="warning" title={errorCount === 1 ? 'One thing needs a look' : `${errorCount} things need a look`}>
          The fields to check are marked below.
        </Notice>
      )}
      {formError && <Notice tone="danger" title="Not saved">{formError}</Notice>}
      <div className="form-grid">{mainFields.map(renderField)}</div>
      {moreFields.length > 0 && (
        <CollapsibleSection key={moreHasError ? 'open' : 'closed'} title="More details" optional headingLevel={3} defaultOpen={moreHasError || Boolean(record)}>
          <div className="form-grid">{moreFields.map(renderField)}</div>
        </CollapsibleSection>
      )}
      <div className="form-actions">
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" busy={saving} icon="check">
          {record ? 'Save changes' : `Add ${entity.singular}`}
        </Button>
      </div>
    </form>
  );
}

export function RecordFormModal({ entity, record, open, onClose, initial, title, onSubmit, description }: {
  entity: EntityDef; record?: AnyRecord | null; open: boolean; onClose: () => void; initial?: Record<string, unknown>; title?: string; description?: string;
  onSubmit?: RecordFormProps['onSubmit'];
}) {
  return (
    <Modal open={open} onClose={onClose} title={title ?? (record ? `Edit ${entity.singular}` : `Add ${entity.singular}`)} description={description ?? 'Fields marked Required are needed. Everything else can be filled in later.'}>
      {open && <RecordForm key={record?.id ?? 'new'} entity={entity} record={record} initial={initial} onSaved={onClose} onCancel={onClose} onSubmit={onSubmit} />}
    </Modal>
  );
}
