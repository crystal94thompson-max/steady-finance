import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/Button';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState, Notice, PageHeader } from '../../components/display';
import { RecordFormModal } from '../../components/RecordForm';
import { csvFileName, exportTableCsv } from '../../db/csv';
import { ENTITIES } from '../../db/entities';
import { repo } from '../../db/repository';
import type { Account } from '../../db/types';
import { accountActivityCount, archiveAccount, moveAccount } from '../../finance/accounts';
import { accountSummary, buildAccountSections, sortAccounts, unlinkedTransactions } from '../../finance/accountView';
import { undoAction } from '../../finance/actions';
import { isLiability } from '../../finance/ledger';
import { useFinanceData } from '../../hooks/useFinanceData';
import { today as todayISO } from '../../lib/dates';
import { downloadText } from '../../lib/download';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { AccountCard } from './AccountCard';
import { AccountDetails } from './AccountDetails';
import { AccountWizard } from './AccountWizard';
import { GroupsDialog } from './GroupsDialog';
import { NetWorthPanel } from './NetWorthPanel';
import { ReconcileDialog } from './ReconcileDialog';

/**
 * Accounts: every account as the same kind of card, sorted into your own groups and then by type.
 * Balances come from the entries in each account; "Check balance" compares with the bank.
 */
export function AccountsPage() {
  const data = useFinanceData();
  const { settings, update, moneyText } = useSettings();
  const { notify } = useToast();
  const [wizard, setWizard] = useState<{ resume: Account | null } | null>(null);
  const [reconciling, setReconciling] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Account | null>(null);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [deleting, setDeleting] = useState<Account | null>(null);
  const today = todayISO();

  const sections = useMemo(() => (data ? buildAccountSections(data.accounts, data.accountGroups, data.transactions) : []), [data]);
  const archived = useMemo(() => (data ? sortAccounts(data.accounts.filter((a) => a.archived)) : []), [data]);

  if (!data) return <div className="page"><p className="muted">Loading…</p></div>;

  const byId = (id: string | null) => (id ? data.accounts.find((a) => a.id === id) ?? null : null);
  const activeCount = data.accounts.filter((a) => !a.archived).length;
  const unlinked = unlinkedTransactions(data.transactions).length;
  const collapsed = new Set(settings.accounts.collapsed);
  const setOpen = (key: string, open: boolean) => {
    const next = open ? settings.accounts.collapsed.filter((k) => k !== key) : [...new Set([...settings.accounts.collapsed, key])];
    void update({ accounts: { collapsed: next } });
  };

  const archive = async (account: Account) => {
    const undo = await archiveAccount(account.id);
    notify(`Archived ${account.name}. Its history is kept and still counts in past totals.`, { tone: 'info', action: { label: 'Undo', onClick: () => void undoAction(undo) } });
  };
  const restore = async (account: Account) => {
    await repo('accounts').restore(account.id);
    notify(`Restored ${account.name}.`);
  };
  const askDelete = async (account: Account) => {
    if ((await accountActivityCount(account.id)) > 0) {
      notify(`${account.name} has entries, so it stays archived to keep your history correct.`, { tone: 'info' });
      return;
    }
    setDeleting(account);
  };
  const confirmDelete = async () => {
    if (!deleting) return;
    const removed = await repo('accounts').delete(deleting.id);
    notify(`Deleted ${deleting.name}.`, { tone: 'info', action: { label: 'Undo', onClick: async () => void (await repo('accounts').undoDelete(removed as never)) } });
    setDeleting(null);
  };
  const exportCsv = async () => {
    downloadText(csvFileName('accounts'), await exportTableCsv('accounts'), 'text/csv');
    notify('Downloaded accounts as a CSV file.');
  };

  return (
    <div className="page stack">
      <PageHeader
        title="Accounts"
        icon="wallet"
        description="Your bank accounts, cards, loans and investments in one place. Steady never asks for bank logins."
        actions={
          <>
            {activeCount > 0 && <Button variant="ghost" icon="list" onClick={() => setGroupsOpen(true)}>Groups</Button>}
            {activeCount > 0 && <Button variant="ghost" icon="download" onClick={exportCsv}>Export CSV</Button>}
            <Button variant="primary" icon="plus" onClick={() => setWizard({ resume: null })}>Add account</Button>
          </>
        }
      />

      {activeCount === 0 && archived.length === 0 ? (
        <EmptyState icon="wallet" title="No accounts yet" action={<Button variant="primary" icon="plus" onClick={() => setWizard({ resume: null })}>Add your first account</Button>}>
          Start with the account you use most, usually checking. Setup asks one question at a time, and you can save and finish later.
        </EmptyState>
      ) : (
        <>
          {unlinked > 0 && (
            <Notice tone="info" title={`${unlinked} ${unlinked === 1 ? 'entry is' : 'entries are'} not linked to an account`} actions={<Link className="btn btn-secondary btn-sm" to="/spending">Review entries</Link>}>
              They still count in spending, but do not change any balance. Choose an account for each when you have a moment.
            </Notice>
          )}

          {activeCount > 0 && (
            <CollapsibleSection title="Net worth" open={settings.accounts.showNetWorth} onOpenChange={(open) => void update({ accounts: { showNetWorth: open } })} optional>
              <NetWorthPanel data={data} />
            </CollapsibleSection>
          )}

          {sections.map((section) => {
            const ids = section.accounts.map((a) => a.id);
            const anyHidden = section.accounts.some((a) => a.hideBalance);
            const allOwed = section.accounts.length > 0 && section.accounts.every((a) => isLiability(a));
            const total = allOwed ? `${moneyText(-section.totalCents)} owed` : moneyText(section.totalCents);
            const meta = `${section.accounts.length} ${section.accounts.length === 1 ? 'account' : 'accounts'}${section.accounts.length && !anyHidden ? ` · ${total}` : ''}`;
            return (
              <CollapsibleSection key={section.key} title={section.title} meta={meta} open={!collapsed.has(section.key)} onOpenChange={(open) => setOpen(section.key, open)}>
                {section.accounts.length === 0 ? (
                  <p className="muted small">No accounts in this group yet. Use “Groups” to add some.</p>
                ) : (
                  <div className="acct-grid">
                    {section.accounts.map((account, i) => (
                      <AccountCard
                        key={account.id}
                        summary={accountSummary(account, data.transactions, today)}
                        today={today}
                        onDetails={() => setDetailsId(account.id)}
                        onReconcile={() => setReconciling(account.id)}
                        onFinishSetup={() => setWizard({ resume: account })}
                        onEdit={() => setEditing(account)}
                        onArchive={() => void archive(account)}
                        onMove={section.accounts.length > 1 ? (delta) => void moveAccount(ids, account.id, delta) : undefined}
                        canMoveUp={i > 0}
                        canMoveDown={i < section.accounts.length - 1}
                      />
                    ))}
                  </div>
                )}
              </CollapsibleSection>
            );
          })}

          {archived.length > 0 && (
            <CollapsibleSection title="Archived accounts" meta={`${archived.length}`} storageId="accounts-archived" defaultOpen={false} optional>
              <p className="muted small">Archived accounts are hidden from everyday views. Their entries and history are kept, and still count in past net worth.</p>
              <ul className="archived-list">
                {archived.map((a) => (
                  <li key={a.id} className="row-between">
                    <button type="button" className="link-button" onClick={() => setDetailsId(a.id)}>{a.name}</button>
                    <div className="row-actions">
                      <Button size="sm" variant="ghost" icon="restore" onClick={() => void restore(a)} aria-label={`Restore ${a.name}`}>Restore</Button>
                      <Button size="sm" variant="ghost" icon="trash" label={`Delete ${a.name}`} onClick={() => void askDelete(a)} />
                    </div>
                  </li>
                ))}
              </ul>
            </CollapsibleSection>
          )}
        </>
      )}

      <AccountWizard open={wizard !== null} resume={wizard?.resume ?? null} onClose={() => setWizard(null)} />
      <ReconcileDialog account={byId(reconciling)} transactions={data.transactions} onClose={() => setReconciling(null)} />
      <AccountDetails
        account={byId(detailsId)}
        accounts={data.accounts}
        subscriptions={data.subscriptions}
        transactions={data.transactions}
        reconciliations={data.reconciliations}
        snapshots={data.balanceSnapshots}
        onClose={() => setDetailsId(null)}
        onReconcile={(a) => { setDetailsId(null); setReconciling(a.id); }}
        onEdit={(a) => { setDetailsId(null); setEditing(a); }}
      />
      <RecordFormModal entity={ENTITIES.accounts} record={editing} open={Boolean(editing)} onClose={() => setEditing(null)} />
      <GroupsDialog open={groupsOpen} onClose={() => setGroupsOpen(false)} groups={data.accountGroups} accounts={data.accounts} />
      <ConfirmDialog open={Boolean(deleting)} title={`Delete ${deleting?.name ?? ''}?`} confirmLabel="Delete" onCancel={() => setDeleting(null)} onConfirm={confirmDelete}>
        <p>This account has no entries, so it can be removed completely. You will have a few seconds to undo.</p>
      </ConfirmDialog>
    </div>
  );
}
