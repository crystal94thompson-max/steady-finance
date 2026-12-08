import { DataStatusBadges } from '../../components/DataStatusBadge';
import { isMissing } from '../../finance/dataStatus';
import { useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Amount, Notice } from '../../components/display';
import { Select, Toggle } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { RecordFormModal } from '../../components/RecordForm';
import { ENTITIES } from '../../db/entities';
import type { AnyRecord } from '../../db/types';
import { addBillAttachment, linkBillTo, MAX_ATTACHMENT_BYTES, removeBillAttachment, setBillReminders, setBillStatus } from '../../finance/bills';
import { billMonthly, billSchedule } from '../../finance/billSchedule';
import type { FinanceData } from '../../finance/data';
import { billItems, type RecurringItem } from '../../finance/recurring';
import { addDays, today } from '../../lib/dates';
import { scheduleLabel } from '../../lib/recurrence';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { BillStatusBadge } from './BillStatusBadge';

/** The bill itself (its definition): schedule, settings, attachments and history. */
export function BillDetailsDialog({ billId, data, onClose, onOpenItem }: { billId: string | null; data: FinanceData; onClose: () => void; onOpenItem: (item: RecurringItem) => void }) {
  const bill = billId ? data.bills.find((b) => b.id === billId) : undefined;
  return (
    <Modal open={Boolean(bill)} onClose={onClose} title={bill ? bill.name : ''} size="md">
      {bill && <Body key={bill.id} billId={bill.id} data={data} onOpenItem={onOpenItem} onClose={onClose} />}
    </Modal>
  );
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('That file could not be read.'));
    reader.readAsDataURL(file);
  });
}

function Body({ billId, data, onOpenItem, onClose }: { billId: string; data: FinanceData; onOpenItem: (item: RecurringItem) => void; onClose: () => void }) {
  const bill = data.bills.find((b) => b.id === billId)!;
  const { money, date } = useSettings();
  const { notify } = useToast();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const now = today();
  const items = billItems(data, addDays(now, -400), addDays(now, 62), now).filter((i) => i.sourceId === bill.id);
  const upcoming = items.filter((i) => i.date >= now).slice(0, 4);
  const past = items.filter((i) => i.date < now).reverse().slice(0, 6);
  const paused = bill.status === 'paused';
  const coverValue = bill.coversTable && bill.coversId ? `${bill.coversTable}:${bill.coversId}` : '';
  const coverOptions = [
    ...data.subscriptions.filter((s) => !s.archived).map((s) => ({ value: `subscriptions:${s.id}`, label: `Subscription: ${s.name}` })),
    ...data.debts.filter((d) => !d.archived).map((d) => ({ value: `debts:${d.id}`, label: `Debt: ${d.name}` })),
  ];

  const attempt = async (fn: () => Promise<unknown>, message: string) => {
    setError(null);
    try { await fn(); notify(message); } catch (e) { setError(e instanceof Error ? e.message : 'That did not work. Please try again.'); }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_ATTACHMENT_BYTES) return setError('That file is larger than 2 MB. Try a smaller copy, such as a photo or a single page.');
    await attempt(async () => addBillAttachment(bill.id, { name: file.name, type: file.type, size: file.size, dataUrl: await readFile(file) }), `Attached ${file.name}.`);
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <div className="stack">
      <dl className="occ-facts">
        <div><dt>Amount</dt><dd><Amount cents={bill.amountCents} />{bill.isVariableAmount ? ' (changes)' : ''}</dd></div>
        <div><dt>Repeats</dt><dd>{scheduleLabel(billSchedule(bill))}{bill.endDate ? ` until ${date(bill.endDate)}` : ''}</dd></div>
        <div><dt>About per month</dt><dd><Amount cents={billMonthly(bill)} /></dd></div>
        <div><dt>Paid from</dt><dd>{data.accounts.find((a) => a.id === bill.accountId)?.name ?? 'Not chosen'}{bill.autopay ? ' · autopay' : ''}</dd></div>
        <div><dt>Paycheck</dt><dd>{data.incomeSources.find((s) => s.id === bill.incomeSourceId)?.name ?? 'Not assigned'}{Number(bill.paycheckSplit) > 1 ? ` · split across ${bill.paycheckSplit} paychecks` : ''}</dd></div>
        {bill.website && <div><dt>How to pay</dt><dd>{/^https?:\/\//i.test(bill.website) ? <a href={bill.website} target="_blank" rel="noreferrer noopener">{bill.website}</a> : bill.website}</dd></div>}
      </dl>
      <DataStatusBadges record={bill} />
      {isMissing(bill, 'dueDate') && <Notice tone="warning" title="Due date not added yet">No due dates are created and nothing is set aside for it until you add the date. Choose “Edit bill” and set the first due date.</Notice>}
      {bill.notes && <p className="small">{bill.notes}</p>}
      {paused && <Notice tone="info" title="This bill is paused.">No new due dates are added while it is paused. Earlier ones and their payments are kept.</Notice>}

      <div className="occ-actions">
        <Button icon="edit" onClick={() => setEditing(true)}>Edit bill</Button>
        <Button onClick={() => void attempt(() => setBillStatus(bill.id, paused ? 'active' : 'paused'), paused ? `${bill.name} is active again.` : `${bill.name} is paused.`)}>{paused ? 'Resume' : 'Pause'}</Button>
      </div>
      <Toggle label="Include in reminders" checked={bill.remindersEnabled !== false} onChange={(v) => void attempt(() => setBillReminders(bill.id, v), v ? 'Reminders on for this bill.' : 'Reminders off for this bill.')}
        help={`Mentioned in the reminder summary ${bill.reminderDaysBefore ?? 'a few'} days before it is due. Change the days in Edit bill.`} />
      <Select label="Same payment as" value={coverValue} placeholder="Nothing else" options={coverOptions}
        onChange={(v) => { const [table, id] = v ? v.split(':') : [null, null]; void attempt(() => linkBillTo(bill.id, table as 'subscriptions' | 'debts' | null, id), v ? 'Linked. It is now counted once, as this bill.' : 'Link removed.'); }}
        help="If this bill is also tracked as a subscription or a debt, link them so it is not counted twice. Paying a linked debt also lowers its balance." />

      <section className="stack" aria-labelledby="bill-dates-h">
        <h3 id="bill-dates-h" className="section-subtitle">Due dates</h3>
        <ul className="occ-payments">
          {[...upcoming, ...past].map((i) => (
            <li key={i.key}>
              <button type="button" className="link-button" onClick={() => onOpenItem(i)}>{date(i.date)} · {money(i.amountDueCents)}</button>
              <BillStatusBadge status={i.status} />
            </li>
          ))}
          {items.length === 0 && <li className="muted small">No due dates yet.</li>}
        </ul>
      </section>

      <section className="stack" aria-labelledby="bill-files-h">
        <h3 id="bill-files-h" className="section-subtitle">Attachments</h3>
        <p className="muted small">Statements or letters, up to 2 MB each. They stay on this device.</p>
        {(bill.attachments ?? []).length > 0 && (
          <ul className="occ-payments">
            {(bill.attachments ?? []).map((a) => (
              <li key={a.id}>
                <a href={a.dataUrl} download={a.name}>{a.name}</a>
                <Button size="sm" variant="ghost" onClick={() => void attempt(() => removeBillAttachment(bill.id, a.id), `Removed ${a.name}.`)}>Remove</Button>
              </li>
            ))}
          </ul>
        )}
        <label className="btn btn-secondary btn-md file-button">
          <input ref={fileRef} type="file" className="visually-hidden" accept="image/*,application/pdf" onChange={(e) => void onFile(e.target.files?.[0])} />
          Attach a file
        </label>
      </section>
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions"><Button onClick={onClose}>Close</Button></div>
      <RecordFormModal entity={ENTITIES.bills} record={bill as unknown as AnyRecord} open={editing} onClose={() => setEditing(false)} title={`Edit ${bill.name}`} />
    </div>
  );
}
