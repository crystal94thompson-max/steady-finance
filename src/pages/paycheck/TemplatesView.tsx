import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Amount, EmptyState, Notice } from '../../components/display';
import { MoneyInput, Select, TextInput } from '../../components/fields';
import { Modal } from '../../components/Modal';
import type { AllocationGroup, AllocationTemplate, TemplateLine } from '../../db/types';
import { applyTemplate, GROUP_LABELS, GROUP_ORDER } from '../../finance/allocations';
import type { FinanceData } from '../../finance/data';
import { paycheckViews } from '../../finance/income';
import { archiveTemplate, saveTemplate, validateTemplate } from '../../finance/paycheckActions';
import { createId } from '../../lib/ids';
import { addDays, today as todayISO } from '../../lib/dates';
import { centsToDecimalString, parseMoney } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { targetOptions, usePaycheckPrefs, useUndoToast } from './paycheckUi';

const MODE_OPTIONS: Array<{ value: TemplateLine['mode']; label: string }> = [
  { value: 'need', label: 'What is needed' }, { value: 'fixed', label: 'A set amount' }, { value: 'percent', label: 'A percent of the paycheck' }, { value: 'rest', label: 'Whatever is left' },
];

function lineRule(l: TemplateLine, money: (c: number) => string): string {
  if (l.mode === 'fixed') return money(l.amountCents ?? 0);
  if (l.mode === 'percent') return `${(l.percentBps ?? 0) / 100}% of the paycheck`;
  if (l.mode === 'rest') return 'whatever is left';
  return 'what is due or needed';
}

/** Reusable paycheck plans. Lines run in order; bills and debts follow what is due each time. */
export function TemplatesView({ data }: { data: FinanceData }) {
  const { money } = useSettings();
  const undoToast = useUndoToast();
  const [editing, setEditing] = useState<AllocationTemplate | 'new' | null>(null);
  const templates = data.allocationTemplates.filter((t) => !t.archived);
  const sources = new Map(data.incomeSources.map((s) => [s.id, s.name]));
  return (
    <section className="stack" aria-labelledby="templates-heading">
      <div className="row wrap between">
        <h2 id="templates-heading" className="section-title">Templates</h2>
        <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>New template</Button>
      </div>
      <p className="muted small">A template is a saved way to split a paycheck. Lines are filled in order. When bills or pay change, the template follows: if a paycheck cannot cover the needed lines, you see a shortfall instead of a quiet cut.</p>
      {templates.length === 0 ? (
        <Card><EmptyState icon="list" title="No templates yet">Make one here, or open a paycheck you already planned and choose “Save as a template”.</EmptyState></Card>
      ) : (
        <ul className="envelope-grid">
          {templates.map((t) => (
            <li key={t.id} className="card">
              <h3 className="budget-name">{t.name}</h3>
              <p className="muted small">{t.incomeSourceId ? `For ${sources.get(t.incomeSourceId) ?? 'an income'}` : 'For any paycheck'} · {t.lines.length} {t.lines.length === 1 ? 'line' : 'lines'}</p>
              <ol className="template-lines small">
                {t.lines.map((l) => <li key={l.id}>{l.label}: {lineRule(l, money)}</li>)}
              </ol>
              <div className="row">
                <Button size="sm" variant="ghost" onClick={() => setEditing(t)} aria-label={`Edit ${t.name}`}>Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => void archiveTemplate(t.id).then((u) => undoToast(`Put away ${t.name}.`, u))} aria-label={`Put away ${t.name}`}>Put away</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'New template' : editing ? `Edit ${editing.name}` : 'Template'} size="lg">
        {editing && <TemplateEditor key={editing === 'new' ? 'new' : editing.id} template={editing === 'new' ? null : editing} data={data} onDone={() => setEditing(null)} />}
      </Modal>
    </section>
  );
}

interface DraftLine { id: string; target: string; label: string; group: AllocationGroup; mode: TemplateLine['mode']; amount: string; percent: string }

function toDraft(l: TemplateLine): DraftLine {
  return {
    id: l.id, target: l.targetId ? `${l.targetType}:${l.targetId}` : '', label: l.label, group: l.group, mode: l.mode,
    amount: l.amountCents != null ? centsToDecimalString(l.amountCents) : '', percent: l.percentBps != null ? String(l.percentBps / 100) : '',
  };
}

function TemplateEditor({ template, data, onDone }: { template: AllocationTemplate | null; data: FinanceData; onDone: () => void }) {
  const { money, date } = useSettings();
  const { notify } = useToast();
  const [prefs] = usePaycheckPrefs();
  const options = targetOptions(data);
  const [name, setName] = useState(template?.name ?? '');
  const [incomeSourceId, setIncomeSourceId] = useState(template?.incomeSourceId ?? '');
  const [lines, setLines] = useState<DraftLine[]>(() => template?.lines.map(toDraft) ?? [
    { id: createId(), target: '', label: 'Bills due', group: 'bills', mode: 'need', amount: '', percent: '' },
    { id: createId(), target: '', label: 'Debt payments due', group: 'debts', mode: 'need', amount: '', percent: '' },
  ]);
  const [error, setError] = useState<string | null>(null);

  const built: TemplateLine[] = lines.map((d) => {
    const t = options.find((o) => o.value === d.target);
    const pct = Number.parseFloat(d.percent);
    return {
      id: d.id, group: t?.group ?? d.group, targetType: t?.targetType ?? 'none', targetId: t?.targetId ?? null, label: d.label.trim() || (t ? t.label.replace(/^[^:]+: /, '') : ''),
      mode: d.mode, amountCents: d.mode === 'fixed' ? parseMoney(d.amount) : null, percentBps: d.mode === 'percent' && Number.isFinite(pct) ? Math.round(pct * 100) : null,
    };
  });
  const patch = (id: string, changes: Partial<DraftLine>) => setLines(lines.map((l) => (l.id === id ? { ...l, ...changes } : l)));
  const move = (i: number, by: number) => {
    const next = [...lines];
    const [l] = next.splice(i, 1);
    next.splice(i + by, 0, l);
    setLines(next);
  };

  const today = todayISO();
  const preview = paycheckViews(data, today, addDays(today, 62)).find((p) => !p.received && (!incomeSourceId || p.source?.id === incomeSourceId));
  const problem = validateTemplate({ name: name || 'x', lines: built });
  const result = preview && !problem ? applyTemplate({ lines: built }, data, preview, today, prefs) : null;

  const save = async () => {
    setError(null);
    try {
      const t = await saveTemplate({ id: template?.id, name, incomeSourceId: incomeSourceId || null, lines: built });
      notify(`Saved “${t.name}”.`);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  };

  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="form-grid">
        <TextInput label="Name" required value={name} onChange={setName} placeholder="e.g. First paycheck of the month" />
        <Select label="For income" value={incomeSourceId} onChange={setIncomeSourceId} options={data.incomeSources.filter((s) => !s.archived).map((s) => ({ value: s.id, label: s.name }))} placeholder="Any paycheck" />
      </div>
      <fieldset className="suggest-group">
        <legend className="field-label">Lines, in the order they are filled</legend>
        <ol className="template-editor">
          {lines.map((l, i) => {
            const n = `Line ${i + 1}`;
            return (
              <li key={l.id} className="template-line">
                <div className="form-grid">
                  <Select label={`${n}: for`} value={l.target} onChange={(v) => patch(l.id, { target: v })} options={options.map((o) => ({ value: o.value, label: o.label }))} placeholder="A group (no single item)" />
                  <TextInput label={`${n}: name`} value={l.label} onChange={(v) => patch(l.id, { label: v })} />
                  {!l.target && <Select label={`${n}: group`} value={l.group} onChange={(v) => patch(l.id, { group: v as AllocationGroup })} options={GROUP_ORDER.map((g) => ({ value: g, label: GROUP_LABELS[g] }))} />}
                  <Select label={`${n}: how much`} value={l.mode} onChange={(v) => patch(l.id, { mode: v as TemplateLine['mode'] })} options={MODE_OPTIONS} />
                  {l.mode === 'fixed' && <MoneyInput label={`${n}: amount`} value={l.amount} onChange={(v) => patch(l.id, { amount: v })} showOptional={false} />}
                  {l.mode === 'percent' && <TextInput label={`${n}: percent`} value={l.percent} onChange={(v) => patch(l.id, { percent: v })} inputMode="decimal" placeholder="10" />}
                </div>
                <div className="row">
                  <Button size="sm" variant="ghost" icon="chevronUp" label={`Move ${n} up`} disabled={i === 0} onClick={() => move(i, -1)} />
                  <Button size="sm" variant="ghost" icon="chevronDown" label={`Move ${n} down`} disabled={i === lines.length - 1} onClick={() => move(i, 1)} />
                  <Button size="sm" variant="ghost" icon="trash" label={`Remove ${n}`} onClick={() => setLines(lines.filter((x) => x.id !== l.id))} />
                </div>
              </li>
            );
          })}
        </ol>
        <Button size="sm" icon="plus" onClick={() => setLines([...lines, { id: createId(), target: '', label: '', group: 'savings', mode: 'fixed', amount: '', percent: '' }])}>Add a line</Button>
      </fieldset>
      <p className="muted small">“What is needed” follows what is due before the next payday (bills, debts) or the budget and target (envelopes, goals). Lines for bills, debts and essentials are never cut quietly.</p>

      {result && preview && (
        <Card title={`Preview with the ${date(preview.expectedDate)} paycheck`} headingLevel={3}>
          <ul className="routine-due">
            {result.lines.map((l) => <li key={l.id}><span>{l.label}{l.reduced ? <span className="muted small"> · less than the {money(l.needCents)} it needs</span> : null}</span><Amount cents={l.amountCents} /></li>)}
          </ul>
          <p className="small">{result.shortfallCents > 0 ? `Short by ${money(result.shortfallCents)}.` : `${money(result.leftoverCents)} left without a job.`} Nothing is saved by previewing.</p>
          {result.notInTemplate.length > 0 && <p className="small muted">Due but not in this template: {result.notInTemplate.map((l) => l.label).join(', ')}.</p>}
        </Card>
      )}
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions"><Button type="submit" variant="primary" icon="check">Save template</Button></div>
    </form>
  );
}
