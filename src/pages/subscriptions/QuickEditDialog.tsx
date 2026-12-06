import { useState } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/display';
import { DateInput, MoneyInput, Select } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { IMPORTANCE_OPTIONS } from '../../db/entities';
import { repo } from '../../db/repository';
import type { Subscription, SubscriptionImportance } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { changeSubscriptionPrice } from '../../finance/subscriptionActions';
import { today } from '../../lib/dates';
import { useToast } from '../../state/ToastContext';

/**
 * Quick edit for the things that change most: price, taxes and fees, next renewal, how much it
 * is used, and the account it is charged to. A new price is added to the price history.
 */
export function QuickEditDialog({ subscriptionId, data, onClose }: { subscriptionId: string | null; data: FinanceData; onClose: () => void }) {
  const sub = data.subscriptions.find((s) => s.id === subscriptionId);
  return (
    <Modal open={!!sub} title={sub ? `Quick edit: ${sub.name}` : 'Quick edit'} onClose={onClose} size="sm">
      {sub && <QuickEditForm key={sub.id} sub={sub} data={data} onDone={onClose} />}
    </Modal>
  );
}

function QuickEditForm({ sub, data, onDone }: { sub: Subscription; data: FinanceData; onDone: () => void }) {
  const { notify } = useToast();
  const [amount, setAmount] = useState<number | null>(sub.amountCents);
  const [fees, setFees] = useState<number | null>(sub.feesCents ?? null);
  const [priceFrom, setPriceFrom] = useState(today());
  const [renewal, setRenewal] = useState(sub.nextRenewalDate);
  const [importance, setImportance] = useState<string>(sub.importance ?? '');
  const [accountId, setAccountId] = useState(sub.accountId ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const priceChanged = amount !== sub.amountCents || (fees ?? null) !== (sub.feesCents ?? null);

  const save = async () => {
    if (amount === null || amount <= 0) return setError('Enter the price, like 9.99.');
    if (fees !== null && fees < 0) return setError('Taxes and fees cannot be below zero.');
    if (!renewal) return setError('Choose the next renewal date.');
    setSaving(true);
    try {
      if (priceChanged) await changeSubscriptionPrice({ subscriptionId: sub.id, amountCents: amount, feesCents: fees, effectiveDate: priceFrom || today() });
      await repo('subscriptions').update(sub.id, {
        nextRenewalDate: renewal, importance: (importance || null) as SubscriptionImportance | null, accountId: accountId || null,
      } as never);
      notify(`${sub.name} updated.`);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }} aria-label={`Quick edit ${sub.name}`}>
      <div className="form-grid">
        <MoneyInput label="Price" required value={amount} onChange={(_, c) => { setAmount(c); setError(null); }} />
        <MoneyInput label="Taxes and fees" value={fees} onChange={(_, c) => setFees(c)} help="Added to each charge. Optional." />
        {priceChanged && <DateInput label="New price from" value={priceFrom} onChange={setPriceFrom} help="Saved in the price history." />}
        <DateInput label="Next renewal" required value={renewal} onChange={setRenewal} />
        <Select label="How much it is used" value={importance} onChange={setImportance} options={IMPORTANCE_OPTIONS} placeholder="Not set" />
        <Select label="Paid from" value={accountId} onChange={setAccountId} options={data.accounts.filter((a) => !a.archived).map((a) => ({ value: a.id, label: a.name }))} placeholder="Not linked" />
      </div>
      {error && <Notice tone="danger" title={error} />}
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        <Button variant="primary" type="submit" busy={saving}>Save</Button>
      </div>
    </form>
  );
}
