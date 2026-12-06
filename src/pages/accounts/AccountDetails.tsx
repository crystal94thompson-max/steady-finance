import { useMemo, useState } from 'react';
import { Button } from '../../components/Button';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { EmptyState, StatusBadge } from '../../components/display';
import { Modal } from '../../components/Modal';
import { RecordFormModal } from '../../components/RecordForm';
import { ENTITIES, TRANSACTION_KIND_OPTIONS } from '../../db/entities';

const KIND_LABEL = Object.fromEntries(TRANSACTION_KIND_OPTIONS.map((o) => [o.value, o.label]));
import type { Account, BalanceSnapshot, Reconciliation, Subscription, Transaction } from '../../db/types';
import { chargeAmount, isCharging, monthlyCost, nextChargeDate, subSchedule } from '../../finance/subscriptions';
import { scheduleLabel } from '../../lib/recurrence';
import { accountLedger, accountSummary } from '../../finance/accountView';
import { transactionEffect } from '../../finance/ledger';
import { formatBps } from '../../lib/money';
import { today } from '../../lib/dates';
import { setAsideByAccount } from '../../finance/allocations';
import { savingsFunding } from '../../finance/savingsMath';
import { useFinanceData } from '../../hooks/useFinanceData';
import { useSettings } from '../../state/SettingsContext';

const SNAPSHOT_SOURCE: Record<BalanceSnapshot['source'], string> = {
  opening: 'Set up',
  reconcile: 'Checked with bank',
  daily: 'Daily record',
  archive: 'Archived',
  migration: 'Carried over from the earlier version',
};

interface Props {
  account: Account | null;
  accounts: Account[];
  transactions: Transaction[];
  reconciliations: Reconciliation[];
  snapshots: BalanceSnapshot[];
  /** Subscriptions charged to accounts, to list the ones charged here. */
  subscriptions?: Subscription[];
  onClose: () => void;
  onReconcile: (account: Account) => void;
  onEdit: (account: Account) => void;
}

/** Everything about one account: its details, every entry with a running balance, and its history. */
export function AccountDetails(props: Props) {
  return (
    <Modal open={Boolean(props.account)} onClose={props.onClose} title={props.account?.name ?? 'Account'} description={props.account ? 'Entries, balance history and checks for this account.' : undefined} size="lg">
      {props.account && <DetailsBody key={props.account.id} {...props} account={props.account} />}
    </Modal>
  );
}

function DetailsBody({ account, accounts, transactions, reconciliations, snapshots, subscriptions = [], onReconcile, onEdit }: Props & { account: Account }) {
  const { money, moneyText, date, settings } = useSettings();
  const [adding, setAdding] = useState<null | 'entry' | 'transfer'>(null);
  const summary = accountSummary(account, transactions, today());
  const ledger = useMemo(() => accountLedger(account, transactions, transactionEffect), [account, transactions]);
  const nameOf = (id: string | null) => (id ? accounts.find((a) => a.id === id)?.name ?? 'Another account' : 'An account not tracked here');
  const recs = reconciliations.filter((r) => r.accountId === account.id && !r.archived).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const history = snapshots.filter((s) => s.accountId === account.id && !s.archived).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const hidden = account.hideBalance;
  const data = useFinanceData();
  const setAside = data && !summary.liability ? setAsideByAccount(data, today()).get(account.id) ?? 0 : 0;

  const facts: Array<[string, string]> = [
    ['Type', summary.typeLabel],
    [summary.liability ? 'Owed' : 'Balance', summary.balanceKnown ? moneyText(summary.balanceCents) : 'Not entered yet'],
  ];
  if (summary.availableCents !== null && summary.pendingCents > 0) facts.push(['Available (after pending)', moneyText(summary.availableCents)]);
  if (summary.creditAvailableCents !== null) facts.push(['Credit available', moneyText(summary.creditAvailableCents)]);
  if (account.creditLimitCents != null) facts.push(['Credit limit', moneyText(account.creditLimitCents)]);
  if (account.minimumPaymentCents != null) facts.push(['Minimum payment', moneyText(account.minimumPaymentCents)]);
  if (account.paymentDueDate) facts.push(['Next payment due', date(account.paymentDueDate)]);
  if (account.aprBps != null) facts.push(['Interest rate', formatBps(account.aprBps)]);
  if (account.institution) facts.push(['Bank or provider', account.institution]);
  if (setAside > 0) facts.push(['Set aside in the paycheck planner', `${moneyText(setAside)} (still in this balance)`]);
  // Goals divide this account's balance between them; they are not extra money.
  const funding = data && !summary.liability ? savingsFunding(data).accounts.find((a) => a.account.id === account.id) : undefined;
  if (funding && funding.goals.length > 0) {
    facts.push(['Given to savings goals', `${moneyText(funding.assignedCents)} (part of this balance, not extra money)`]);
    facts.push([funding.overCents > 0 ? 'Goals hold more than the balance by' : 'Not given to a goal', moneyText(funding.overCents > 0 ? funding.overCents : funding.unassignedCents)]);
  }
  const asDebt = data?.debts.find((d) => !d.archived && d.accountId === account.id);
  if (asDebt) facts.push(['Repayment', `Tracked as the debt “${asDebt.name}” in Debt Management, using this balance`]);
  if (summary.purposeLabel) facts.push(['Purpose', summary.purposeLabel]);
  facts.push(['Started tracking', date(account.openingDate)]);
  if (summary.balanceKnown) facts.push(['Last checked', date(summary.lastConfirmed)]);

  return (
    <div className="stack">
      <div className="row wrap">
        <Button variant="primary" icon="check" onClick={() => onReconcile(account)}>Check balance</Button>
        <Button icon="plus" onClick={() => setAdding('entry')}>Add entry</Button>
        <Button icon="transfer" onClick={() => setAdding('transfer')}>Transfer or payment</Button>
        <Button variant="ghost" icon="edit" onClick={() => onEdit(account)}>Edit details</Button>
      </div>
      {hidden && <p className="small muted">This balance is set to stay hidden. Amounts below are shown because you opened the details.</p>}

      <dl className="details-list">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="small muted">{label}</dt>
            <dd className="num">{value}</dd>
          </div>
        ))}
      </dl>
      {account.notes && <p className="small">{account.notes}</p>}

      <CollapsibleSection title="Entries" headingLevel={3} meta={`${ledger.length}`} storageId="account-details-entries">
        {ledger.length === 0 ? (
          <EmptyState icon="list" title="No entries yet">Purchases, payments and transfers that use this account will appear here.</EmptyState>
        ) : (
          <div className="table-wrap" role="region" aria-label={`Entries for ${account.name}`} tabIndex={0}>
            <table className="table compact">
              <caption className="visually-hidden">Entries for {account.name}, newest first, with the balance after each one</caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Description</th>
                  <th scope="col">Type</th>
                  <th scope="col" className="align-end">Change</th>
                  <th scope="col" className="align-end">Balance after</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((row) => (
                  <tr key={row.transaction.id}>
                    <td className="num nowrap">{date(row.transaction.date, 'short')}</td>
                    <td>
                      {row.transaction.description}
                      {row.otherAccountId !== null || row.transaction.kind === 'transfer' ? (
                        <span className="small muted"> · {row.transaction.accountId === account.id ? 'to' : 'from'} {nameOf(row.transaction.accountId === account.id ? row.transaction.transferAccountId ?? null : row.transaction.accountId ?? null)}</span>
                      ) : null}
                      {row.transaction.status === 'pending' && <> <StatusBadge tone="warning">Pending</StatusBadge></>}
                      {!row.counted && row.transaction.status === 'cleared' && <span className="small muted"> · before tracking started</span>}
                    </td>
                    <td className="small">{KIND_LABEL[row.transaction.kind] ?? row.transaction.kind}</td>
                    <td className="align-end num">{settings.hideAmounts ? 'Hidden' : money(row.changeCents, { signDisplay: 'exceptZero' })}</td>
                    <td className="align-end num">{row.runningCents === null ? <span className="muted">—</span> : moneyText(row.runningCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {summary.liability && <p className="small muted">For {summary.typeLabel.toLowerCase()} accounts, the balance is the amount owed: purchases raise it and payments lower it.</p>}
      </CollapsibleSection>

      {funding && funding.goals.length > 0 && (
        <CollapsibleSection title="Savings goals in this account" headingLevel={3} defaultOpen={false} optional storageId="account-details-goals" meta={`${funding.goals.length}`}>
          <ul className="history-list">
            {funding.goals.map((g) => (
              <li key={g.id}><span>{g.name}</span><span className="small muted">{g.status === 'paused' ? 'paused' : g.status === 'completed' ? 'reached' : `target ${moneyText(g.targetCents)}`}</span><span className="num">{moneyText(g.savedCents)}</span></li>
            ))}
          </ul>
        </CollapsibleSection>
      )}

      {subscriptions.some((s) => !s.archived && s.accountId === account.id && isCharging(s)) && (
        <CollapsibleSection title="Subscriptions charged here" headingLevel={3} defaultOpen={false} optional storageId="account-details-subscriptions"
          meta={`${moneyText(subscriptions.filter((s) => !s.archived && s.accountId === account.id && isCharging(s)).reduce((sum, s) => sum + monthlyCost(s), 0))} a month`}>
          <ul className="history-list">
            {subscriptions.filter((s) => !s.archived && s.accountId === account.id && isCharging(s)).sort((a, b) => a.name.localeCompare(b.name)).map((s) => {
              const next = nextChargeDate(s, today());
              return (
                <li key={s.id}>
                  <span>{s.name}</span>
                  <span className="small muted">{scheduleLabel(subSchedule(s)).toLowerCase()}{next ? ` · next ${date(next, 'short')}` : ''}</span>
                  <span className="num">{moneyText(chargeAmount(s))}</span>
                </li>
              );
            })}
          </ul>
        </CollapsibleSection>
      )}

      <CollapsibleSection title="Balance history" headingLevel={3} meta={`${history.length}`} defaultOpen={false} optional storageId="account-details-history">
        {history.length === 0 ? (
          <p className="muted small">Steady records the balance when you set up or check an account, and once a day when it changes.</p>
        ) : (
          <ul className="history-list">
            {history.map((s) => (
              <li key={s.id}>
                <span className="num">{date(s.date, 'short')}</span>
                <span>{SNAPSHOT_SOURCE[s.source]}</span>
                <span className="num">{moneyText(s.balanceCents)}</span>
              </li>
            ))}
          </ul>
        )}
      </CollapsibleSection>

      <CollapsibleSection title="Balance checks" headingLevel={3} meta={`${recs.length}`} defaultOpen={false} optional storageId="account-details-checks">
        {recs.length === 0 ? (
          <p className="muted small">No checks yet. Use “Check balance” to compare with your bank.</p>
        ) : (
          <ul className="history-list">
            {recs.map((r) => (
              <li key={r.id}>
                <span className="num">{date(r.date, 'short')}</span>
                <span>
                  Bank showed <span className="num">{moneyText(r.statementBalanceCents)}</span>
                  {r.notes ? <span className="muted"> · {r.notes}</span> : null}
                </span>
                <span className="num">{r.adjustmentCents === 0 ? 'Matched' : settings.hideAmounts ? 'Adjusted' : money(r.adjustmentCents, { signDisplay: 'always' })}</span>
              </li>
            ))}
          </ul>
        )}
      </CollapsibleSection>

      <RecordFormModal
        entity={ENTITIES.transactions}
        open={adding !== null}
        onClose={() => setAdding(null)}
        title={adding === 'transfer' ? 'Add a transfer or payment' : `Add an entry to ${account.name}`}
        initial={adding === 'transfer' ? { kind: 'transfer', accountId: summary.liability ? null : account.id, transferAccountId: summary.liability ? account.id : null, description: summary.liability ? `Payment to ${account.name}` : 'Transfer' } : { accountId: account.id }}
      />
    </div>
  );
}
