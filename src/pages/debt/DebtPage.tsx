import { useState } from 'react';
import { Button } from '../../components/Button';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { TextInput, Toggle } from '../../components/fields';
import type { DebtView as DebtTab } from '../../db/settings';
import type { Debt, DebtEntryKind, DebtPayment } from '../../db/types';
import type { DebtView } from '../../finance/debtMath';
import { useFinanceData } from '../../hooks/useFinanceData';
import type { Cents } from '../../lib/money';
import { ModulePage } from '../ModulePlaceholder';
import { setAsideFor } from '../setAside';
import { DebtRoutine } from './DebtRoutine';
import { DebtSimulatorView } from './DebtSimulatorView';
import { DebtsView, type DebtActions } from './DebtsView';
import { BnplDialog, ClassifyDialog, DebtEntryDialog, DebtFormModal, RateDialog, ReconcileDebtDialog, useDebtModel, useDebtPrefs } from './debtUi';
import { BnplView, CreditView, HistoryView, MilestonesView } from './DetailViews';
import { OverviewView } from './OverviewView';
import { PlanView } from './PlanView';

const TABS: Array<{ id: DebtTab; label: string }> = [
  { id: 'overview', label: 'Overview' }, { id: 'debts', label: 'Debts' }, { id: 'plan', label: 'Plan' }, { id: 'simulator', label: 'What if' },
  { id: 'bnpl', label: 'Pay later' }, { id: 'credit', label: 'Credit used' }, { id: 'milestones', label: 'Milestones' }, { id: 'history', label: 'History' },
];

export function DebtPage() {
  const data = useFinanceData();
  const [prefs, setPrefs] = useDebtPrefs();
  const [entry, setEntry] = useState<{ debtId: string | null; kind: DebtEntryKind; amountCents: Cents | null } | null>(null);
  const [editing, setEditing] = useState<Debt | null | 'new'>(null);
  const [bnpl, setBnpl] = useState(false);
  const [reconcile, setReconcile] = useState<DebtView | null>(null);
  const [rate, setRate] = useState<DebtView | null>(null);
  const [classify, setClassify] = useState<DebtPayment | null>(null);
  const [routine, setRoutine] = useState(false);

  const actions: DebtActions = {
    onPay: (debtId) => setEntry({ debtId, kind: 'minimum', amountCents: null }),
    onEntry: (debtId) => setEntry({ debtId, kind: 'charge', amountCents: null }),
    onEdit: (debt) => setEditing(debt),
    onReconcile: setReconcile,
    onRate: setRate,
    onClassify: setClassify,
  };
  const header = (
    <>
      <Button variant="primary" icon="plus" onClick={() => setEntry({ debtId: null, kind: 'minimum', amountCents: null })} disabled={!data?.debts.length}>Record a payment</Button>
      <Button icon="focus" onClick={() => setRoutine(true)} disabled={!data?.debts.length}>Monthly check-in</Button>
      <Button icon="plus" onClick={() => setEditing('new')}>Add a debt</Button>
    </>
  );

  return (
    <ModulePage moduleId="debt" actions={header}>
      <nav className="view-tabs" aria-label="Debt views">
        {TABS.map((t) => (
          <button key={t.id} type="button" className="view-tab" aria-current={prefs.view === t.id ? 'page' : undefined} onClick={() => setPrefs({ view: t.id })}>{t.label}</button>
        ))}
      </nav>
      {!data ? <p className="muted">Loading…</p> : <DebtBody data={data} view={prefs.view} actions={actions} onAdd={() => setEditing('new')} onAddPlan={() => setBnpl(true)} setView={(v) => setPrefs({ view: v })}
        routine={routine} onCloseRoutine={() => setRoutine(false)} onPayExtra={(debtId, kind, amountCents) => setEntry({ debtId, kind, amountCents })} />}
      {data && (
        <>
          <DebtEntryDialog key={entry ? `${entry.debtId}-${entry.kind}-${entry.amountCents}` : 'closed'} open={Boolean(entry)} data={data} debtId={entry?.debtId} kind={entry?.kind} amountCents={entry?.amountCents} onClose={() => setEntry(null)} />
          <DebtFormModal open={editing !== null} debt={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
          <BnplDialog open={bnpl} data={data} onClose={() => setBnpl(false)} />
          <ReconcileDebtDialog key={reconcile?.debt.id ?? 'none'} view={reconcile} onClose={() => setReconcile(null)} />
          <RateDialog key={rate?.debt.id ?? 'no-rate'} view={rate} onClose={() => setRate(null)} />
          <ClassifyDialog key={classify?.id ?? 'no-split'} entry={classify} onClose={() => setClassify(null)} />
        </>
      )}
      <DebtSettings />
    </ModulePage>
  );
}

function DebtBody({ data, view, actions, onAdd, onAddPlan, setView, routine, onCloseRoutine, onPayExtra }: {
  data: NonNullable<ReturnType<typeof useFinanceData>>; view: DebtTab; actions: DebtActions; onAdd: () => void; onAddPlan: () => void; setView: (v: DebtTab) => void;
  routine: boolean; onCloseRoutine: () => void; onPayExtra: (debtId: string, kind: DebtEntryKind, cents: Cents) => void;
}) {
  const model = useDebtModel(data);
  const setAside = setAsideFor(data, 'debt');
  return (
    <>
      {view === 'overview' && <OverviewView data={data} model={model} onPay={actions.onPay} onAdd={onAdd} onShowPlan={() => setView('plan')} />}
      {view === 'debts' && <DebtsView data={data} model={model} actions={actions} onAdd={onAdd} onAddPlan={onAddPlan} setAside={setAside} />}
      {view === 'plan' && <PlanView data={data} model={model} />}
      {view === 'simulator' && <DebtSimulatorView data={data} model={model} />}
      {view === 'bnpl' && <BnplView model={model} onAdd={onAddPlan} onPay={actions.onPay} />}
      {view === 'credit' && <CreditView data={data} model={model} />}
      {view === 'milestones' && <MilestonesView data={data} model={model} />}
      {view === 'history' && <HistoryView data={data} onClassify={actions.onClassify} />}
      <DebtRoutine open={routine} data={data} model={model} actions={actions} onPayExtra={onPayExtra} onClose={onCloseRoutine} />
    </>
  );
}

function DebtSettings() {
  const [prefs, setPrefs] = useDebtPrefs();
  const days = (raw: string) => Math.max(0, Math.min(60, Number.parseInt(raw, 10) || 0));
  return (
    <CollapsibleSection title="Debt settings and reminders" storageId="debt-settings" defaultOpen={false} optional>
      <div className="stack">
        <p className="small muted">Reminders appear on your Dashboard and calendar. Steady never makes a payment for you.</p>
        <Toggle label="Remind me before debt payments are due" checked={prefs.remindPayments} onChange={(v) => setPrefs({ remindPayments: v })} />
        {prefs.remindPayments && <TextInput label="Days before" value={String(prefs.paymentDays)} onChange={(v) => setPrefs({ paymentDays: days(v) })} inputMode="numeric" />}
        <Toggle label="Remind me before a promotional rate ends" checked={prefs.remindPromo} onChange={(v) => setPrefs({ remindPromo: v })} />
        {prefs.remindPromo && <TextInput label="Days before it ends" value={String(prefs.promoDays)} onChange={(v) => setPrefs({ promoDays: days(v) })} inputMode="numeric" />}
        <Toggle label="Remind me to do the monthly check-in" checked={prefs.remindRoutine} onChange={(v) => setPrefs({ remindRoutine: v })} />
        <Toggle label="One summary line instead of a reminder per debt" checked={prefs.summary} onChange={(v) => setPrefs({ summary: v })} />
        <Toggle label="Show one debt at a time on the overview" checked={prefs.focusMode} onChange={(v) => setPrefs({ focusMode: v })} />
        <Toggle label="Show a short note when a milestone is reached" checked={prefs.celebrations} onChange={(v) => setPrefs({ celebrations: v })} />
      </div>
    </CollapsibleSection>
  );
}
