import { useState } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { Modal } from '../components/Modal';
import { RecordForm } from '../components/RecordForm';
import { getEntity } from '../db/entities';
import type { RecordTableName } from '../db/types';
import { AccountWizard } from '../pages/accounts/AccountWizard';

const CHOICES: Array<{ table: RecordTableName; label: string; hint: string; icon: IconName }> = [
  { table: 'transactions', label: 'Spending or income', hint: 'Something you just bought or received', icon: 'cart' },
  { table: 'bills', label: 'Bill', hint: 'Something due regularly', icon: 'receipt' },
  { table: 'subscriptions', label: 'Subscription', hint: 'A service that renews', icon: 'repeat' },
  { table: 'reminders', label: 'Reminder', hint: 'A money task for a certain day', icon: 'bell' },
  { table: 'accounts', label: 'Account', hint: 'A bank account, card or loan', icon: 'wallet' },
  { table: 'goals', label: 'Savings goal', hint: 'Something you are saving toward', icon: 'sprout' },
];

/** One place to add the most common things from anywhere in the app. */
export function QuickAdd({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [table, setTable] = useState<RecordTableName | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const choose = (next: RecordTableName) => {
    if (next !== 'accounts') return setTable(next);
    // Accounts use the guided setup, one question at a time.
    setTable(null);
    onClose();
    setWizardOpen(true);
  };
  const close = () => {
    setTable(null);
    onClose();
  };
  const entity = table ? getEntity(table) : null;

  return (
    <>
    <AccountWizard open={wizardOpen} onClose={() => setWizardOpen(false)} />
    <Modal
      open={open}
      onClose={close}
      title={entity ? `Add ${entity.singular}` : 'What would you like to add?'}
      description={entity ? 'Fields marked Required are needed. Everything else can be filled in later.' : undefined}
    >
      {entity ? (
        <RecordForm key={entity.table} entity={entity} onSaved={close} onCancel={() => setTable(null)} />
      ) : (
        <ul className="choice-list">
          {CHOICES.map((choice) => (
            <li key={choice.table}>
              <button type="button" className="choice" onClick={() => choose(choice.table)}>
                <span className="choice-icon" aria-hidden="true">
                  <Icon name={choice.icon} />
                </span>
                <span className="choice-text">
                  <span className="choice-label">{choice.label}</span>
                  <span className="muted small">{choice.hint}</span>
                </span>
                <Icon name="chevronRight" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
    </>
  );
}
