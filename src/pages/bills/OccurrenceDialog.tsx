import { useState } from 'react';
import { Button } from '../../components/Button';
import { Amount, Notice } from '../../components/display';
import { DateInput, MoneyInput } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { undoAction, type UndoInfo } from '../../finance/actions';
import { dismissReminder, moveOccurrence, reverseBillPayment, setOccurrenceAmount, setPaymentScheduled, skipOccurrence, snoozeReminder } from '../../finance/bills';
import { isOpen, type RecurringItem } from '../../finance/recurring';
import type { FinanceData } from '../../finance/data';
import { addDays, today } from '../../lib/dates';
import { parseMoney } from '../../lib/money';
import { scheduleLabel } from '../../lib/recurrence';
import { billSchedule } from '../../finance/billSchedule';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { BillStatusBadge } from './BillStatusBadge';

type Panel = null | 'move' | 'amount' | 'scheduled';

/** One due date of one bill: what is owed, what was paid, and the few things you can do about it. */
export function OccurrenceDialog({ item, data, onClose, onPay, onOpenBill }: {
  item: RecurringItem | null; data: FinanceData; onClose: () => void; onPay: (item: RecurringItem) => void; onOpenBill: (billId: string) => void;
}) {
  return (
    <Modal open={item !== null} onClose={onClose} title={item ? `${item.title} · due ${item.date}` : ''} size="md">
      {item && <Body key={item.key} item={item} data={data} onClose={onClose} onPay={onPay} onOpenBill={onOpenBill} />}
    </Modal>
  );
}

function Body({ item, data, onClose, onPay, onOpenBill }: { item: RecurringItem; data: FinanceData; onClose: () => void; onPay: (item: RecurringItem) => void; onOpenBill: (billId: string) => void }) {
  const { money, date } = useSettings();
  const { notify } = useToast();
  const [panel, setPanel] = useState<Panel>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const occ = item.occurrence;
  const payments = occ ? data.billPayments.filter((p) => !p.archived && p.occurrenceId === occ.id).sort((a, b) => a.paidDate.localeCompare(b.paidDate) || a.createdAt.localeCompare(b.createdAt)) : [];
  const accountName = (id: string | null | undefined) => data.accounts.find((a) => a.id === id)?.name;

  const run = async (action: () => Promise<UndoInfo>, message: string, close = true) => {
    setError(null);
    try {
      const undo = await action();
      notify(message, { action: { label: 'Undo', onClick: async () => { await undoAction(undo); notify(undo.label, { tone: 'info' }); } } });
      setPanel(null);
      if (close) onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Please try again.');
    }
  };

  const submitPanel = () => {
    if (!occ) return;
    if (panel === 'move') {
      if (!value) return setError('Choose the new due date.');
      void run(() => moveOccurrence(occ.id, value), `Moved to ${value}. Later dates are unchanged.`);
    } else if (panel === 'amount') {
      const cents = parseMoney(value);
      if (!cents || cents <= 0) return setError('Enter the amount on the bill, like 84.20.');
      void run(() => setOccurrenceAmount(occ.id, cents), 'Amount saved for this due date.');
    } else if (panel === 'scheduled') {
      if (!value) return setError('Choose the date the payment is scheduled for.');
      void run(() => setPaymentScheduled(occ.id, value), 'Noted as scheduled. It still counts as unpaid until you record it.');
    }
  };

  return (
    <div className="stack">
      <div className="occ-summary">
        <BillStatusBadge status={item.status} />
        <dl className="occ-facts">
          <div><dt>Amount due</dt><dd><Amount cents={item.amountDueCents} />{occ?.amountIsActual ? ' (actual)' : item.variable ? ' (usual amount)' : ''}</dd></div>
          <div><dt>Paid so far</dt><dd><Amount cents={item.paidCents} /></dd></div>
          <div><dt>Left to pay</dt><dd><Amount cents={item.remainingCents} /></dd></div>
          {occ && occ.dueDate !== occ.scheduledDate && <div><dt>Usually due</dt><dd>{date(occ.scheduledDate)}</dd></div>}
          {occ?.paymentScheduledFor && <div><dt>Payment scheduled for</dt><dd>{date(occ.paymentScheduledFor)}</dd></div>}
          {item.bill && <div><dt>Repeats</dt><dd>{scheduleLabel(billSchedule(item.bill))}</dd></div>}
        </dl>
      </div>
      {item.autopay && isOpen(item) && <p className="muted small">On autopay. Steady does not assume it went through. Record it once you see it on your statement.</p>}

      {isOpen(item) && (
        <div className="occ-actions">
          <Button variant="primary" icon="check" onClick={() => onPay(item)}>{item.paidCents > 0 ? 'Record the rest' : 'Record payment'}</Button>
          {occ && <Button onClick={() => { setPanel('amount'); setValue(''); }}>Set this amount</Button>}
          {occ && <Button onClick={() => { setPanel('move'); setValue(item.date); }}>Move date</Button>}
          {occ && !occ.paymentScheduledFor && <Button onClick={() => { setPanel('scheduled'); setValue(item.date); }}>Payment is scheduled</Button>}
          {occ?.paymentScheduledFor && <Button onClick={() => void run(() => setPaymentScheduled(occ.id, null), 'Scheduled payment cleared.', false)}>Not scheduled after all</Button>}
          {occ && item.paidCents === 0 && <Button variant="ghost" onClick={() => void run(() => skipOccurrence(occ.id), 'Skipped this time. It is not counted as owed.')}>Skip this time</Button>}
        </div>
      )}
      {occ?.skipped && <Button onClick={() => void run(() => skipOccurrence(occ.id, false), 'It is back on the list.')}>Un-skip</Button>}
      {!occ && <p className="muted small">This date is further ahead than the list goes, so it can be paid but not changed yet.</p>}

      {panel && (
        <form className="occ-panel stack" noValidate onSubmit={(e) => { e.preventDefault(); submitPanel(); }}>
          {panel === 'move' && <DateInput label="New due date (this time only)" required value={value} onChange={setValue} help="The schedule stays the same for later dates." />}
          {panel === 'amount' && <MoneyInput label="Amount on the bill this time" required value={value} onChange={setValue} />}
          {panel === 'scheduled' && <DateInput label="Payment scheduled for" required value={value} onChange={setValue} help="For a payment you set up in your bank. Nothing is paid by Steady." />}
          <div className="form-actions">
            <Button variant="ghost" onClick={() => setPanel(null)}>Cancel</Button>
            <Button variant="primary" type="submit">Save</Button>
          </div>
        </form>
      )}
      {error && <Notice tone="warning" title={error} />}

      <section aria-labelledby="occ-payments-h" className="stack">
        <h3 id="occ-payments-h" className="section-subtitle">Payments for this due date</h3>
        {payments.length === 0 ? <p className="muted small">None recorded yet.</p> : (
          <ul className="occ-payments">
            {payments.map((p) => (
              <li key={p.id}>
                <span>{date(p.paidDate)} · {money(p.amountCents)}{accountName(p.accountId) ? ` from ${accountName(p.accountId)}` : ''}{p.createdTransaction === false && p.transactionId ? ' (linked entry)' : ''}</span>
                <Button size="sm" variant="ghost" onClick={() => void run(() => reverseBillPayment(p.id), 'Payment reversed. The entry and the balance are back to how they were.', false)}>Reverse</Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {occ && isOpen(item) && item.bill?.remindersEnabled !== false && (
        <div className="occ-reminders">
          <span className="muted small">Reminder:</span>
          <Button size="sm" variant="ghost" onClick={() => void run(() => snoozeReminder(occ.id, addDays(today(), 1)), 'Reminder snoozed until tomorrow.', false)}>Snooze a day</Button>
          {!occ.reminderDismissed && <Button size="sm" variant="ghost" onClick={() => void run(() => dismissReminder(occ.id), 'Reminder dismissed for this due date.', false)}>Dismiss</Button>}
        </div>
      )}

      <div className="form-actions">
        <Button variant="ghost" onClick={() => onOpenBill(item.sourceId)}>Bill details</Button>
        <Button onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}
