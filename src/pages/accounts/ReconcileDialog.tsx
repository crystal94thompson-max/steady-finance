import { useState } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/display';
import { DateInput, MoneyInput, TextInput } from '../../components/fields';
import { Modal } from '../../components/Modal';
import type { Account, Transaction } from '../../db/types';
import { reconcileAccount } from '../../finance/accounts';
import { undoAction } from '../../finance/actions';
import { balanceAt, hasKnownBalance, isLiability } from '../../finance/ledger';
import { today } from '../../lib/dates';
import { parseMoney } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';

/**
 * "Check balance": compare Steady's balance with the bank's. Any difference is saved as a
 * visible balance adjustment, so nothing changes silently and it can always be undone.
 */
export function ReconcileDialog({ account, transactions, onClose }: { account: Account | null; transactions: Transaction[]; onClose: () => void }) {
  return (
    <Modal open={Boolean(account)} onClose={onClose} title={account ? `Check ${account.name} with your bank` : 'Check balance'} description="Look at your bank app or statement, then enter the balance it shows." size="sm">
      {account && <ReconcileForm key={account.id} account={account} transactions={transactions} onClose={onClose} />}
    </Modal>
  );
}

function ReconcileForm({ account, transactions, onClose }: { account: Account; transactions: Transaction[]; onClose: () => void }) {
  const { money } = useSettings();
  const { notify } = useToast();
  const [raw, setRaw] = useState('');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const owes = isLiability(account);
  const known = hasKnownBalance(account);
  const appBalance = known ? balanceAt(account, transactions, date) : null;
  const entered = parseMoney(raw);
  const difference = entered !== null && appBalance !== null ? entered - appBalance : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (entered === null) {
      setError('Enter the balance your bank shows, like 1250.00.');
      return;
    }
    setSaving(true);
    try {
      const { undo, adjustmentCents } = await reconcileAccount({ accountId: account.id, statementBalanceCents: entered, date, note });
      const message = !known
        ? `${account.name} balance saved.`
        : adjustmentCents === 0
          ? `${account.name} matches your bank. Marked as checked.`
          : `${account.name} updated. A balance adjustment of ${money(adjustmentCents, { signDisplay: 'always' })} was added.`;
      notify(message, { action: { label: 'Undo', onClick: () => void undoAction(undo) } });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="stack" onSubmit={submit} noValidate>
      {appBalance !== null && (
        <div className="reconcile-compare">
          <div>
            <span className="small muted">Steady shows {owes ? '(owed)' : ''}</span>
            <strong className="num">{money(appBalance)}</strong>
          </div>
          <div>
            <span className="small muted">Difference</span>
            <strong className="num" aria-live="polite">{difference === null ? '—' : difference === 0 ? 'None' : money(difference, { signDisplay: 'always' })}</strong>
          </div>
        </div>
      )}
      <MoneyInput label={owes ? 'Amount owed at the bank' : 'Balance at the bank'} required value={raw} onChange={(r) => { setRaw(r); setError(null); }} error={error ?? undefined} help={owes ? 'Enter what you owe as a positive number.' : undefined} />
      <DateInput label="Balance on" value={date} onChange={(v) => setDate(v || today())} help="Usually today. Use the statement date if you are checking a statement." />
      <TextInput label="Note" value={note} onChange={setNote} placeholder="e.g. missed a coffee" />
      {difference !== null && difference !== 0 && (
        <Notice tone="info">
          The {money(Math.abs(difference))} difference will be saved as a balance adjustment entry dated {date}, so the history stays complete. It is not counted as spending or income.
        </Notice>
      )}
      <div className="form-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" icon="check" busy={saving}>{difference === 0 ? 'Mark as checked' : 'Save balance'}</Button>
      </div>
    </form>
  );
}
