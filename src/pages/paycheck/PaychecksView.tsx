import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, EmptyState, Notice, ProgressBar } from '../../components/display';
import { MoneyInput, Select, TextArea } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { allocationStates, applyTemplate, GROUP_LABELS, suggestAllocations, zeroBased } from '../../finance/allocations';
import type { FinanceData } from '../../finance/data';
import { findPaycheck, paycheckViews, type PaycheckView } from '../../finance/income';
import { finalizePaycheck, reconcilePaycheck, removeAllocation, saveTemplate, settleAllocation, templateLinesFrom, updateAllocation, updatePaycheck } from '../../finance/paycheckActions';
import { addDays, today as todayISO } from '../../lib/dates';
import { centsToDecimalString, parseMoney } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { AllocationForm, ReceiveForm, SuggestionReview } from './PaycheckParts';
import { accountName, allocationStateLabel, PaycheckStatusBadge, paycheckTitle, usePaycheckPrefs, useUndoToast } from './paycheckUi';

export function PaychecksView({ data, onOpen, onRoutine }: { data: FinanceData; onOpen: (key: string) => void; onRoutine: (key: string) => void }) {
  const { date } = useSettings();
  const today = todayISO();
  const all = paycheckViews(data, addDays(today, -45), addDays(today, 62));
  // Recent paychecks still being worked on, then what is coming.
  const recent = all.filter((p) => p.expectedDate < today && (p.received ? p.status !== 'reconciled' : Boolean(p.record) || (p.source && !p.source.irregular && p.expectedDate >= p.source.nextPayDate)));
  const upcoming = all.filter((p) => p.expectedDate >= today);
  const done = all.filter((p) => p.expectedDate < today && p.status === 'reconciled');

  if (!data.incomeSources.some((s) => !s.archived) && !data.paychecks.some((p) => !p.archived)) {
    return (
      <Card>
        <EmptyState icon="paycheck" title="Add your income first">
          Open “Income” to add where your money comes from and when it arrives. Irregular income and one-off payments are fine too.
        </EmptyState>
      </Card>
    );
  }
  const list = (items: PaycheckView[]) => (
    <ul className="paycheck-list">
      {items.map((p) => <PaycheckCard key={p.key} paycheck={p} onOpen={() => onOpen(p.key)} onRoutine={() => onRoutine(p.key)} />)}
    </ul>
  );
  return (
    <section className="stack" aria-labelledby="paychecks-heading">
      <h2 id="paychecks-heading" className="section-title">Paychecks</h2>
      <p className="muted small">Give each paycheck a job for every dollar. Until a paycheck arrives, its plan is only a plan: it is never counted as money you have.</p>
      {recent.length > 0 && <><h3 className="section-subtitle">Arrived or due</h3>{list(recent)}</>}
      <h3 className="section-subtitle">Coming up</h3>
      {upcoming.length ? list(upcoming) : <p className="muted small">No paydays in the next two months. Irregular income? Add an expected paycheck.</p>}
      {done.length > 0 && (
        <CollapsibleSection title="Reconciled" storageId="paycheck-reconciled" defaultOpen={false} headingLevel={3} meta={String(done.length)}>
          {list(done)}
        </CollapsibleSection>
      )}
      <p className="muted small">Showing {date(addDays(today, -45))} to {date(addDays(today, 62))}.</p>
    </section>
  );
}

function PaycheckCard({ paycheck: p, onOpen, onRoutine }: { paycheck: PaycheckView; onOpen: () => void; onRoutine: () => void }) {
  const { date, money } = useSettings();
  const fraction = p.amountCents > 0 ? Math.min(1, p.allocatedCents / p.amountCents) : 0;
  const title = paycheckTitle(p, date);
  return (
    <li className="card paycheck-card">
      <div className="budget-head">
        <h4 className="budget-name">{title}</h4>
        <PaycheckStatusBadge status={p.status} />
      </div>
      <p className="paycheck-amount">
        <Amount cents={p.amountCents} />{' '}
        <span className="muted small">{p.received ? `received ${p.receivedDate ? date(p.receivedDate) : ''}` : 'expected (not here yet)'}</span>
      </p>
      <ProgressBar value={fraction} label={`${title}: ${Math.round(fraction * 100)}% assigned`} tone={p.unallocatedCents < 0 ? 'blush' : 'sage'} />
      <p className="small">
        {p.unallocatedCents > 0 ? `${money(p.unallocatedCents)} left to assign` : p.unallocatedCents < 0 ? `${money(-p.unallocatedCents)} more assigned than the paycheck` : 'Every dollar has a job'}
        {p.isProjected && p.allocatedCents > 0 ? ' (planned)' : ''}
      </p>
      <div className="row">
        <Button size="sm" variant="primary" onClick={onRoutine} aria-label={`Payday routine for ${title}`}>Payday routine</Button>
        <Button size="sm" variant="ghost" onClick={onOpen} aria-label={`Open ${title}`}>Open</Button>
      </div>
    </li>
  );
}

type Panel = 'none' | 'receive' | 'suggest' | 'template' | 'add';

/** One paycheck: what arrived, the zero-based plan and every allocation. */
export function PaycheckDialog({ paycheckKey, data, onClose, onRoutine }: { paycheckKey: string | null; data: FinanceData; onClose: () => void; onRoutine: (key: string) => void }) {
  const { date } = useSettings();
  const p = paycheckKey ? findPaycheck(data, paycheckKey) : null;
  return (
    <Modal open={Boolean(paycheckKey)} onClose={onClose} title={p ? paycheckTitle(p, date) : 'Paycheck'} size="lg">
      {p && <PaycheckDetail key={p.key} paycheck={p} data={data} onRoutine={() => onRoutine(p.key)} />}
    </Modal>
  );
}

function PaycheckDetail({ paycheck: p, data, onRoutine }: { paycheck: PaycheckView; data: FinanceData; onRoutine: () => void }) {
  const { date, money } = useSettings();
  const [prefs] = usePaycheckPrefs();
  const { notify } = useToast();
  const undoToast = useUndoToast();
  const [panel, setPanel] = useState<Panel>('none');
  const [templateId, setTemplateId] = useState(p.source?.templateId ?? '');
  const today = todayISO();
  const zb = zeroBased(p);
  const states = allocationStates(data, today);
  const templates = data.allocationTemplates.filter((t) => !t.archived);
  const template = templates.find((t) => t.id === templateId);
  const toggle = (next: Panel) => setPanel(panel === next ? 'none' : next);

  return (
    <div className="stack">
      <dl className="occ-facts">
        <div><dt>Expected</dt><dd><Amount cents={p.expectedCents} /> on {date(p.expectedDate)}</dd></div>
        <div><dt>Received</dt><dd>{p.received ? <><Amount cents={p.receivedCents} /> on {date(p.receivedDate!)}</> : 'Not yet'}</dd></div>
        <div><dt>Deposited to</dt><dd>{accountName(data, p.accountId) ?? 'Not set'}</dd></div>
        <div><dt>Status</dt><dd><PaycheckStatusBadge status={p.status} /></dd></div>
      </dl>
      {p.isProjected && <Notice tone="info" title="This paycheck has not arrived">Everything here is a plan. It is not counted as money you have until you confirm it arrived.</Notice>}

      <section className="zb card" aria-labelledby="zb-heading">
        <h3 id="zb-heading" className="section-subtitle">Every dollar</h3>
        <dl className="zb-totals">
          <div><dt>{p.received ? 'Paycheck' : 'Expected'}</dt><dd><Amount cents={zb.amountCents} /></dd></div>
          <div><dt>Assigned</dt><dd><Amount cents={zb.assignedCents} /></dd></div>
          <div><dt>{zb.overCents > 0 ? 'Over by' : 'Left to assign'}</dt><dd><Amount cents={zb.overCents || zb.leftToAssignCents} /></dd></div>
        </dl>
        <ProgressBar value={zb.amountCents ? Math.min(1, zb.assignedCents / zb.amountCents) : 0} label={`${Math.round((zb.amountCents ? zb.assignedCents / zb.amountCents : 0) * 100)}% of this paycheck assigned`} tone={zb.overCents > 0 ? 'blush' : 'sage'} />
        {zb.overCents > 0 && <Notice tone="warning" title={`${money(zb.overCents)} more is assigned than this paycheck`}>Lower an amount, or move part of it to the next paycheck.</Notice>}
        {zb.groups.length === 0 ? <p className="muted small">Nothing assigned yet. “Suggest a plan” fills in bills and debts first, then the rest in your order.</p> : (
          <div className="zb-groups">
            {zb.groups.map((g) => (
              <div key={g.group} className="zb-group">
                <h4 className="zb-group-title"><span>{GROUP_LABELS[g.group]}</span><Amount cents={g.amountCents} /></h4>
                <ul className="zb-lines">
                  {g.allocations.map((a) => <AllocationRow key={a.id} allocationId={a.id} label={a.label} amountCents={a.amountCents} dueDate={a.dueDate} stateText={allocationStateLabel(states.get(a.id), money)}
                    canSettle={a.targetType === 'goal' && !a.settledAt && p.received} settled={Boolean(a.settledAt)} accountId={p.accountId} />)}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="row wrap">
        {!p.received && <Button icon="check" aria-expanded={panel === 'receive'} onClick={() => toggle('receive')}>It arrived</Button>}
        <Button variant="primary" icon="sparkle" aria-expanded={panel === 'suggest'} onClick={() => toggle('suggest')}>Suggest a plan</Button>
        {templates.length > 0 && <Button icon="list" aria-expanded={panel === 'template'} onClick={() => toggle('template')}>Use a template</Button>}
        <Button icon="plus" aria-expanded={panel === 'add'} onClick={() => toggle('add')}>Add an amount</Button>
        <Button variant="ghost" icon="focus" onClick={onRoutine}>Payday routine</Button>
      </div>

      {panel === 'receive' && <Card title="Confirm it arrived" headingLevel={3}><ReceiveForm paycheck={p} data={data} onDone={() => setPanel('none')} /></Card>}
      {panel === 'suggest' && (() => {
        const s = suggestAllocations(data, p, today, prefs);
        return <Card title="Suggested plan" headingLevel={3}><SuggestionReview paycheck={p} lines={s.lines} availableCents={s.availableCents} shortfallCents={s.shortfallCents} onDone={() => setPanel('none')} empty="Everything due is already covered. Anything left can go to savings, an envelope or your buffer with “Add an amount”." /></Card>;
      })()}
      {panel === 'template' && (
        <Card title="Use a template" headingLevel={3}>
          <Select label="Template" value={templateId} onChange={setTemplateId} options={templates.map((t) => ({ value: t.id, label: t.name }))} placeholder="Choose a template" />
          {template && (() => {
            const r = applyTemplate(template, data, p, today, prefs);
            return <SuggestionReview key={template.id} paycheck={p} lines={r.lines} availableCents={r.availableCents} shortfallCents={r.shortfallCents} notInTemplate={r.notInTemplate} onDone={() => setPanel('none')} />;
          })()}
        </Card>
      )}
      {panel === 'add' && <Card title="Add an amount" headingLevel={3}><AllocationForm paycheck={p} data={data} onDone={() => setPanel('none')} /></Card>}

      <CollapsibleSection title="More" storageId="paycheck-detail-more" defaultOpen={false} headingLevel={3}>
        <div className="stack">
          <ExpectedAmountForm paycheck={p} />
          <TextArea label="Notes" value={p.record?.notes ?? ''} onChange={(v) => void updatePaycheck(p.key, { notes: v })} rows={2} />
          <div className="row wrap">
            {p.received && (p.finalized
              ? <Button variant="ghost" onClick={() => void finalizePaycheck(p.key, false).then(() => notify('Reopened.'))}>Reopen</Button>
              : <Button onClick={() => void finalizePaycheck(p.key).then((u) => undoToast('Marked as finished.', u))}>Mark as finished</Button>)}
            {p.received && (p.status === 'reconciled'
              ? <Button variant="ghost" onClick={() => void reconcilePaycheck(p.key, false).then(() => notify('No longer reconciled.'))}>Undo reconcile</Button>
              : <Button variant="ghost" onClick={() => void reconcilePaycheck(p.key).then((u) => undoToast('Marked as reconciled.', u))}>Mark as reconciled</Button>)}
            {p.allocations.length > 0 && <Button variant="ghost" icon="list" onClick={() => void saveTemplate({ name: `${p.name} plan`, incomeSourceId: p.source?.id ?? null, lines: templateLinesFrom(p.allocations) }).then((t) => notify(`Saved “${t.name}”. Bills and debts in it follow what is due each time.`))}>Save as a template</Button>}
            {!p.received && <Button variant="ghost" onClick={() => void updatePaycheck(p.key, { skipped: !p.record?.skipped }).then((u) => undoToast('This paycheck is left out of plans and forecasts.', u))}>It will not come</Button>}
          </div>
          <p className="muted small">Reconciled means you checked each amount against what really happened. It changes nothing else.</p>
        </div>
      </CollapsibleSection>
    </div>
  );
}

function ExpectedAmountForm({ paycheck: p }: { paycheck: PaycheckView }) {
  const undoToast = useUndoToast();
  const [value, setValue] = useState(centsToDecimalString(p.expectedCents));
  const [error, setError] = useState<string | null>(null);
  if (p.received) return null;
  return (
    <form className="row-inline wrap" noValidate onSubmit={(e) => {
      e.preventDefault();
      const cents = parseMoney(value);
      if (cents === null) return setError('Enter an amount, like 1400.00.');
      setError(null);
      void updatePaycheck(p.key, { expectedCents: cents }).then((u) => undoToast('Expected amount changed for this paycheck.', u));
    }}>
      <MoneyInput label="Expected amount for this paycheck" value={value} onChange={setValue} error={error ?? undefined} help="Only this paycheck. Change the usual amount on the income itself." />
      <Button type="submit" size="sm">Save amount</Button>
    </form>
  );
}

function AllocationRow({ allocationId, label, amountCents, dueDate, stateText, canSettle, settled, accountId }: { allocationId: string; label: string; amountCents: number; dueDate: string | null; stateText: string; canSettle: boolean; settled: boolean; accountId: string | null }) {
  const { date } = useSettings();
  const undoToast = useUndoToast();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(centsToDecimalString(amountCents));
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const cents = parseMoney(value);
    if (cents === null || cents < 0) return setError('Enter an amount of zero or more.');
    const undo = await updateAllocation(allocationId, { amountCents: cents });
    undoToast(cents === 0 ? `Removed ${label}.` : `Changed ${label}.`, undo);
    setEditing(false);
  };
  return (
    <li className="zb-line">
      <div className="zb-line-main">
        <span>{label}{dueDate ? <span className="muted small"> · due {date(dueDate)}</span> : null}</span>
        {stateText && <span className="muted small">{stateText}</span>}
      </div>
      {editing ? (
        <form className="row-inline" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <MoneyInput label={`New amount for ${label}`} value={value} onChange={setValue} error={error ?? undefined} showOptional={false} />
          <Button size="sm" type="submit">Save</Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
        </form>
      ) : (
        <>
          <Amount cents={amountCents} className="zb-line-amount" />
          {settled ? <span className="muted small">Moved to savings and recorded there, so it stays as it is.</span> : <span className="row-inline">
            {canSettle && <Button size="sm" variant="ghost" onClick={() => void settleAllocation(allocationId, { date: todayISO(), fromAccountId: accountId }).then((u) => undoToast(`Recorded ${label} as saved.`, u))} aria-label={`I moved it: ${label}`}>I moved it</Button>}
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)} aria-label={`Change ${label}`}>Change</Button>
            <Button size="sm" variant="ghost" onClick={() => void removeAllocation(allocationId).then((u) => undoToast(`Released ${label}. It is unassigned again.`, u))} aria-label={`Release ${label}`}>Release</Button>
          </span>}
        </>
      )}
    </li>
  );
}
