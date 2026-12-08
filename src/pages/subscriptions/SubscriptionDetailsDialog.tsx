import { useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { Amount, Notice } from '../../components/display';
import { DateInput, MoneyInput, Select, TextInput } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { RecordFormModal } from '../../components/RecordForm';
import { ENTITIES } from '../../db/entities';
import type { AnyRecord, Subscription } from '../../db/types';
import { undoAction, type UndoInfo } from '../../finance/actions';
import type { FinanceData } from '../../finance/data';
import {
  changeSubscriptionPrice, confirmCancellation, reactivateSubscription, scheduleCancellation, setSubscriptionStatus,
} from '../../finance/subscriptionActions';
import {
  actualSavings, amountSpent, chargeAmount, feeComparison, formatChangeBps, IMPORTANCE_LABELS, isCharging, monthlyCost, monthlyLimitView, nextChargeDate,
  priceChanges, priceHistory, projectedSavings, subscriptionTransactions, subSchedule, yearlyCost,
} from '../../finance/subscriptions';
import { addDays, addMonths, today as todayISO } from '../../lib/dates';
import { scheduleLabel } from '../../lib/recurrence';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { SubscriptionIcon, SubscriptionStatusBadge } from './SubscriptionStatusBadge';

type Panel = 'price' | 'schedule' | 'confirm' | 'restart' | null;

export function SubscriptionDetailsDialog({ subscriptionId, data, onClose, onEdit, onCharge }: {
  subscriptionId: string | null; data: FinanceData; onClose: () => void; onEdit: (id: string) => void; onCharge: (sub: Subscription) => void;
}) {
  const sub = data.subscriptions.find((s) => s.id === subscriptionId);
  const [fullForm, setFullForm] = useState(false);
  return (
    <>
      <Modal open={!!sub && !fullForm} title={sub?.name ?? 'Subscription'} onClose={onClose} size="lg">
        {sub && <Details key={sub.id} sub={sub} data={data} onEdit={() => onEdit(sub.id)} onCharge={() => onCharge(sub)} onFullForm={() => setFullForm(true)} />}
      </Modal>
      <RecordFormModal entity={ENTITIES.subscriptions} record={sub as unknown as AnyRecord} open={fullForm && !!sub} onClose={() => setFullForm(false)} title={sub ? `Edit ${sub.name}` : 'Edit'} />
    </>
  );
}

function Details({ sub, data, onEdit, onCharge, onFullForm }: { sub: Subscription; data: FinanceData; onEdit: () => void; onCharge: () => void; onFullForm: () => void }) {
  const { money, date } = useSettings();
  const { notify } = useToast();
  const today = todayISO();
  const [panel, setPanel] = useState<Panel>(null);
  const account = data.accounts.find((a) => a.id === sub.accountId)?.name;
  const category = data.categories.find((c) => c.id === sub.categoryId)?.name;
  const history = priceHistory(sub.id, data.subscriptionPrices);
  const changes = priceChanges(history);
  const txs = subscriptionTransactions(sub, data.transactions);
  const next = nextChargeDate(sub, today);
  const reviews = data.subscriptionReviews.filter((r) => !r.archived && r.subscriptionId === sub.id).sort((a, b) => b.month.localeCompare(a.month));

  const run = async (action: () => Promise<UndoInfo>, message: string) => {
    try {
      const undo = await action();
      setPanel(null);
      notify(message, { action: { label: 'Undo', onClick: async () => { await undoAction(undo); notify(undo.label, { tone: 'info' }); } } });
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That could not be saved.', { tone: 'danger' });
    }
  };

  const limit = monthlyLimitView(sub, data.transactions, todayISO().slice(0, 7));
  const facts: Array<[string, ReactNode]> = [
    ['Each charge', <><Amount cents={chargeAmount(sub)} />{sub.feesCents ? <span className="muted small"> (<Amount cents={sub.amountCents} /> + <Amount cents={sub.feesCents} /> taxes and fees)</span> : null}</>],
    ['How often', scheduleLabel(subSchedule(sub))],
    ...(limit ? [
      ['Monthly limit', <><Amount cents={limit.limitCents} /> <span className="muted small">(budgeted at the limit; unused money returns at month end)</span></>] as [string, ReactNode],
      ['Charged this month', <><Amount cents={limit.chargedCents} /> · <Amount cents={limit.remainingCents} /> left{limit.overCents ? <> · over by <Amount cents={limit.overCents} /></> : null}</>] as [string, ReactNode],
      ['Set aside each paycheck', limit.perPaycheckCents ? <Amount cents={limit.perPaycheckCents} /> : 'Split evenly'] as [string, ReactNode],
    ] : []),
    ['Per month', <Amount cents={monthlyCost(sub)} />],
    ['Per year', <Amount cents={yearlyCost(sub)} />],
    ['Next charge', !sub.nextRenewalDate && isCharging(sub) ? 'Renewal date not added yet' : next ? date(next) : sub.autoRenew === false && !['cancelled', 'expired'].includes(sub.status) ? `None (ends ${date(sub.nextRenewalDate)})` : 'None expected'],
    ['Paid from', account ?? 'Not linked'],
    ['Category', category ?? 'None'],
    ...(sub.plan ? [['Plan', sub.plan] as [string, ReactNode]] : []),
    ...(sub.startDate ? [['Started', date(sub.startDate)] as [string, ReactNode]] : []),
    ['Renews by itself', sub.autoRenew === false ? 'No' : 'Yes'],
    ...(sub.trialEndsOn ? [['Free trial ends', date(sub.trialEndsOn)] as [string, ReactNode]] : []),
    ...(sub.cancelDeadline ? [['Last day to cancel', date(sub.cancelDeadline)] as [string, ReactNode]] : []),
    ...(sub.cancelFeeCents ? [['Cancellation fee', <Amount cents={sub.cancelFeeCents} />] as [string, ReactNode]] : []),
    ...(sub.importance ? [['How much it is used', IMPORTANCE_LABELS[sub.importance]] as [string, ReactNode]] : []),
    ...(sub.lastChargeDate ? [['Last expected charge', date(sub.lastChargeDate)] as [string, ReactNode]] : []),
    ...(sub.cancelConfirmation ? [['Confirmation number', sub.cancelConfirmation] as [string, ReactNode]] : []),
    ...(sub.cancelledOn ? [['Canceled on', date(sub.cancelledOn)] as [string, ReactNode]] : []),
  ];

  const charging = isCharging(sub);
  const ended = sub.status === 'cancelled' || sub.status === 'expired';
  return (
    <div className="stack">
      <div className="sub-detail-head">
        <SubscriptionIcon sub={sub} />
        <SubscriptionStatusBadge status={sub.status} />
      </div>
      <dl className="occ-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {sub.website && <p><a href={safeUrl(sub.website)} target="_blank" rel="noopener noreferrer">Open the account page</a> <span className="muted small">(opens the service’s own website)</span></p>}
      {sub.cancelHowTo && <p className="small"><strong>How to cancel:</strong> {sub.cancelHowTo}</p>}
      {sub.notes && <p className="small">{sub.notes}</p>}

      <div className="occ-actions" role="group" aria-label="Actions">
        {charging && <Button variant="primary" onClick={onCharge}>Record a charge</Button>}
        <Button onClick={onEdit}>Quick edit</Button>
        <Button onClick={() => setPanel(panel === 'price' ? null : 'price')} aria-expanded={panel === 'price'}>New price</Button>
        {(sub.status === 'active' || sub.status === 'trial') && <Button variant="ghost" onClick={() => void run(() => setSubscriptionStatus(sub.id, 'considering'), `${sub.name} marked as thinking about canceling. Nothing was canceled.`)}>Thinking about canceling</Button>}
        {sub.status === 'considering' && <Button variant="ghost" onClick={() => void run(() => setSubscriptionStatus(sub.id, 'active'), `Keeping ${sub.name}.`)}>Keep it</Button>}
        {charging && sub.status !== 'cancel_scheduled' && <Button variant="ghost" onClick={() => setPanel(panel === 'schedule' ? null : 'schedule')} aria-expanded={panel === 'schedule'}>Plan cancellation</Button>}
        {!ended && <Button variant="ghost" onClick={() => setPanel(panel === 'confirm' ? null : 'confirm')} aria-expanded={panel === 'confirm'}>I canceled it</Button>}
        {sub.status === 'cancel_scheduled' && <Button variant="ghost" onClick={() => void run(() => reactivateSubscription(sub.id), `Keeping ${sub.name}. The planned cancellation was removed.`)}>Keep it after all</Button>}
        {charging && <Button variant="ghost" onClick={() => void run(() => setSubscriptionStatus(sub.id, 'paused'), `${sub.name} marked as paused.`)}>Mark as paused</Button>}
        {(sub.status === 'paused' || ended) && <Button variant="ghost" onClick={() => setPanel(panel === 'restart' ? null : 'restart')} aria-expanded={panel === 'restart'}>Start again</Button>}
        {!ended && sub.status !== 'paused' && <Button variant="ghost" onClick={() => void run(() => setSubscriptionStatus(sub.id, 'expired'), `${sub.name} marked as ended.`)}>It ended</Button>}
        <Button variant="ghost" onClick={onFullForm}>Full form</Button>
      </div>
      <p className="muted small">Steady only keeps notes. It never contacts the service, cancels anything or makes a payment.</p>

      {panel === 'price' && <PricePanel sub={sub} onSave={(amountCents, feesCents, effectiveDate) => void run(() => changeSubscriptionPrice({ subscriptionId: sub.id, amountCents, feesCents, effectiveDate }), `New ${sub.name} price saved.`)} onCancel={() => setPanel(null)} />}
      {panel === 'schedule' && <SchedulePanel sub={sub} onCancel={() => setPanel(null)} onSave={(input) => void run(() => scheduleCancellation({ subscriptionId: sub.id, ...input }), `Cancellation planned for ${sub.name}. It stays listed until you confirm it is canceled.`)} />}
      {panel === 'confirm' && <ConfirmPanel sub={sub} data={data} onCancel={() => setPanel(null)} onSave={(input) => void run(() => confirmCancellation({ subscriptionId: sub.id, ...input }), `${sub.name} marked as canceled. Its history is kept.`)} />}
      {panel === 'restart' && <RestartPanel sub={sub} onCancel={() => setPanel(null)} onSave={(d) => void run(() => reactivateSubscription(sub.id, d), `${sub.name} is active again.`)} />}

      {(charging || sub.status === 'considering') && !ended && <SavingsPanel sub={sub} />}
      {sub.status === 'cancelled' && <ActualSavingsPanel sub={sub} />}

      <section aria-labelledby={`ph-${sub.id}`} className="stack">
        <h3 id={`ph-${sub.id}`} className="section-subtitle">Price history</h3>
        {history.length === 0 ? <p className="muted small">No prices recorded yet.</p> : (
          <table className="report-table">
            <thead><tr><th scope="col">From</th><th scope="col">Price per charge</th><th scope="col">Change</th></tr></thead>
            <tbody>
              {history.map((p, i) => {
                const change = i > 0 ? changes.find((c) => c.date === p.effectiveDate && c.toCents === p.amountCents) : undefined;
                return (
                  <tr key={p.id}>
                    <td>{date(p.effectiveDate)}</td>
                    <td><Amount cents={p.amountCents} /></td>
                    <td>{change ? <>{change.changeCents > 0 ? 'Up' : 'Down'} {money(Math.abs(change.changeCents))} ({formatChangeBps(change.changeBps)})</> : <span className="muted">{i === 0 ? 'First price' : 'No change'}</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section aria-labelledby={`sp-${sub.id}`} className="stack">
        <h3 id={`sp-${sub.id}`} className="section-subtitle">What you have paid</h3>
        <p className="small">
          <strong><Amount cents={amountSpent(sub, data.transactions)} /></strong> in total from {txs.length} recorded {txs.length === 1 ? 'entry' : 'entries'}
          {' · '}<Amount cents={amountSpent(sub, data.transactions, addMonths(today, -12))} /> in the last 12 months.
        </p>
        {txs.length > 0 && (
          <ul className="occ-payments">
            {txs.slice(-6).reverse().map((t) => <li key={t.id}><span>{date(t.date)} · {t.description}</span><Amount cents={t.kind === 'refund' ? -t.amountCents : t.amountCents} /></li>)}
          </ul>
        )}
      </section>

      {reviews.length > 0 && (
        <section aria-labelledby={`rv-${sub.id}`} className="stack">
          <h3 id={`rv-${sub.id}`} className="section-subtitle">Your reviews</h3>
          <ul className="occ-payments">
            {reviews.slice(0, 4).map((r) => <li key={r.id}><span>{r.month}</span><span className="muted small">{r.decision ? DECISION_WORDS[r.decision] : 'No decision'}</span></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

const DECISION_WORDS = { keep: 'Keep it', downgrade: 'Cheaper plan', pause: 'Pause it', cancel: 'Cancel it', undecided: 'Decide later' } as const;

/** Only http(s) links are opened; anything else is treated as a web address. */
function safeUrl(url: string): string {
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed.replace(/^[a-z]+:/i, '')}`;
}

function PricePanel({ sub, onSave, onCancel }: { sub: Subscription; onSave: (amount: number, fees: number | null, from: string) => void; onCancel: () => void }) {
  const [amount, setAmount] = useState<number | null>(sub.amountCents);
  const [fees, setFees] = useState<number | null>(sub.feesCents ?? null);
  const [from, setFrom] = useState(todayISO());
  const [error, setError] = useState('');
  return (
    <form className="occ-panel stack" noValidate aria-label="New price" onSubmit={(e) => { e.preventDefault(); if (!amount || amount <= 0) return setError('Enter the new price, like 12.99.'); onSave(amount, fees, from); }}>
      <h3 className="section-subtitle">New price</h3>
      <div className="form-grid">
        <MoneyInput label="New price" required value={amount} onChange={(_, c) => { setAmount(c); setError(''); }} />
        <MoneyInput label="Taxes and fees" value={fees} onChange={(_, c) => setFees(c)} />
        <DateInput label="Starting from" required value={from} onChange={setFrom} />
      </div>
      {error && <Notice tone="danger" title={error} />}
      <div className="form-actions"><Button variant="ghost" onClick={onCancel}>Cancel</Button><Button variant="primary" type="submit">Save price</Button></div>
    </form>
  );
}

function SchedulePanel({ sub, onSave, onCancel }: { sub: Subscription; onSave: (input: { requestedOn: string | null; cancelDeadline: string | null; cancelFeeCents: number | null; lastChargeDate: string | null; confirmation: string; followUpDate: string | null }) => void; onCancel: () => void }) {
  const { money } = useSettings();
  const today = todayISO();
  const [deadline, setDeadline] = useState(sub.cancelDeadline ?? '');
  const [fee, setFee] = useState<number | null>(sub.cancelFeeCents ?? null);
  const [lastCharge, setLastCharge] = useState(sub.lastChargeDate ?? '');
  const [confirmation, setConfirmation] = useState(sub.cancelConfirmation ?? '');
  const [requested, setRequested] = useState('');
  const [followUp, setFollowUp] = useState(addDays(sub.cancelDeadline && sub.cancelDeadline > today ? sub.cancelDeadline : today, 3));
  const preview = feeComparison({ ...sub, cancelFeeCents: fee }, today);
  return (
    <form className="occ-panel stack" noValidate aria-label="Plan cancellation" onSubmit={(e) => { e.preventDefault(); onSave({ requestedOn: requested || null, cancelDeadline: deadline || null, cancelFeeCents: fee, lastChargeDate: lastCharge || null, confirmation, followUpDate: followUp || null }); }}>
      <h3 className="section-subtitle">Plan the cancellation</h3>
      <p className="small">Cancel with {sub.name} yourself (Steady cannot do it for you). Note the details here and come back to confirm once it is done. Every field is optional.</p>
      <div className="form-grid">
        <DateInput label="Last day to cancel" value={deadline} onChange={setDeadline} help="Cancel by this date to avoid the next charge or a fee." />
        <MoneyInput label="Early cancellation fee" value={fee} onChange={(_, c) => setFee(c)} />
        <DateInput label="Last charge you expect" value={lastCharge} onChange={setLastCharge} help="Charges after this date are no longer counted." />
        <DateInput label="Asked to cancel on" value={requested} onChange={setRequested} />
        <TextInput label="Confirmation number" value={confirmation} onChange={setConfirmation} />
        <DateInput label="Remind me to check on" value={followUp} onChange={setFollowUp} help="Adds a reminder to make sure it went through." />
      </div>
      {fee ? (
        <p className="small">The fee is {money(fee)}. Stopping would avoid about {money(preview.savings12Cents)} of charges over the next year, so the difference is {money(preview.netCents)}{preview.breakEvenDate ? `, and the fee is covered by ${preview.breakEvenDate}` : ''}.</p>
      ) : null}
      <div className="form-actions"><Button variant="ghost" onClick={onCancel}>Cancel</Button><Button variant="primary" type="submit">Save plan</Button></div>
    </form>
  );
}

function ConfirmPanel({ sub, data, onSave, onCancel }: { sub: Subscription; data: FinanceData; onSave: (input: { cancelledOn: string; confirmation: string; feeCents: number | null; feeAccountId: string | null }) => void; onCancel: () => void }) {
  const [on, setOn] = useState(todayISO());
  const [confirmation, setConfirmation] = useState(sub.cancelConfirmation ?? '');
  const [fee, setFee] = useState<number | null>(null);
  const [feeAccount, setFeeAccount] = useState(sub.accountId ?? '');
  const [sure, setSure] = useState(false);
  return (
    <form className="occ-panel stack" noValidate aria-label="Confirm cancellation" onSubmit={(e) => { e.preventDefault(); if (!sure) return; onSave({ cancelledOn: on, confirmation, feeCents: fee, feeAccountId: feeAccount || null }); }}>
      <h3 className="section-subtitle">Confirm it is canceled</h3>
      <p className="small">Only confirm once {sub.name} has told you it is canceled. Its history stays here, and you can start it again later.</p>
      <div className="form-grid">
        <DateInput label="Canceled on" required value={on} onChange={setOn} />
        <TextInput label="Confirmation number" value={confirmation} onChange={setConfirmation} />
        <MoneyInput label="Fee you were charged" value={fee} onChange={(_, c) => setFee(c)} help="Optional. Saved as a spending entry." />
        {fee ? <Select label="Fee charged to" value={feeAccount} onChange={setFeeAccount} options={data.accounts.filter((a) => !a.archived).map((a) => ({ value: a.id, label: a.name }))} placeholder="Not linked" /> : null}
      </div>
      <label className="checkbox-row"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> I have canceled it with {sub.name}</label>
      <div className="form-actions"><Button variant="ghost" onClick={onCancel}>Not yet</Button><Button variant="primary" type="submit" disabled={!sure}>Mark as canceled</Button></div>
    </form>
  );
}

function RestartPanel({ sub, onSave, onCancel }: { sub: Subscription; onSave: (nextRenewal: string) => void; onCancel: () => void }) {
  const today = todayISO();
  const [next, setNext] = useState(sub.nextRenewalDate > today ? sub.nextRenewalDate : today);
  return (
    <form className="occ-panel stack" noValidate aria-label="Start again" onSubmit={(e) => { e.preventDefault(); if (next) onSave(next); }}>
      <h3 className="section-subtitle">Start {sub.name} again</h3>
      <DateInput label="Next renewal" required value={next} onChange={setNext} />
      <div className="form-actions"><Button variant="ghost" onClick={onCancel}>Cancel</Button><Button variant="primary" type="submit">Start again</Button></div>
    </form>
  );
}

function SavingsPanel({ sub }: { sub: Subscription }) {
  const { money, date } = useSettings();
  const today = todayISO();
  const projected = projectedSavings(sub, today);
  const fee = feeComparison(sub, today);
  if (projected.charges === 0 && !projected.feeCents) return null;
  return (
    <div className="occ-panel small">
      <strong>If it stopped now (estimate):</strong> {projected.charges} fewer {projected.charges === 1 ? 'charge' : 'charges'} in the next 12 months, about {money(projected.chargesCents)}.
      {projected.feeCents > 0 && <> After the {money(projected.feeCents)} fee: {money(projected.netCents)}.{fee.breakEvenDate ? ` The fee is covered by ${date(fee.breakEvenDate)}.` : ' The fee is more than a year of charges.'}</>}
    </div>
  );
}

function ActualSavingsPanel({ sub }: { sub: Subscription }) {
  const { money } = useSettings();
  const saved = actualSavings(sub, todayISO());
  return (
    <div className="occ-panel small">
      <strong>Saved so far:</strong> {money(saved.netCents)} ({saved.charges} {saved.charges === 1 ? 'charge' : 'charges'} that did not happen{saved.feeCents ? `, less the ${money(saved.feeCents)} fee` : ''}).
    </div>
  );
}
