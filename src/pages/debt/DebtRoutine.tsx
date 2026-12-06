import { useState } from 'react';
import { Button } from '../../components/Button';
import { Amount, Notice, ProgressBar } from '../../components/display';
import { MoneyInput } from '../../components/fields';
import { Modal } from '../../components/Modal';
import type { DebtEntryKind } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { isPaymentEntry, type DebtView } from '../../finance/debtMath';
import { centsToDecimalString, parseMoney, sumCents, type Cents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import type { DebtActions } from './DebtsView';
import { durationLabel, monthLabel, useDebtPrefs, type DebtModel } from './debtUi';

export const DEBT_ROUTINE_STEPS = [
  { id: 'balances', title: 'Review balances', intro: 'Compare each balance with your statement or app. Update any that changed.' },
  { id: 'minimums', title: 'Confirm required payments', intro: 'Each debt’s required payment this month, and what is recorded so far.' },
  { id: 'reconcile', title: 'Check last month’s payments', intro: 'Split payments into principal and interest if your statement shows it. It is fine to leave some for later.' },
  { id: 'extra', title: 'Extra money this month', intro: 'Is there anything beyond the required payments this month? Zero is a fine answer.' },
  { id: 'allocate', title: 'Put the extra to work', intro: 'Where the extra goes under your plan. Record it once you have paid it.' },
  { id: 'projection', title: 'Updated estimate', intro: 'Where things stand now.' },
] as const;

/** Split an extra amount along the plan's order (the first debt until it is paid off, then the next). */
export function allocateExtra(views: DebtView[], order: string[], extraCents: Cents): Array<{ view: DebtView; amountCents: Cents }> {
  let left = extraCents;
  const out: Array<{ view: DebtView; amountCents: Cents }> = [];
  for (const id of order) {
    const v = views.find((x) => x.debt.id === id && x.active);
    if (!v || left <= 0) continue;
    const room = Math.max(0, v.balanceCents - v.requiredCents);
    const amount = Math.min(left, room);
    if (amount > 0) { out.push({ view: v, amountCents: amount }); left -= amount; }
  }
  return out;
}

export function DebtRoutine({ open, data, model, actions, onPayExtra, onClose }: {
  open: boolean; data: FinanceData; model: DebtModel; actions: DebtActions; onPayExtra: (debtId: string, kind: DebtEntryKind, cents: Cents) => void; onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} size="lg" title={`Monthly debt check-in: ${monthLabel(model.today)}`} description="Six short steps, one at a time. Your place is saved, so you can stop whenever you like.">
      {open && <RoutineBody data={data} model={model} actions={actions} onPayExtra={onPayExtra} onClose={onClose} />}
    </Modal>
  );
}

function RoutineBody({ data, model, actions, onPayExtra, onClose }: { data: FinanceData; model: DebtModel; actions: DebtActions; onPayExtra: (debtId: string, kind: DebtEntryKind, cents: Cents) => void; onClose: () => void }) {
  const { money, date } = useSettings();
  const [prefs, setPrefs] = useDebtPrefs();
  const month = model.today.slice(0, 7);
  const saved = prefs.routine.month === month ? prefs.routine : { month, step: 0, done: [] as string[], extraCents: null };
  const [step, setStep] = useState(Math.min(saved.step, DEBT_ROUTINE_STEPS.length - 1));
  const [done, setDone] = useState<string[]>(saved.done);
  const [extra, setExtra] = useState(saved.extraCents != null ? centsToDecimalString(saved.extraCents) : '');
  const extraCents = extra.trim() ? parseMoney(extra) ?? 0 : 0;
  const persist = (next: Partial<typeof saved>) => setPrefs({ routine: { month, step, done, extraCents: extra.trim() ? extraCents : null, ...next } });
  const go = (to: number, markDone?: string) => {
    const nextDone = markDone && !done.includes(markDone) ? [...done, markDone] : done;
    const nextStep = Math.max(0, Math.min(DEBT_ROUTINE_STEPS.length - 1, to));
    setDone(nextDone);
    setStep(nextStep);
    persist({ step: nextStep, done: nextDone });
  };
  const s = DEBT_ROUTINE_STEPS[step];
  const active = model.activeViews;
  const monthPaid = (v: DebtView) => sumCents(data.debtPayments.filter((p) => !p.archived && p.debtId === v.debt.id && isPaymentEntry(p) && p.date.slice(0, 7) === month).map((p) => p.amountCents));
  const unsplit = data.debtPayments.filter((p) => !p.archived && isPaymentEntry(p) && (p.kind === 'minimum' || p.kind === 'extra' || !p.kind) && p.principalCents == null && p.interestCents == null);

  let body: React.ReactNode = null;
  if (s.id === 'balances') {
    body = (
      <ul className="routine-due">
        {active.map((v) => (
          <li key={v.debt.id}>
            <span>{v.debt.name}: <strong>{money(v.balanceCents)}</strong> <span className="muted small">{v.lastUpdated ? `checked ${date(v.lastUpdated)}` : 'not checked yet'}</span></span>
            <Button size="sm" onClick={() => actions.onReconcile(v)} aria-label={`Check statement for ${v.debt.name}`}>Check statement</Button>
          </li>
        ))}
      </ul>
    );
  } else if (s.id === 'minimums') {
    body = (
      <ul className="routine-due">
        {active.map((v) => {
          const paid = monthPaid(v);
          return (
            <li key={v.debt.id}>
              <span>{v.debt.name}: {money(v.requiredCents)} required <span className="muted small">{paid >= v.requiredCents ? '· recorded' : paid > 0 ? `· ${money(paid)} recorded` : v.debt.autopay ? '· paid automatically' : ''}</span></span>
              {paid < v.requiredCents && <Button size="sm" onClick={() => actions.onPay(v.debt.id)} aria-label={`Record payment for ${v.debt.name}`}>Record payment</Button>}
            </li>
          );
        })}
      </ul>
    );
  } else if (s.id === 'reconcile') {
    body = unsplit.length === 0 ? <p>Every payment is split. Nothing to do here.</p> : (
      <ul className="routine-due">
        {unsplit.slice(0, 8).map((p) => (
          <li key={p.id}>
            <span>{data.debts.find((d) => d.id === p.debtId)?.name}: {money(p.amountCents)} on {date(p.date)}</span>
            <Button size="sm" variant="ghost" onClick={() => actions.onClassify(p)} aria-label={`Split ${money(p.amountCents)} on ${date(p.date)}`}>Split</Button>
          </li>
        ))}
      </ul>
    );
  } else if (s.id === 'extra') {
    body = (
      <>
        <MoneyInput label="Extra available this month" value={extra} onChange={setExtra} help={model.projection.extraMonthlyCents ? `Your plan counts on about ${money(model.projection.extraMonthlyCents)} a month.` : 'Your plan has no extra each month.'} />
        <p className="small muted">Only count money that is left after bills, essentials and savings. A bonus or refund can go here too.</p>
        {(() => {
          const fund = data.goals.find((g) => !g.archived && g.goalType === 'emergency');
          return fund ? <p className="small">Your {fund.name} has {money(fund.savedCents)} of {money(fund.targetCents)}. Keeping a cushion there can help avoid new debt when something unexpected comes up.</p> : null;
        })()}
      </>
    );
  } else if (s.id === 'allocate') {
    const lines = allocateExtra(model.views, model.projection.order, extraCents);
    body = lines.length === 0 ? <p>{extraCents ? 'Every debt is covered by its required payment.' : 'No extra this month. The required payments keep everything moving.'}</p> : (
      <ul className="routine-due">
        {lines.map((l) => (
          <li key={l.view.debt.id}>
            <span>{l.view.debt.name}: <strong>{money(l.amountCents)}</strong> extra</span>
            <Button size="sm" onClick={() => onPayExtra(l.view.debt.id, 'extra', l.amountCents)} aria-label={`Record extra payment for ${l.view.debt.name}`}>Record extra payment</Button>
          </li>
        ))}
      </ul>
    );
  } else {
    const p = model.projection;
    body = (
      <>
        <p className="report-big"><Amount cents={model.overview.balanceCents} /> <span className="muted small">owed now</span></p>
        <p>Estimated debt-free: <strong>{p.debtFreeMonth ? monthLabel(p.debtFreeMonth) : 'not with the current payments'}</strong>{p.months != null ? ` (${durationLabel(p.months)})` : ''}.</p>
        <p className="small muted">An estimate from today’s balances and your plan.</p>
      </>
    );
  }

  return (
    <div className="stack routine">
      <ProgressBar value={done.length / DEBT_ROUTINE_STEPS.length} label={`${done.length} of ${DEBT_ROUTINE_STEPS.length} check-in steps done`} />
      <ol className="routine-steps" aria-label="Steps">
        {DEBT_ROUTINE_STEPS.map((x, i) => (
          <li key={x.id} className={i === step ? 'is-current' : done.includes(x.id) ? 'is-done' : ''}>
            <button type="button" className="routine-step-btn" aria-current={i === step ? 'step' : undefined} onClick={() => go(i)}>
              <span className="routine-num" aria-hidden="true">{done.includes(x.id) ? '✓' : i + 1}</span>
              <span>{x.title}<span className="visually-hidden">{done.includes(x.id) ? ' (done)' : ''}</span></span>
            </button>
          </li>
        ))}
      </ol>
      <div className="routine-panel">
        <h3 className="section-subtitle">{step + 1}. {s.title}</h3>
        <p className="muted">{s.intro}</p>
        {active.length === 0 && s.id !== 'projection' ? <Notice tone="success" title="No active debts">Nothing to check this month.</Notice> : body}
        <div className="row wrap routine-nav">
          {step > 0 && <Button variant="ghost" icon="chevronLeft" onClick={() => go(step - 1)}>Back</Button>}
          {s.id === 'projection'
            ? <Button variant="primary" icon="check" onClick={() => { go(step, s.id); onClose(); }}>Finish this month</Button>
            : <Button variant="primary" icon="chevronRight" onClick={() => go(step + 1, s.id)}>Done, next step</Button>}
        </div>
      </div>
      <div className="row">
        <Button variant="ghost" onClick={() => { persist({}); onClose(); }}>Save and come back later</Button>
      </div>
    </div>
  );
}
