import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Amount, EmptyState, Notice, ProgressBar, StatusBadge } from '../../components/display';
import { MoneyInput, SegmentedControl, TextInput } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { allocationStates, obligationFunding, splitAmounts, type ObligationFunding, type SplitMethod } from '../../finance/allocations';
import type { FinanceData } from '../../finance/data';
import { paycheckViews } from '../../finance/income';
import { planObligationFunding } from '../../finance/paycheckActions';
import { addDays, today as todayISO } from '../../lib/dates';
import { centsToDecimalString, parseMoney, sumCents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { usePaycheckPrefs, useUndoToast } from './paycheckUi';

/** Big obligations split across paychecks: what is needed, set aside, planned and still missing. */
export function FundingView({ data }: { data: FinanceData }) {
  const { money, date } = useSettings();
  const [prefs] = usePaycheckPrefs();
  const [planning, setPlanning] = useState<ObligationFunding | null>(null);
  const today = todayISO();
  const items = obligationFunding(data, today, today, addDays(today, prefs.splitLookaheadDays), allocationStates(data, today));
  const open = items.filter((f) => f.stillNeededCents > 0);
  const totalNeeded = sumCents(open.map((f) => f.stillNeededCents));

  return (
    <section className="stack" aria-labelledby="funding-heading">
      <h2 id="funding-heading" className="section-title">Split bills across paychecks</h2>
      <p className="muted small">
        Bills, subscriptions and debt payments due in the next {prefs.splitLookaheadDays} days. Splitting sets part of each paycheck aside so the full amount is ready by the due date.
      </p>
      {items.length === 0 ? (
        <Card><EmptyState icon="receipt" title="Nothing due soon">Bills and debt payments due in the next {prefs.splitLookaheadDays} days appear here.</EmptyState></Card>
      ) : (
        <>
          <p className="small">{open.length ? `${money(totalNeeded)} still needs a paycheck across ${open.length} ${open.length === 1 ? 'item' : 'items'}.` : 'Everything due is paid, set aside or planned.'}</p>
          <ul className="funding-list">
            {items.map((f) => (
              <li key={f.key} className="card funding-card">
                <div className="budget-head">
                  <h3 className="budget-name">{f.item.title}</h3>
                  {f.paidCents >= f.totalCents ? <StatusBadge tone="success" icon="check">Paid</StatusBadge>
                    : f.stillNeededCents === 0 ? <StatusBadge tone="success" icon="check">Covered</StatusBadge>
                      : <StatusBadge tone="warning" icon="alert">{money(f.stillNeededCents)} to plan</StatusBadge>}
                </div>
                <p className="small">Due {date(f.item.date)} · <Amount cents={f.totalCents} /> in total</p>
                <ProgressBar value={f.plannedFraction} label={`${f.item.title}: ${Math.round(f.plannedFraction * 100)}% paid, set aside or planned`} />
                <dl className="envelope-facts small">
                  {f.paidCents > 0 && <div><dt>Paid</dt><dd><Amount cents={f.paidCents} /></dd></div>}
                  <div><dt>Set aside</dt><dd><Amount cents={f.reservedCents} /></dd></div>
                  <div><dt>Planned</dt><dd><Amount cents={f.plannedCents} /></dd></div>
                  <div><dt>Still needed</dt><dd><Amount cents={f.stillNeededCents} /></dd></div>
                </dl>
                {f.paychecks.length > 0 && (
                  <ul className="funding-parts small">
                    {f.paychecks.map((p) => <li key={p.allocationId}>{money(p.amountCents)} from the {date(p.date)} paycheck{p.received ? '' : ' (planned)'}</li>)}
                  </ul>
                )}
                {f.paidCents < f.totalCents && <Button size="sm" onClick={() => setPlanning(f)} aria-label={`Split it: ${f.item.title}`}>Split it</Button>}
              </li>
            ))}
          </ul>
        </>
      )}
      <PlanDialog funding={planning} data={data} onClose={() => setPlanning(null)} />
    </section>
  );
}

function PlanDialog({ funding, data, onClose }: { funding: ObligationFunding | null; data: FinanceData; onClose: () => void }) {
  return (
    <Modal open={funding !== null} onClose={onClose} title={funding ? `Split ${funding.item.title}` : 'Split'} description="Choose the paychecks that cover it. This plans money only; nothing is paid.">
      {funding && <PlanForm key={funding.key} funding={funding} data={data} onDone={onClose} />}
    </Modal>
  );
}

const METHODS: Array<{ value: SplitMethod; label: string }> = [
  { value: 'equal', label: 'Equal' }, { value: 'percent', label: 'Percent' }, { value: 'fixed', label: 'Fixed' }, { value: 'custom', label: 'Custom' },
];

function PlanForm({ funding: f, data, onDone }: { funding: ObligationFunding; data: FinanceData; onDone: () => void }) {
  const { money, date } = useSettings();
  const undoToast = useUndoToast();
  const today = todayISO();
  // Paychecks that can still take a plan: not arrived, on or before the due date.
  const candidates = paycheckViews(data, today, f.item.date).filter((p) => !p.received);
  const heldByArrived = sumCents(f.paychecks.filter((p) => p.received).map((p) => p.amountCents));
  const toPlan = Math.max(0, f.totalCents - f.paidCents - heldByArrived);
  const [picked, setPicked] = useState<string[]>(() => {
    const existing = candidates.filter((c) => f.paychecks.some((p) => !p.received && p.date === c.expectedDate)).map((c) => c.key);
    return existing.length ? existing : candidates.slice(-Math.max(1, Math.min(f.item.paycheckSplit, candidates.length))).map((c) => c.key);
  });
  const [method, setMethod] = useState<SplitMethod>('equal');
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const chosen = candidates.filter((c) => picked.includes(c.key));
  const [fixedEach, setFixedEach] = useState('');
  const numbers = method === 'fixed' ? [parseMoney(fixedEach) ?? 0] : chosen.map((c) => {
    const raw = values[c.key] ?? '';
    if (method === 'percent') return Math.round((Number.parseFloat(raw) || 0) * 100);
    return parseMoney(raw) ?? 0;
  });
  const split = splitAmounts(toPlan, chosen.length, method, method === 'equal' ? [] : numbers);

  const save = async () => {
    setError(null);
    try {
      if (!chosen.length) throw new Error('Choose at least one paycheck.');
      if (split.error) throw new Error(split.error);
      const undo = await planObligationFunding({
        dueKey: f.key, dueDate: f.item.date, targetType: f.item.source === 'debt' ? 'debt' : f.item.source === 'subscription' ? 'subscription' : 'bill', targetId: f.item.sourceId, label: f.item.title,
        parts: chosen.map((c, i) => ({ paycheckKey: c.key, amountCents: split.amounts[i] })),
      });
      undoToast(`Planned ${f.item.title} across ${chosen.length} ${chosen.length === 1 ? 'paycheck' : 'paychecks'}.`, undo);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  };

  if (!candidates.length) {
    return <Notice tone="info" title="No paychecks left before it is due">Set money aside from a paycheck that has arrived instead, on the Paychecks tab.</Notice>;
  }
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p className="small">Due {date(f.item.date)}. {heldByArrived > 0 ? `${money(heldByArrived)} is already set aside, so ` : ''}{money(toPlan)} to plan.</p>
      <fieldset className="suggest-group">
        <legend className="field-label">Paychecks</legend>
        <ul className="suggest-list">
          {candidates.map((c) => {
            const i = chosen.findIndex((x) => x.key === c.key);
            return (
              <li key={c.key} className={`suggest-line${i >= 0 ? '' : ' is-off'}`}>
                <label className="checkbox-row">
                  <input type="checkbox" checked={i >= 0} onChange={(e) => setPicked(e.target.checked ? [...picked, c.key] : picked.filter((k) => k !== c.key))} />
                  <span>{c.name}, {date(c.expectedDate)}</span>
                </label>
                <span className="suggest-meta small muted">expected <Amount cents={c.amountCents} /></span>
                {i >= 0 && (method === 'percent' || method === 'custom') && (method === 'percent'
                  ? <TextInput label={`Percent from the ${date(c.expectedDate)} paycheck`} value={values[c.key] ?? ''} onChange={(v) => setValues({ ...values, [c.key]: v })} inputMode="decimal" placeholder="50" />
                  : <MoneyInput label={`Amount from the ${date(c.expectedDate)} paycheck`} value={values[c.key] ?? ''} onChange={(v) => setValues({ ...values, [c.key]: v })} showOptional={false} />)}
                {i >= 0 && (method === 'equal' || method === 'fixed') && <span className="num">{money(split.amounts[i] ?? 0)}</span>}
              </li>
            );
          })}
        </ul>
      </fieldset>
      <SegmentedControl label="How to split it" value={method} options={METHODS} onChange={(m) => { setMethod(m); if (m === 'fixed') setFixedEach(centsToDecimalString(split.amounts[0] ?? 0)); else if (m !== 'equal') setValues(Object.fromEntries(chosen.map((c, i) => [c.key, m === 'percent' ? String(Math.round(10_000 / chosen.length) / 100) : centsToDecimalString(split.amounts[i] ?? 0)]))); }} />
      {method === 'fixed' && <MoneyInput label="Amount from each paycheck" value={fixedEach} onChange={setFixedEach} showOptional={false} />}
      <p className="muted small">
        {method === 'equal' && 'The same amount from each paycheck. Any odd cent goes on the last one.'}
        {method === 'percent' && 'A share of the amount from each paycheck. The shares should add up to 100.'}
        {method === 'fixed' && 'The same set amount from each paycheck until it is covered.'}
        {method === 'custom' && 'Exactly the amounts you type. They should add up to the total.'}
      </p>
      {split.error ? <Notice tone="warning" title={split.error} /> : split.unassignedCents > 0 && <Notice tone="info" title={`${money(split.unassignedCents)} is not planned yet`}>That part stays unplanned and is shown as still needed.</Notice>}
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions"><Button type="submit" variant="primary" icon="check" disabled={!chosen.length}>Save the plan</Button></div>
    </form>
  );
}
