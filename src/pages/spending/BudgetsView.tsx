import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, EmptyState, Notice, ProgressBar, StatusBadge } from '../../components/display';
import { DateInput, MoneyInput, Select, TextInput } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { RecordFormModal } from '../../components/RecordForm';
import { ENTITIES } from '../../db/entities';
import type { Category } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { budgetMessage, budgetStatuses, categoryTree, hasBudget, PERIOD_LABELS, type BudgetStatus } from '../../finance/spending';
import { moveBudget } from '../../finance/spendingActions';
import { formatBps, parseMoney } from '../../lib/money';
import { today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { CategoryDot, categoryName, useSpendingPrefs } from './spendingUi';
import { useUndoToast } from './TransactionDialogs';

const LEVEL: Record<BudgetStatus['level'], { tone: 'success' | 'warning' | 'info' | 'neutral'; label: string; icon: 'check' | 'alert' | 'info' }> = {
  ok: { tone: 'success', label: 'On track', icon: 'check' },
  warn: { tone: 'warning', label: 'Getting close', icon: 'info' },
  over: { tone: 'info', label: 'More than planned', icon: 'alert' },
  none: { tone: 'neutral', label: 'No budget', icon: 'info' },
};

export function BudgetsView({ data, onlyAttention = false }: { data: FinanceData; onlyAttention?: boolean }) {
  const { settings, date, money } = useSettings();
  const [prefs, setPrefs] = useSpendingPrefs();
  const [edit, setEdit] = useState<Category | null>(null);
  const [move, setMove] = useState<{ from?: string; to?: string } | null>(null);
  const today = todayISO();
  const opts = { today, weekStartsOn: settings.weekStartsOn, warnAtBps: prefs.warnAtBps };
  const statuses = budgetStatuses(data, opts);
  const shown = onlyAttention ? statuses.filter((s) => s.level === 'warn' || s.level === 'over') : statuses;
  const without = categoryTree(data.categories).map((n) => n.category).filter((c) => !hasBudget(c));

  if (onlyAttention) {
    if (!shown.length) return <p className="muted small">No budgets need attention right now.</p>;
    return <ul className="budget-list">{shown.map((s) => <BudgetRow key={s.category.id} status={s} onEdit={setEdit} onMove={(id) => setMove({ to: id })} compact />)}</ul>;
  }

  return (
    <section className="stack" aria-labelledby="budgets-heading">
      <div className="section-head">
        <h2 id="budgets-heading" className="section-title">Category budgets</h2>
        {statuses.length > 1 && <Button icon="transfer" onClick={() => setMove({})}>Move budget</Button>}
      </div>
      <p className="muted small">Each budget follows its own period: weekly, each paycheck, monthly or custom. Pending entries are counted, and shown apart. Projections are estimates at your current pace.</p>
      {statuses.length === 0 ? (
        <Card>
          <EmptyState icon="list" title="No budgets yet">
            Budgets are optional. Choose a category below and set an amount for a week, a paycheck or a month.
          </EmptyState>
        </Card>
      ) : (
        <ul className="budget-list">{statuses.map((s) => <BudgetRow key={s.category.id} status={s} onEdit={setEdit} onMove={(id) => setMove({ from: id })} />)}</ul>
      )}
      {without.length > 0 && (
        <CollapsibleSection title="Categories without a budget" storageId="spending-unbudgeted" defaultOpen={statuses.length === 0} headingLevel={3} meta={String(without.length)}>
          <ul className="occ-payments">
            {without.map((c) => (
              <li key={c.id}><span className="row-inline"><CategoryDot category={c} />{c.name}</span><Button size="sm" variant="ghost" onClick={() => setEdit(c)} aria-label={`Set a budget for ${c.name}`}>Set a budget</Button></li>
            ))}
          </ul>
        </CollapsibleSection>
      )}
      <BudgetHistory data={data} />
      <Card title="Budget settings" headingLevel={3} className="budget-settings">
        <Select label="Let me know when a budget reaches" value={String(prefs.warnAtBps)} onChange={(v) => setPrefs({ warnAtBps: Number(v) })}
          options={[5000, 7500, 8000, 9000, 10000].map((b) => ({ value: String(b), label: formatBps(b) }))} help="Each category can use its own level instead. Shown on this page; a notification only if you turn it on in reminders." />
      </Card>
      <RecordFormModal entity={ENTITIES.categories} record={edit ?? undefined} open={edit !== null} onClose={() => setEdit(null)} title={edit ? `Budget for ${edit.name}` : ''} />
      <MoveBudgetDialog state={move} data={data} statuses={statuses} onClose={() => setMove(null)} money={money} date={date} />
    </section>
  );
}

function BudgetRow({ status: s, onEdit, onMove, compact }: { status: BudgetStatus; onEdit: (c: Category) => void; onMove: (id: string) => void; compact?: boolean }) {
  const { date, money } = useSettings();
  const level = LEVEL[s.level];
  const period = s.category.budgetPeriod ?? 'monthly';
  const used = s.actualCents + s.pendingCents;
  return (
    <li className={`card budget-row budget-${s.level}`}>
      <div className="budget-head">
        <h3 className="budget-name"><CategoryDot category={s.category} />{s.category.name}</h3>
        <StatusBadge tone={level.tone} icon={level.icon}>{level.label}</StatusBadge>
      </div>
      <ProgressBar value={Math.min(1, s.usedFraction)} label={`${s.category.name}: ${Math.round(s.usedFraction * 100)}% of budget used`} tone={s.level === 'over' || s.level === 'warn' ? 'blush' : 'sage'} />
      <p className="budget-summary">
        <strong>{budgetMessage(s, money)}</strong>
        <span className="muted small"> · {Math.round(s.usedFraction * 100)}% used · this {PERIOD_LABELS[period]} ({date(s.period.start)} – {date(s.period.end)}){s.daysLeft > 0 ? `, ${s.daysLeft} ${s.daysLeft === 1 ? 'day' : 'days'} left` : ''}</span>
      </p>
      {!compact && (
        <dl className="budget-facts">
          <div><dt>Budgeted</dt><dd><Amount cents={s.budgetedCents} /></dd></div>
          <div><dt>Spent (cleared)</dt><dd><Amount cents={s.actualCents} /></dd></div>
          <div><dt>Pending</dt><dd><Amount cents={s.pendingCents} /></dd></div>
          <div><dt>Left</dt><dd><Amount cents={s.remainingCents} /></dd></div>
          <div><dt>{s.projectedIsEstimate ? 'Projected (estimate)' : 'Total'}</dt><dd><Amount cents={s.projectedIsEstimate ? s.projectedCents : used} /></dd></div>
          {s.rolloverCents > 0 && <div><dt>Carried over</dt><dd><Amount cents={s.rolloverCents} /></dd></div>}
          {s.adjustmentsCents !== 0 && <div><dt>Moved {s.adjustmentsCents > 0 ? 'in' : 'out'}</dt><dd><Amount cents={Math.abs(s.adjustmentsCents)} /></dd></div>}
        </dl>
      )}
      <div className="row">
        <Button size="sm" variant="ghost" icon="edit" onClick={() => onEdit(s.category)} aria-label={`Change budget for ${s.category.name}`}>Change budget</Button>
        <Button size="sm" variant="ghost" icon="transfer" onClick={() => onMove(s.category.id)} aria-label={`Move budget for ${s.category.name}`}>Move budget</Button>
      </div>
    </li>
  );
}

function MoveBudgetDialog({ state, data, statuses, onClose, money }: { state: { from?: string; to?: string } | null; data: FinanceData; statuses: BudgetStatus[]; onClose: () => void; money: (c: number) => string; date: (d: string) => string }) {
  return (
    <Modal open={state !== null} onClose={onClose} title="Move budget between categories" description="Only this period changes. Every move is kept in the history." size="sm">
      {state && <MoveForm key={`${state.from}-${state.to}`} initial={state} data={data} statuses={statuses} onDone={onClose} money={money} />}
    </Modal>
  );
}

function MoveForm({ initial, data, statuses, onDone, money }: { initial: { from?: string; to?: string }; data: FinanceData; statuses: BudgetStatus[]; onDone: () => void; money: (c: number) => string }) {
  const { settings } = useSettings();
  const undoToast = useUndoToast();
  const [from, setFrom] = useState(initial.from ?? '');
  const [to, setTo] = useState(initial.to ?? '');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [when, setWhen] = useState(todayISO());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const options = statuses.map((s) => ({ value: s.category.id, label: `${s.category.name} (${money(Math.max(0, s.remainingCents))} left)` }));
  const save = async () => {
    setSaving(true);
    try {
      const undo = await moveBudget({ fromCategoryId: from || null, toCategoryId: to || null, amountCents: parseMoney(amount) ?? 0, reason, date: when, weekStartsOn: settings.weekStartsOn });
      undoToast(`Moved ${money(parseMoney(amount) ?? 0)}${from ? ` from ${categoryName(from, data.categories)}` : ''}${to ? ` to ${categoryName(to, data.categories)}` : ''}.`, undo);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Select label="From" value={from} onChange={(v) => { setFrom(v); setError(null); }} options={options} placeholder="Extra money (no category)" />
      <Select label="To" value={to} onChange={(v) => { setTo(v); setError(null); }} options={options} placeholder="Not to a category (lower the budget)" />
      <MoneyInput label="Amount" required value={amount} onChange={(raw) => { setAmount(raw); setError(null); }} />
      <DateInput label="For the period that includes" value={when} onChange={setWhen} />
      <TextInput label="Reason" value={reason} onChange={setReason} placeholder="e.g. Birthday dinner" />
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        <Button variant="primary" type="submit" busy={saving}>Move budget</Button>
      </div>
    </form>
  );
}

function BudgetHistory({ data }: { data: FinanceData }) {
  const { date } = useSettings();
  const moves = data.budgetAdjustments.filter((a) => !a.archived).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (!moves.length) return null;
  return (
    <CollapsibleSection title="Budget changes" storageId="spending-budget-history" defaultOpen={false} headingLevel={3} meta={String(moves.length)}>
      <table className="report-table">
        <thead><tr><th scope="col">Date</th><th scope="col">From</th><th scope="col">To</th><th scope="col">Amount</th><th scope="col">Reason</th></tr></thead>
        <tbody>
          {moves.map((m) => (
            <tr key={m.id}>
              <td>{date(m.date)}</td>
              <td>{m.fromCategoryId ? categoryName(m.fromCategoryId, data.categories) : 'Extra'}</td>
              <td>{m.toCategoryId ? categoryName(m.toCategoryId, data.categories) : 'Lowered'}</td>
              <td><Amount cents={m.amountCents} /></td>
              <td>{m.reason || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </CollapsibleSection>
  );
}
