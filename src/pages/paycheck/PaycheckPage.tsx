import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Notice } from '../../components/display';
import { DateInput, MoneyInput, Select, TextInput, Toggle } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { RecordManager } from '../../components/RecordManager';
import type { PaycheckPrefs, PaycheckView as PaycheckTab } from '../../db/settings';
import { GROUP_LABELS } from '../../finance/allocations';
import type { FinanceData } from '../../finance/data';
import { paycheckViews } from '../../finance/income';
import { addExpectedPaycheck } from '../../finance/paycheckActions';
import { useFinanceData } from '../../hooks/useFinanceData';
import { addDays, today as todayISO } from '../../lib/dates';
import { parseMoney } from '../../lib/money';
import { PaycheckBills } from '../bills/PaycheckBills';
import { ModulePage } from '../ModulePlaceholder';
import { accountOptions } from '../spending/spendingUi';
import { EnvelopesView } from './EnvelopesView';
import { ForecastView } from './ForecastView';
import { FundingView } from './FundingView';
import { PaychecksView, PaycheckDialog } from './PaychecksView';
import { PaydayRoutine } from './PaydayRoutine';
import { usePaycheckPrefs, useUndoToast } from './paycheckUi';
import { SimulatorView } from './SimulatorView';
import { TemplatesView } from './TemplatesView';

const TABS: Array<{ id: PaycheckTab; label: string }> = [
  { id: 'paychecks', label: 'Paychecks' }, { id: 'envelopes', label: 'Envelopes' }, { id: 'funding', label: 'Split bills' }, { id: 'forecast', label: 'Forecast' },
  { id: 'templates', label: 'Templates' }, { id: 'simulator', label: 'What if' }, { id: 'income', label: 'Income' },
];

export function PaycheckPage() {
  const data = useFinanceData();
  const [prefs, setPrefs] = usePaycheckPrefs();
  const [open, setOpen] = useState<string | null>(null);
  const [routine, setRoutine] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  // The routine starts with the paycheck that most needs attention: arrived and not finished, else the next one.
  const routineTarget = () => {
    if (!data) return null;
    const today = todayISO();
    const list = paycheckViews(data, addDays(today, -31), addDays(today, 62));
    return (list.find((p) => p.received && !p.finalized && p.expectedDate <= today) ?? list.find((p) => !p.received && p.expectedDate >= addDays(today, -3)) ?? list[0])?.key ?? null;
  };
  const actions = (
    <>
      <Button variant="primary" icon="focus" onClick={() => setRoutine(routineTarget())} disabled={!data}>Payday routine</Button>
      <Button icon="plus" onClick={() => setAdding(true)}>Add expected paycheck</Button>
    </>
  );

  return (
    <ModulePage moduleId="paycheck" actions={actions}>
      <nav className="view-tabs" aria-label="Paycheck planner views">
        {TABS.map((t) => (
          <button key={t.id} type="button" className="view-tab" aria-current={prefs.view === t.id ? 'page' : undefined} onClick={() => setPrefs({ view: t.id })}>{t.label}</button>
        ))}
      </nav>
      {!data ? <p className="muted">Loading…</p> : (
        <>
          {prefs.view === 'paychecks' && <PaychecksView data={data} onOpen={setOpen} onRoutine={setRoutine} />}
          {prefs.view === 'envelopes' && <EnvelopesView data={data} />}
          {prefs.view === 'funding' && <FundingView data={data} />}
          {prefs.view === 'forecast' && <ForecastView data={data} />}
          {prefs.view === 'templates' && <TemplatesView data={data} />}
          {prefs.view === 'simulator' && <SimulatorView data={data} />}
          {prefs.view === 'income' && <IncomeView data={data} onAdd={() => setAdding(true)} />}
          <PlannerSettings prefs={prefs} setPrefs={setPrefs} />
          <PaycheckDialog paycheckKey={open} data={data} onClose={() => setOpen(null)} onRoutine={(k) => { setOpen(null); setRoutine(k); }} />
          <PaydayRoutine paycheckKey={routine} data={data} onClose={() => setRoutine(null)} />
          <Modal open={adding} onClose={() => setAdding(false)} title="Add an expected paycheck" description="For irregular income, a bonus, or a one-off payment. It counts only once it arrives.">
            {adding && <ExpectedPaycheckForm data={data} onDone={() => setAdding(false)} />}
          </Modal>
        </>
      )}
    </ModulePage>
  );
}

function IncomeView({ data, onAdd }: { data: FinanceData; onAdd: () => void }) {
  return (
    <section className="stack" aria-labelledby="income-heading">
      <h2 id="income-heading" className="section-title">Income</h2>
      <p className="muted small">Where your money comes from and when. Irregular income has no schedule: add each payment you expect with “Add expected paycheck”.</p>
      <RecordManager table="incomeSources" emptyIcon="paycheck" emptyText="Add where your money comes from and when it arrives: a job, military pay, a side job, money from your household, reimbursements or anything else." />
      {data.incomeSources.some((s) => !s.archived && s.irregular) && <p className="small"><Button size="sm" icon="plus" onClick={onAdd}>Add expected paycheck</Button></p>}
      <CollapsibleSection title="Bills by paycheck" storageId="paycheck-bills" defaultOpen={false} headingLevel={3}>
        <PaycheckBills />
      </CollapsibleSection>
    </section>
  );
}

function ExpectedPaycheckForm({ data, onDone }: { data: FinanceData; onDone: () => void }) {
  const undoToast = useUndoToast();
  const sources = data.incomeSources.filter((s) => !s.archived);
  const [sourceId, setSourceId] = useState(sources.find((s) => s.irregular)?.id ?? '');
  const source = sources.find((s) => s.id === sourceId);
  const [name, setName] = useState('');
  const [when, setWhen] = useState(addDays(todayISO(), 7));
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState(source?.accountId ?? '');
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      const cents = amount.trim() ? parseMoney(amount) : null;
      if (amount.trim() && cents === null) throw new Error('Enter the amount, like 600.00, or leave it blank if you do not know yet.');
      if (!sourceId && !name.trim()) throw new Error('Choose the income, or give this payment a name.');
      const { undo } = await addExpectedPaycheck({ incomeSourceId: sourceId || null, name: name.trim() || undefined, expectedDate: when, expectedCents: cents, accountId: accountId || null });
      undoToast('Added. It is a plan until it arrives.', undo);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  };
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="form-grid">
        <Select label="Income" value={sourceId} onChange={(v) => { setSourceId(v); setAccountId(sources.find((s) => s.id === v)?.accountId ?? accountId); }} options={sources.map((s) => ({ value: s.id, label: s.name }))} placeholder="Something else" />
        {!sourceId && <TextInput label="Name" required value={name} onChange={setName} placeholder="e.g. Tax refund" />}
        <DateInput label="Expected on" required value={when} onChange={setWhen} />
        <MoneyInput label="Expected amount" value={amount} onChange={setAmount} help={source ? 'Leave blank to use the usual amount.' : 'Leave blank if you do not know yet.'} />
        <Select label="Deposited to" value={accountId} onChange={setAccountId} options={accountOptions(data.accounts, accountId)} placeholder="Not set" />
      </div>
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions"><Button type="submit" variant="primary" icon="plus">Add</Button></div>
    </form>
  );
}

function PlannerSettings({ prefs, setPrefs }: { prefs: PaycheckPrefs; setPrefs: (c: Partial<PaycheckPrefs>) => void }) {
  const order = prefs.priorityOrder;
  const move = (i: number, by: number) => {
    const next = [...order];
    const [g] = next.splice(i, 1);
    next.splice(i + by, 0, g);
    setPrefs({ priorityOrder: next });
  };
  return (
    <CollapsibleSection title="Planner settings" storageId="paycheck-settings" defaultOpen={false} optional>
      <Card>
        <div className="stack">
          <div>
            <h3 className="section-subtitle">Order money is suggested in</h3>
            <p className="muted small">Bills, debt payments and essentials that are due are always suggested in full, whatever the order.</p>
            <ol className="priority-list">
              {order.map((g, i) => (
                <li key={g}>
                  <span>{i + 1}. {GROUP_LABELS[g]}</span>
                  <span className="row-inline">
                    <Button size="sm" variant="ghost" icon="chevronUp" label={`Move ${GROUP_LABELS[g]} up`} disabled={i === 0} onClick={() => move(i, -1)} />
                    <Button size="sm" variant="ghost" icon="chevronDown" label={`Move ${GROUP_LABELS[g]} down`} disabled={i === order.length - 1} onClick={() => move(i, 1)} />
                  </span>
                </li>
              ))}
            </ol>
          </div>
          <Select label="Look ahead for bills to split" value={String(prefs.splitLookaheadDays)} onChange={(v) => setPrefs({ splitLookaheadDays: Number(v) })}
            options={[30, 45, 60, 90].map((d) => ({ value: String(d), label: `${d} days` }))} />
          <Toggle label="Payday reminder on the dashboard" checked={prefs.remindPayday} onChange={(v) => setPrefs({ remindPayday: v })} help="A quiet note on payday, and when a paycheck has arrived but has no plan yet." />
          <Toggle label="Payday routine one step at a time" checked={prefs.focusMode} onChange={(v) => setPrefs({ focusMode: v })} />
        </div>
      </Card>
    </CollapsibleSection>
  );
}
