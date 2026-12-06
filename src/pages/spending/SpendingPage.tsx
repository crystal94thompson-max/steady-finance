import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Notice } from '../../components/display';
import { Select, Toggle } from '../../components/fields';
import type { SpendingView } from '../../db/settings';
import type { Transaction } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { categoryTree, reviewInbox } from '../../finance/spending';
import { addDefaultCategories } from '../../finance/spendingActions';
import { useFinanceData } from '../../hooks/useFinanceData';
import { useToast } from '../../state/ToastContext';
import { ModulePage } from '../ModulePlaceholder';
import { BudgetsView } from './BudgetsView';
import { CategoriesView } from './CategoriesView';
import { BulkEntryDialog, ImportDialog } from './EntryDialogs';
import { InsightsView } from './InsightsView';
import { ChallengesView, WaitListView } from './OptionalTools';
import { QuickEntry } from './QuickEntry';
import { ReviewView } from './ReviewView';
import { accountOptions, useSpendingPrefs } from './spendingUi';
import { DeleteDialog, RefundDialog, SplitDialog, TransactionDialog } from './TransactionDialogs';
import { TransactionList, type RowHandlers } from './TransactionList';

const VIEW_LABELS: Record<SpendingView, string> = {
  transactions: 'Transactions', budgets: 'Budgets', review: 'Review', insights: 'Insights', categories: 'Categories', wait: 'Thinking about', challenges: 'No-spend',
};

export function SpendingPage() {
  const data = useFinanceData();
  const [prefs, setPrefs] = useSpendingPrefs();
  const [adding, setAdding] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [splitting, setSplitting] = useState<Transaction | null>(null);
  const [refunding, setRefunding] = useState<Transaction | null>(null);
  const [deleting, setDeleting] = useState<Transaction | null>(null);
  const handlers: RowHandlers = { onEdit: setEditing, onSplit: setSplitting, onRefund: setRefunding, onDelete: setDeleting };

  const actions = (
    <>
      <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Add transaction</Button>
      <Button icon="list" onClick={() => setBulk(true)}>Add several</Button>
      <Button icon="upload" onClick={() => setImporting(true)}>Import CSV</Button>
      <Button variant="ghost" icon="focus" aria-pressed={prefs.focusMode} onClick={() => setPrefs({ focusMode: !prefs.focusMode })}>Focus mode</Button>
    </>
  );

  return (
    <ModulePage moduleId="spending" actions={actions}>
      {!data ? <p className="muted">Loading…</p> : prefs.focusMode ? <FocusView data={data} /> : <SpendingContent data={data} handlers={handlers} />}
      {data && (
        <>
          <TransactionDialog open={adding || editing !== null} transaction={editing} data={data} onClose={() => { setAdding(false); setEditing(null); }} />
          <SplitDialog transaction={splitting} data={data} onClose={() => setSplitting(null)} />
          <RefundDialog transaction={refunding} data={data} onClose={() => setRefunding(null)} />
          <DeleteDialog transaction={deleting} onClose={() => setDeleting(null)} />
          <BulkEntryDialog open={bulk} data={data} onClose={() => setBulk(false)} />
        </>
      )}
      <ImportDialog open={importing} onClose={() => setImporting(false)} />
    </ModulePage>
  );
}

/** Focus mode: just quick entry, the inbox count and budgets that need a look. */
function FocusView({ data }: { data: FinanceData }) {
  const [, setPrefs] = useSpendingPrefs();
  const inbox = reviewInbox(data.transactions).length;
  return (
    <div className="stack focus-spending">
      <Notice tone="info" title="Focus mode" actions={<Button size="sm" variant="ghost" onClick={() => setPrefs({ focusMode: false })}>Show everything</Button>}>
        Only the essentials are shown. {inbox > 0 ? `${inbox} ${inbox === 1 ? 'entry is' : 'entries are'} waiting for review whenever you are ready.` : 'Nothing is waiting for review.'}
      </Notice>
      <QuickEntry data={data} />
      <Card title="Budgets to look at" headingLevel={2}>
        <BudgetsView data={data} onlyAttention />
      </Card>
    </div>
  );
}

function SpendingContent({ data, handlers }: { data: FinanceData; handlers: RowHandlers }) {
  const [prefs, setPrefs] = useSpendingPrefs();
  const { notify } = useToast();
  const inbox = reviewInbox(data.transactions).length;
  const views = (Object.keys(VIEW_LABELS) as SpendingView[]).filter((v) => (v !== 'wait' || prefs.showWaitList) && (v !== 'challenges' || prefs.showChallenges));
  const view = views.includes(prefs.view) ? prefs.view : 'transactions';
  const noCategories = categoryTree(data.categories, { includeArchived: true }).length === 0;

  return (
    <>
      {noCategories && (
        <Notice tone="info" title="Start with some categories?"
          actions={<Button size="sm" onClick={() => void addDefaultCategories().then((n) => notify(`Added ${n} categories. Rename, recolour or archive any of them.`))}>Add suggested categories</Button>}>
          Groceries, Dining out, Transportation, Pet care and nine more. You can change them all, and no budgets are set until you choose.
        </Notice>
      )}
      <nav className="view-tabs" aria-label="Spending sections">
        {views.map((v) => (
          <button key={v} type="button" className="view-tab" aria-current={view === v ? 'page' : undefined} onClick={() => setPrefs({ view: v })}>
            {VIEW_LABELS[v]}{v === 'review' && inbox > 0 ? <span className="count-pill" aria-label={`, ${inbox} waiting`}>{inbox}</span> : null}
          </button>
        ))}
      </nav>
      {view === 'transactions' && (
        <>
          <QuickEntry data={data} />
          <TransactionList data={data} handlers={handlers} />
        </>
      )}
      {view === 'budgets' && <BudgetsView data={data} />}
      {view === 'review' && <ReviewView data={data} handlers={handlers} />}
      {view === 'insights' && <InsightsView data={data} />}
      {view === 'categories' && <CategoriesView data={data} />}
      {view === 'wait' && <WaitListView data={data} />}
      {view === 'challenges' && <ChallengesView data={data} />}
      <SpendingSettings data={data} />
    </>
  );
}

function SpendingSettings({ data }: { data: FinanceData }) {
  const [prefs, setPrefs] = useSpendingPrefs();
  return (
    <CollapsibleSection title="Spending settings" storageId="spending-settings" defaultOpen={false} meta="Default account, tools, reminders">
      <div className="form-grid">
        <Select label="Account quick entry starts with" value={prefs.preferredAccountId} onChange={(v) => setPrefs({ preferredAccountId: v })} options={accountOptions(data.accounts, prefs.preferredAccountId)}
          placeholder="None (choose each time)" help="Usually your main debit card or checking account." />
      </div>
      <Toggle label="Show “Thinking about” (a pause before buying)" checked={prefs.showWaitList} onChange={(v) => setPrefs({ showWaitList: v })} />
      <Toggle label="Show no-spend challenges" checked={prefs.showChallenges} onChange={(v) => setPrefs({ showChallenges: v })} />
      <Toggle label="Remind me to log spending" checked={prefs.remindToLog} onChange={(v) => setPrefs({ remindToLog: v })} help="A gentle note on the dashboard if nothing was entered for a few days. Off by default." />
      <Toggle label="Remind me about the weekly review" checked={prefs.remindWeeklyReview} onChange={(v) => setPrefs({ remindWeeklyReview: v })} help="Once a week, only while the checklist is unfinished." />
      <Toggle label="Let me know when a budget gets close" checked={prefs.notifyBudgets} onChange={(v) => setPrefs({ notifyBudgets: v })} help="Shown with your other reminders. Never more than one note a day." />
    </CollapsibleSection>
  );
}
