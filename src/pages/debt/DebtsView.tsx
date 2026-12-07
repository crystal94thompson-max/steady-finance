
import { DataStatusBadges } from '../../components/DataStatusBadge';
import { StatusBadge } from '../../components/display';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, EmptyState, ProgressBar } from '../../components/display';
import type { Debt, DebtPayment } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { reverseDebtEntry, setDebtStatus } from '../../finance/debtActions';
import { isPaymentEntry, type DebtView } from '../../finance/debtMath';
import { DEBT_TYPE_LABELS, ENTRY_LABELS, isBnpl } from '../../finance/debtTypes';
import { formatBps } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { DebtStatusBadge, GROUP_TITLES, monthLabel, pct, useDebtPrefs, useUndoToast, type DebtModel } from './debtUi';

export interface DebtActions {
  onPay: (debtId: string) => void;
  onEntry: (debtId: string) => void;
  onEdit: (debt: Debt) => void;
  onReconcile: (view: DebtView) => void;
  onRate: (view: DebtView) => void;
  onClassify: (entry: DebtPayment) => void;
}

/** Every debt as a card, grouped, each collapsible to a single line. */
export type SetAside = Map<string, { held: number; planned: number }>;

export function DebtsView({ data, model, actions, onAdd, onAddPlan, setAside }: { data: FinanceData; model: DebtModel; actions: DebtActions; onAdd: () => void; onAddPlan: () => void; setAside?: SetAside }) {
  const current = model.views.filter((v) => v.debt.status !== 'closed' && v.debt.status !== 'paid_off');
  const done = model.views.filter((v) => v.debt.status === 'closed' || v.debt.status === 'paid_off');
  return (
    <section className="stack" aria-labelledby="debts-heading">
      <div className="row wrap between">
        <h2 id="debts-heading" className="section-title">Your debts</h2>
        <div className="row wrap">
          <Button size="sm" icon="plus" onClick={onAdd}>Add a debt</Button>
          <Button size="sm" icon="plus" onClick={onAddPlan}>Add a payment plan</Button>
        </div>
      </div>
      {model.views.length === 0 && <Card><EmptyState icon="scale" title="No debts yet">Add a card, loan, payment plan or medical bill.</EmptyState></Card>}
      {(['revolving', 'installment', 'other'] as const).map((g) => {
        const list = current.filter((v) => v.group === g);
        return list.length > 0 && (
          <div key={g} className="stack">
            <h3 className="section-subtitle">{GROUP_TITLES[g]}</h3>
            <ul className="debt-list">{list.map((v) => <li key={v.debt.id}><DebtCard view={v} data={data} model={model} actions={actions} setAside={setAside?.get(v.debt.id)} /></li>)}</ul>
          </div>
        );
      })}
      {done.length > 0 && (
        <CollapsibleSection title="Paid off and closed" storageId="debts-done" defaultOpen={false} headingLevel={3} meta={`${done.length}`}>
          <ul className="debt-list">{done.map((v) => <li key={v.debt.id}><DebtCard view={v} data={data} model={model} actions={actions} setAside={setAside?.get(v.debt.id)} /></li>)}</ul>
        </CollapsibleSection>
      )}
    </section>
  );
}

function DebtCard({ view: v, data, model, actions, setAside }: { view: DebtView; data: FinanceData; model: DebtModel; actions: DebtActions; setAside?: { held: number; planned: number } }) {
  const { money, date } = useSettings();
  const [prefs, setPrefs] = useDebtPrefs();
  const undoToast = useUndoToast();
  const d = v.debt;
  const collapsed = prefs.collapsed.includes(d.id);
  const toggle = () => setPrefs({ collapsed: collapsed ? prefs.collapsed.filter((x) => x !== d.id) : [...prefs.collapsed, d.id] });
  const payoff = model.projection.perDebt.find((x) => x.id === d.id);
  const next = v.nextInstallment?.dueDate ?? d.nextDueDate;
  const status = d.status ?? 'active';
  const bodyId = `debt-body-${d.id}`;
  const setStatus = async (s: Debt['status']) => undoToast(`${d.name}: ${s === 'active' ? 'active again' : s === 'paid_off' ? 'marked paid off' : s}.`, await setDebtStatus(d.id, s));

  return (
    <article className="card debt-card" aria-labelledby={`debt-title-${d.id}`}>
      <header className="debt-card-head">
        <button type="button" className="debt-toggle" aria-expanded={!collapsed} aria-controls={bodyId} onClick={toggle}>
          <span id={`debt-title-${d.id}`} className="debt-name">{d.name}</span>
          <span className="muted small">{DEBT_TYPE_LABELS[d.debtType]}{d.lender ? ` · ${d.lender}` : ''}{d.merchant ? ` · ${d.merchant}` : ''}</span>
        </button>
        <span className="debt-balance">{v.balanceUnknown ? <span className="muted small">Balance needed</span> : <Amount cents={v.balanceCents} />}</span>
        <DebtStatusBadge debt={d} />
      </header>
      {(v.deferred || v.missing.length > 0 || d.dataStatus) && (
        <div className="row wrap">
          {v.deferred && <StatusBadge tone="neutral" icon="clock">Deferred{d.repaymentStartDate ? ` until ${date(d.repaymentStartDate)}` : ''}</StatusBadge>}
          <DataStatusBadges record={d} />
        </div>
      )}
      {!v.balanceUnknown && <ProgressBar value={v.progress} label={`${d.name}: ${pct(v.progress)} paid off`} />}
      {!collapsed && (
        <div id={bodyId} className="stack">
          <dl className="debt-facts">
            {v.aprBps > 0 || d.aprBps != null ? <div><dt>Rate</dt><dd>{formatBps(v.aprBps)}{v.promoActive ? ` until ${date(d.promoEndDate!)}, then ${formatBps(d.aprBps ?? 0)}` : ''}</dd></div> : null}
            <div><dt>Required this month</dt><dd>{money(v.requiredCents)}</dd></div>
            {next && <div><dt>Next due</dt><dd>{date(next)}{d.autopay ? ' (automatic)' : ''}</dd></div>}
            {v.creditLimitCents && <div><dt>Limit</dt><dd>{money(v.creditLimitCents)} ({pct(v.utilization)} used)</dd></div>}
            {v.installments.length > 0 && <div><dt>Payments left</dt><dd>{v.installments.filter((i) => !i.paid).length} of {v.installments.length}</dd></div>}
            <div><dt>Repaid</dt><dd>{money(v.paidCents)}</dd></div>
            {setAside && (setAside.held > 0 || setAside.planned > 0) && <div><dt>Set aside from pay</dt><dd>{money(setAside.held)}{setAside.planned ? ` + ${money(setAside.planned)} planned` : ''}</dd></div>}
            {payoff?.payoffMonth && <div><dt>Estimated paid off</dt><dd>{monthLabel(payoff.payoffMonth)}</dd></div>}
            {v.linkedAccount && <div><dt>Balance from</dt><dd>the {v.linkedAccount.name} account</dd></div>}
            <div><dt>Balance checked</dt><dd>{v.lastUpdated ? date(v.lastUpdated) : 'Not yet'}</dd></div>
          </dl>
          <div className="row wrap">
            {status === 'active' && <Button size="sm" variant="primary" icon="plus" onClick={() => actions.onPay(d.id)}>Record a payment</Button>}
            <Button size="sm" icon="receipt" onClick={() => actions.onEntry(d.id)}>Other entry</Button>
            <Button size="sm" icon="check" onClick={() => actions.onReconcile(v)}>Check statement</Button>
            {!isBnpl(d.debtType) && <Button size="sm" variant="ghost" onClick={() => actions.onRate(v)}>Change rate</Button>}
            <Button size="sm" variant="ghost" icon="edit" label={`Edit ${d.name}`} onClick={() => actions.onEdit(d)} />
            {status === 'active' && v.balanceCents === 0 && !v.balanceUnknown && !v.deferred && <Button size="sm" variant="ghost" onClick={() => void setStatus('paid_off')}>Mark paid off</Button>}
            {status !== 'active' && <Button size="sm" variant="ghost" onClick={() => void setStatus('active')}>Make active</Button>}
            {status === 'active' && <Button size="sm" variant="ghost" onClick={() => void setStatus('paused')}>Pause</Button>}
          </div>
          <CollapsibleSection title="History" storageId={`debt-history-${d.id}`} defaultOpen={false} headingLevel={3} optional>
            <EntryList entries={data.debtPayments.filter((p) => p.debtId === d.id).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)).slice(0, 12)} data={data} onClassify={actions.onClassify} />
            <RateHistory data={data} debtId={d.id} />
          </CollapsibleSection>
          {v.installments.length > 0 && (
            <CollapsibleSection title="Installment schedule" storageId={`debt-sched-${d.id}`} defaultOpen={false} headingLevel={3}>
              <InstallmentTable view={v} />
            </CollapsibleSection>
          )}
        </div>
      )}
    </article>
  );
}

export function InstallmentTable({ view: v }: { view: DebtView }) {
  const { date } = useSettings();
  return (
    <div className="chart-table-wrap" role="region" aria-label={`${v.debt.name} installments`} tabIndex={0}>
      <table className="report-table">
        <thead><tr><th scope="col">Payment</th><th scope="col">Due</th><th scope="col" className="num">Amount</th><th scope="col" className="num">Paid</th><th scope="col">Status</th></tr></thead>
        <tbody>
          {v.installments.map((i) => (
            <tr key={i.id}>
              <td>{i.seq} of {v.installments.length}</td><td>{date(i.dueDate)}</td><td className="num"><Amount cents={i.amountCents} /></td><td className="num"><Amount cents={i.paidCents} /></td>
              <td>{i.paid ? 'Paid' : i.paidCents > 0 ? 'Part paid' : 'To pay'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RateHistory({ data, debtId }: { data: FinanceData; debtId: string }) {
  const { date } = useSettings();
  const rows = data.debtRateChanges.filter((r) => !r.archived && r.debtId === debtId).sort((a, b) => a.date.localeCompare(b.date));
  if (!rows.length) return null;
  const labels = { standard: 'Rate', promo_start: 'Promotional rate', promo_end: 'Promotion ended', change: 'Rate changed' };
  return (
    <>
      <h5 className="small muted">Rate history</h5>
      <ul className="occ-payments">{rows.map((r) => <li key={r.id}><span>{labels[r.kind]}: {formatBps(r.aprBps)}</span><span className="muted small">{date(r.date)}</span></li>)}</ul>
    </>
  );
}

/** Entries with their effect, breakdown and actions. Reversed entries stay visible. */
export function EntryList({ entries, data, onClassify, showDebt }: { entries: DebtPayment[]; data: FinanceData; onClassify: (e: DebtPayment) => void; showDebt?: boolean }) {
  const { money, date } = useSettings();
  const { notify } = useToast();
  const undoToast = useUndoToast();
  if (!entries.length) return <p className="muted small">Nothing recorded yet.</p>;
  const debtName = (id: string) => data.debts.find((d) => d.id === id)?.name ?? 'Debt';
  const accountName = (id?: string | null) => (id ? data.accounts.find((a) => a.id === id)?.name : null);
  const reverse = async (e: DebtPayment) => {
    try {
      undoToast('Reversed. The balance is back to what it was.', await reverseDebtEntry(e.id));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'That could not be reversed.', { tone: 'danger' });
    }
  };
  return (
    <ul className="entry-list">
      {entries.map((e) => {
        const kind = e.kind ?? (e.dueDate ? 'minimum' : 'extra');
        const payment = isPaymentEntry(e);
        const unsplit = payment && !e.archived && e.principalCents == null && e.interestCents == null && kind !== 'principal' && kind !== 'interest_payment';
        return (
          <li key={e.id} className={e.archived ? 'is-reversed' : undefined}>
            <div className="entry-main">
              <span>{showDebt ? `${debtName(e.debtId)}: ` : ''}{ENTRY_LABELS[kind]}{e.archived ? ' (reversed)' : ''}</span>
              <span className="muted small">
                {date(e.date)}{e.dueDate ? ` · for ${date(e.dueDate)}` : ''}{accountName(e.accountId) ? ` · from ${accountName(e.accountId)}` : ''}
                {payment && !unsplit && e.interestCents != null ? ` · ${money(e.interestCents)} interest` : ''}{unsplit ? ' · not split yet' : ''}{e.reconciledAt ? ' · checked' : ''}
              </span>
            </div>
            <span className="num">{(e.effectCents ?? -e.amountCents) > 0 ? '+' : '−'}{money(e.amountCents)}</span>
            {!e.archived && (
              <span className="row">
                {unsplit && <Button size="sm" variant="ghost" onClick={() => onClassify(e)} aria-label={`Split ${ENTRY_LABELS[kind].toLowerCase()} of ${money(e.amountCents)} on ${date(e.date)}`}>Split</Button>}
                <Button size="sm" variant="ghost" onClick={() => void reverse(e)} aria-label={`Reverse ${ENTRY_LABELS[kind].toLowerCase()} of ${money(e.amountCents)} on ${date(e.date)}`}>Reverse</Button>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
