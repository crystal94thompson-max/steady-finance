import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, EmptyState, Notice, ProgressBar, StatCard } from '../../components/display';
import { MoneyInput, Select, TextInput, Toggle } from '../../components/fields';
import { repo } from '../../db/repository';
import type { DebtMilestone, DebtPayment } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { addSuggestedMilestones, checkMilestones } from '../../finance/debtActions';
import { bnplPurchases, creditUtilization, milestoneStates, utilizationHistory } from '../../finance/debtMath';
import { DEBT_TYPE_LABELS } from '../../finance/debtTypes';
import { addDays } from '../../lib/dates';
import { parseMoney, sumCents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { EntryList, InstallmentTable } from './DebtsView';
import { monthLabel, pct, useDebtPrefs, type DebtModel } from './debtUi';

// ---------------------------------------------------------------- buy now, pay later

export function BnplView({ model, onAdd, onPay }: { model: DebtModel; onAdd: () => void; onPay: (debtId: string) => void }) {
  const { money, date } = useSettings();
  const rows = bnplPurchases(model.views).filter((r) => r.view.debt.status !== 'closed');
  const open = rows.filter((r) => r.outstandingCents > 0);
  const soon = sumCents(open.flatMap((r) => r.view.installments.filter((i) => !i.paid && i.dueDate <= addDays(model.today, 30)).map((i) => i.remainingCents)));
  return (
    <section className="stack" aria-labelledby="bnpl-heading">
      <div className="row wrap between">
        <h2 id="bnpl-heading" className="section-title">Buy now, pay later</h2>
        <Button size="sm" icon="plus" onClick={onAdd}>Add a payment plan</Button>
      </div>
      {rows.length === 0 ? (
        <Card><EmptyState icon="cart" title="No payment plans">Add Affirm, Afterpay, Klarna or any plan paid in installments. Each payment shows up in your calendar and paycheck plan.</EmptyState></Card>
      ) : (
        <>
          <div className="stat-grid">
            <StatCard icon="scale" label="Still to pay" value={<Amount cents={sumCents(open.map((r) => r.outstandingCents))} />} hint={`${open.length} ${open.length === 1 ? 'plan' : 'plans'}`} />
            <StatCard icon="calendar" label="Due in the next 30 days" value={<Amount cents={soon} />} />
          </div>
          <div className="chart-table-wrap" role="region" aria-label="Payment plans" tabIndex={0}>
            <table className="report-table">
              <thead>
                <tr><th scope="col">Purchase</th><th scope="col">Provider</th><th scope="col" className="num">Amount</th><th scope="col" className="num">Interest</th><th scope="col">Payments left</th><th scope="col">Next due</th><th scope="col" className="num">Still owed</th><th scope="col">Last payment</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.view.debt.id}>
                    <th scope="row">{r.view.debt.name}{r.view.debt.merchant ? <span className="muted small"> · {r.view.debt.merchant}</span> : null}</th>
                    <td>{DEBT_TYPE_LABELS[r.provider]}</td>
                    <td className="num"><Amount cents={r.purchaseCents} /></td>
                    <td className="num">{r.interestCents ? <Amount cents={r.interestCents} /> : 'None'}</td>
                    <td>{r.remainingPayments} of {r.totalPayments}</td>
                    <td>{r.nextDue ? `${money(r.nextDue.remainingCents)}, ${date(r.nextDue.dueDate)}` : 'Done'}</td>
                    <td className="num"><Amount cents={r.outstandingCents} /></td>
                    <td>{r.finalDate ? date(r.finalDate) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {open.map((r) => (
            <CollapsibleSection key={r.view.debt.id} title={`${r.view.debt.name}: schedule`} storageId={`bnpl-${r.view.debt.id}`} defaultOpen={false} headingLevel={3}
              actions={r.nextDue ? <Button size="sm" onClick={() => onPay(r.view.debt.id)} aria-label={`Record payment for ${r.view.debt.name}`}>Record payment</Button> : undefined}>
              <InstallmentTable view={r.view} />
            </CollapsibleSection>
          ))}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- credit

export function CreditView({ data, model }: { data: FinanceData; model: DebtModel }) {
  const { money } = useSettings();
  const [prefs] = useDebtPrefs();
  const u = creditUtilization(data, model.today);
  const history = utilizationHistory(data, model.today, 12).filter((h) => h.limitCents > 0);
  const note = prefs.utilizationNoteBps / 10_000;
  return (
    <section className="stack" aria-labelledby="credit-heading">
      <h2 id="credit-heading" className="section-title">Credit used</h2>
      <p className="small muted">How much of your card and credit line limits is in use. This is information only: Steady does not predict credit scores or promise any change to them.</p>
      {u.lines.length === 0 ? (
        <Card><EmptyState icon="card" title="No credit limits yet">Add a credit limit to a card or line of credit to see this.</EmptyState></Card>
      ) : (
        <>
          <div className="stat-grid">
            <StatCard icon="card" label="Used, all cards" value={pct(u.utilization)} hint={`${money(u.balanceCents)} of ${money(u.limitCents)}`} />
            <StatCard icon="scale" label="Available credit" value={<Amount cents={u.availableCents} />} hint="Borrowing room, not money you have" />
            <StatCard icon="wallet" label="Cash in your accounts" value={<Amount cents={model.cashCents} />} hint="Shown separately from credit" />
          </div>
          <div className="chart-table-wrap" role="region" aria-label="Credit used per card" tabIndex={0}>
            <table className="report-table">
              <thead><tr><th scope="col">Card or line</th><th scope="col" className="num">Balance</th><th scope="col" className="num">Limit</th><th scope="col" className="num">Available</th><th scope="col">Used</th></tr></thead>
              <tbody>
                {u.lines.map((l) => (
                  <tr key={l.id}>
                    <th scope="row">{l.name}</th>
                    <td className="num"><Amount cents={l.balanceCents} /></td><td className="num"><Amount cents={l.limitCents} /></td><td className="num"><Amount cents={l.availableCents} /></td>
                    <td><div className="progress-cell"><ProgressBar value={Math.min(1, l.utilization)} label={`${l.name}: ${pct(l.utilization)} of the limit used`} /><span className="small num">{pct(l.utilization)}</span></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {u.utilization != null && u.utilization > note && <p className="small">More than {pct(note)} of your combined limit is in use. Paying down card balances lowers this number.</p>}
        </>
      )}
      {history.length > 1 && (
        <Card title="Over time" headingLevel={3} description="At the end of each month, from recorded balances.">
          <div className="chart-table-wrap" role="region" aria-label="Credit used by month" tabIndex={0}>
            <table className="report-table">
              <thead><tr><th scope="col">Month</th><th scope="col" className="num">Balance</th><th scope="col" className="num">Limit</th><th scope="col">Used</th></tr></thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.month}>
                    <th scope="row">{monthLabel(h.month)}</th><td className="num"><Amount cents={h.balanceCents} /></td><td className="num"><Amount cents={h.limitCents} /></td>
                    <td><div className="progress-cell"><ProgressBar value={Math.min(1, h.utilization ?? 0)} label={`${monthLabel(h.month)}: ${pct(h.utilization)} used`} /><span className="small num">{pct(h.utilization)}</span></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- milestones

export function MilestonesView({ data, model }: { data: FinanceData; model: DebtModel }) {
  const { date, money } = useSettings();
  const { notify } = useToast();
  const [prefs, setPrefs] = useDebtPrefs();
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const states = milestoneStates(data, model.views);
  const all = data.debtMilestones.filter((m) => !m.archived);
  const off = all.filter((m) => !m.enabled);
  const addCustom = async () => {
    const cents = parseMoney(amount);
    if (!cents || cents <= 0) { notify('Enter an amount repaid, like 2500.00.', { tone: 'warning' }); return; }
    await repo('debtMilestones').create({ kind: 'custom_amount', label: label.trim() || `${amount} repaid`, amountCents: cents, percentBps: null, debtId: null, enabled: true, achievedAt: null, celebratedAt: null } as never);
    await checkMilestones();
    setLabel(''); setAmount('');
  };
  const toggle = async (m: DebtMilestone) => { await repo('debtMilestones').update(m.id, { enabled: !m.enabled }); };
  return (
    <section className="stack" aria-labelledby="milestones-heading">
      <h2 id="milestones-heading" className="section-title">Milestones</h2>
      <p className="small muted">Measured on everything you have repaid, so a milestone stays reached even if new debt is added later.</p>
      {all.length === 0 && (
        <Card>
          <EmptyState icon="sparkle" title="No milestones yet" action={<Button variant="primary" icon="plus" onClick={() => void addSuggestedMilestones()}>Add suggested milestones</Button>}>
            First $500 and $1,000 repaid, 25%, 50% and 75% paid off, and debt-free. A paid-off debt is added as a milestone on its own.
          </EmptyState>
        </Card>
      )}
      {states.length > 0 && (
        <ul className="milestone-list">
          {states.map((s) => (
            <li key={s.milestone.id} className={s.reached ? 'is-reached' : undefined}>
              <div className="row between wrap">
                <span>{s.reached ? '✓ ' : ''}{s.milestone.label}</span>
                <span className="small muted">{s.milestone.achievedAt ? `Reached ${date(s.milestone.achievedAt)}` : s.reached ? 'Reached' : s.milestone.amountCents ? `${money(s.repaidCents)} of ${money(s.milestone.amountCents)} repaid` : s.milestone.kind === 'debt_paid' ? `${pct(s.progress)} paid off` : `${pct(s.share)} of all debt paid off`}</span>
              </div>
              {!s.reached && <ProgressBar value={s.progress} label={`${s.milestone.label}: ${pct(s.progress)}`} />}
              <Button size="sm" variant="ghost" onClick={() => void toggle(s.milestone)} aria-label={`Hide ${s.milestone.label}`}>Hide</Button>
            </li>
          ))}
        </ul>
      )}
      {off.length > 0 && (
        <p className="small muted">Hidden: {off.map((m) => <Button key={m.id} size="sm" variant="ghost" onClick={() => void toggle(m)} aria-label={`Show ${m.label}`}>Show {m.label}</Button>)}</p>
      )}
      <Card title="Your own milestone" headingLevel={3}>
        <div className="form-grid">
          <TextInput label="Name" value={label} onChange={setLabel} placeholder="e.g. Halfway to the car" />
          <MoneyInput label="Amount repaid" required value={amount} onChange={setAmount} />
        </div>
        <div className="row wrap">
          <Button icon="plus" onClick={() => void addCustom()}>Add milestone</Button>
          {all.length > 0 && <Button variant="ghost" onClick={() => void addSuggestedMilestones().then((n) => notify(n ? `Added ${n} suggested milestones.` : 'You already have the suggested milestones.'))}>Add suggested milestones</Button>}
        </div>
      </Card>
      <Toggle label="Show a short note when a milestone is reached" checked={prefs.celebrations} onChange={(v) => setPrefs({ celebrations: v })} />
    </section>
  );
}

// ---------------------------------------------------------------- history

export function HistoryView({ data, onClassify }: { data: FinanceData; onClassify: (e: DebtPayment) => void }) {
  const [debtId, setDebtId] = useState('');
  const [show, setShow] = useState<'all' | 'unsplit'>('all');
  const entries = data.debtPayments
    .filter((p) => (!debtId || p.debtId === debtId) && (show === 'all' || (!p.archived && p.principalCents == null && p.interestCents == null && (p.kind ?? 'extra') !== 'principal' && p.kind !== 'interest_payment' && ['minimum', 'extra', undefined].includes(p.kind))))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const unsplit = data.debtPayments.filter((p) => !p.archived && (p.kind === 'minimum' || p.kind === 'extra' || !p.kind) && p.principalCents == null && p.interestCents == null).length;
  return (
    <section className="stack" aria-labelledby="debt-history-heading">
      <h2 id="debt-history-heading" className="section-title">History</h2>
      <div className="form-grid">
        <Select showOptional={false} label="Debt" value={debtId} onChange={setDebtId} placeholder="All debts" options={data.debts.map((d) => ({ value: d.id, label: d.name }))} />
        <Select showOptional={false} label="Show" value={show} onChange={(v) => setShow(v as 'all' | 'unsplit')} options={[{ value: 'all', label: 'Everything' }, { value: 'unsplit', label: `Payments not split yet (${unsplit})` }]} />
      </div>
      {unsplit > 0 && show === 'all' && <Notice tone="info" title={`${unsplit} ${unsplit === 1 ? 'payment is' : 'payments are'} not split into principal and interest yet`}>That is fine. Split them when your statement shows the numbers.</Notice>}
      <Card><EntryList entries={entries.slice(0, 200)} data={data} onClassify={onClassify} showDebt={!debtId} /></Card>
    </section>
  );
}
