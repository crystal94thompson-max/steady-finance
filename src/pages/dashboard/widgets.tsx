import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '../../components/Button';
import { Checklist } from '../../components/Checklist';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, DueBadge, EmptyState, Notice, ProgressBar, StatCard, StatusBadge } from '../../components/display';
import { SegmentedControl } from '../../components/fields';
import { Icon } from '../../components/Icon';
import { ACCOUNT_TYPE_OPTIONS } from '../../db/entities';
import { completeReminder, undoAction } from '../../finance/actions';
import type { FinanceData } from '../../finance/data';
import { GROUP_LABELS, type Obligation, type ObligationGroup } from '../../finance/obligations';
import type { MonthlyOverview } from '../../finance/overview';
import { MAX_PRIORITIES, type ActionRequest, type PriorityTask } from '../../finance/priorities';
import { ROUTINE_LABELS, routineState, toggleRoutineItem, type RoutineKind } from '../../finance/routines';
import type { SafeToSpendResult } from '../../finance/safeToSpend';
import { relativeDays, today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { QUICK_ACTIONS, useDashboardActions } from './QuickActions';

const ACCOUNT_TYPE_LABEL: Record<string, string> = Object.fromEntries(ACCOUNT_TYPE_OPTIONS.map((o) => [o.value, o.label]));

// ---------------------------------------------------------------- getting started

export function GettingStarted({ data }: { data: FinanceData }) {
  const { settings, update } = useSettings();
  const steps = [
    { id: 'display', label: 'Choose how the app looks (text size, light or dark)', done: settings.theme !== 'system' || settings.textSize !== 'standard', to: '/settings', required: false },
    { id: 'account', label: 'Add your main account with its current balance', done: data.accounts.length > 0, to: '/accounts', required: true },
    { id: 'income', label: 'Add your paycheck or other income', done: data.incomeSources.length > 0, to: '/paycheck', required: true },
    { id: 'bills', label: 'Add the bills you pay regularly', done: data.bills.length > 0, to: '/bills', required: true },
    { id: 'backup', label: 'Save your first backup file', done: Boolean(settings.backup.lastExportAt), to: '/settings', required: true },
    { id: 'lock', label: 'Turn on the app lock (if others use this device)', done: settings.lock.enabled, to: '/settings', required: false },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  return (
    <div className="stack-sm">
      <div className="row-between">
        <p className="muted small">{doneCount} of {steps.length} steps done. Take them in any order, at your own pace.</p>
        <Button size="sm" variant="ghost" onClick={() => update({ onboardingDismissed: true })}>Hide this</Button>
      </div>
      <ProgressBar value={doneCount / steps.length} label="Getting started progress" tone="blush" />
      <ol className="steps">
        {steps.map((step) => (
          <li key={step.id} className={step.done ? 'is-done' : ''}>
            <span className="step-mark" aria-hidden="true">{step.done ? '✓' : ''}</span>
            <span className="step-text">
              {step.done ? <span>{step.label}</span> : <Link to={step.to}>{step.label}</Link>}
              {!step.required && <span className="tag tag-optional">Optional</span>}
              <span className="visually-hidden">{step.done ? ' (done)' : ' (not done yet)'}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ---------------------------------------------------------------- priorities

const ACTION_LABEL: Record<ActionRequest['type'], string> = {
  billPayment: 'Mark paid', debtPayment: 'Record payment', paycheck: 'Log paycheck', balance: 'Update balance',
  transaction: 'Add transaction', savings: 'Add to savings', subscriptionCharge: 'Record charge',
};

export function usePriorityHandlers() {
  const { settings, update } = useSettings();
  const { notify } = useToast();
  const { run } = useDashboardActions();
  const navigate = useNavigate();
  const today = todayISO();
  const skip = (task: PriorityTask) => {
    const ids = settings.dashboard.skipped.date === today ? settings.dashboard.skipped.ids : [];
    update({ dashboard: { skipped: { date: today, ids: [...ids, task.id] } } });
    notify('Set aside until tomorrow.', { tone: 'info', action: { label: 'Undo', onClick: () => void update({ dashboard: { skipped: { date: today, ids } } }) } });
  };
  const complete = async (task: PriorityTask) => {
    if (task.action) return run(task.action);
    if (task.href) return navigate(task.href);
    if (task.reminderId) {
      const undo = await completeReminder(task.reminderId);
      notify('Marked as done.', { action: { label: 'Undo', onClick: () => void undoAction(undo) } });
    } else if (task.routineItemId) {
      void update(toggleRoutineItem(settings, 'daily', today, task.routineItemId, true));
      notify('Checked off.', { action: { label: 'Undo', onClick: () => void update(toggleRoutineItem(settings, 'daily', today, task.routineItemId!, false)) } });
    }
  };
  return { skip, complete, label: (task: PriorityTask) => (task.action ? ACTION_LABEL[task.action.type] : task.href ? 'Open spending' : 'Mark done') };
}

export function Priorities({ tasks }: { tasks: PriorityTask[] }) {
  const { skip, complete, label } = usePriorityHandlers();
  const shown = tasks.slice(0, MAX_PRIORITIES);
  const more = tasks.length - shown.length;
  if (tasks.length === 0) {
    return <EmptyState icon="check" title="Nothing urgent today">Bills, paydays and reminders that need you will show up here, three at a time.</EmptyState>;
  }
  return (
    <div className="stack-sm">
      <ol className="priority-list">
        {shown.map((task, index) => (
          <li key={task.id} className="priority">
            <span className="priority-number" aria-hidden="true">{index + 1}</span>
            <div className="priority-body">
              <p className="priority-title">{task.title}</p>
              <p className="muted small">{task.detail}</p>
              <div className="row">
                <Button size="sm" variant={index === 0 ? 'primary' : 'secondary'} onClick={() => void complete(task)}>{label(task)}</Button>
                <Button size="sm" variant="ghost" onClick={() => skip(task)} aria-label={`Not now: ${task.title}`}>Not now</Button>
              </div>
            </div>
          </li>
        ))}
      </ol>
      {more > 0 && <p className="muted small">{more} more after these. They will appear as you finish these.</p>}
    </div>
  );
}

/** Focus mode: only the single next step. */
export function FocusView({ tasks, onExit }: { tasks: PriorityTask[]; onExit: () => void }) {
  const { skip, complete, label } = usePriorityHandlers();
  const task = tasks[0];
  return (
    <section className="focus-card card" aria-labelledby="focus-heading">
      <p className="eyebrow">Focus mode</p>
      {task ? (
        <>
          <h2 id="focus-heading" className="focus-title">Your next step: {task.title}</h2>
          <p className="muted">{task.detail}</p>
          <div className="row">
            <Button variant="primary" onClick={() => void complete(task)}>{label(task)}</Button>
            <Button variant="ghost" onClick={() => skip(task)}>Not now</Button>
          </div>
          <p className="muted small">When this is done, the next step appears here. {tasks.length > 1 ? `${tasks.length - 1} more today.` : 'This is the last one for today.'}</p>
        </>
      ) : (
        <>
          <h2 id="focus-heading" className="focus-title">You are all caught up</h2>
          <p className="muted">There is nothing that needs doing right now. That is a good place to be.</p>
        </>
      )}
      <div><Button variant="secondary" icon="eye" onClick={onExit}>Show the full dashboard</Button></div>
    </section>
  );
}

// ---------------------------------------------------------------- quick actions

export function QuickActionsBar() {
  const { run } = useDashboardActions();
  return (
    <div className="quick-actions">
      {QUICK_ACTIONS.map((action) => (
        <button key={action.type} type="button" className="quick-action" onClick={() => run({ type: action.type })}>
          <Icon name={action.icon} />
          <span>{action.label}</span>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- safe to spend

export function SafeToSpend({ result }: { result: SafeToSpendResult }) {
  const { date, money } = useSettings();
  const breakdown = (
    <CollapsibleSection title="How this is worked out" storageId="dashboard-safe-breakdown" defaultOpen={false} headingLevel={3}>
      <dl className="breakdown">
        {result.lines.map((line) => (
          <div key={line.key} className={line.items.length === 0 ? 'is-empty' : ''}>
            <dt>
              {line.label}
              {line.items.length > 0 && (
                <ul className="muted small">
                  {line.items.map((item, i) => <li key={i}>{item.label}{item.date ? ` · ${date(item.date, 'short')}` : ''}: <Amount cents={Math.abs(item.amount)} /></li>)}
                </ul>
              )}
            </dt>
            <dd className="num">{line.key === 'cash' ? '' : line.amount < 0 ? '− ' : ''}<Amount cents={Math.abs(line.amount)} /></dd>
          </div>
        ))}
        <div className="breakdown-total"><dt>Safe to spend</dt><dd className="num"><Amount cents={result.amount} /></dd></div>
      </dl>
    </CollapsibleSection>
  );

  if (result.status === 'empty') {
    return (
      <EmptyState icon="wallet" title="Not enough information yet" action={<Link className="btn btn-primary btn-md" to="/accounts">Add an account</Link>}>
        Add your checking account balance, your bills and your paycheck. Then this shows how much you can spend without touching money that is already spoken for.
      </EmptyState>
    );
  }
  const until = `${date(result.until)}${result.untilReason === 'payday' ? ' (the day before payday)' : ' (end of the month)'}`;
  return (
    <div className="stack">
      {result.status === 'incomplete' ? (
        <div className="stack-sm">
          <StatusBadge tone="warning" icon="info">Incomplete calculation</StatusBadge>
          <p>A safe-to-spend amount is not shown yet, because a number based on missing information could be misleading. Add these first:</p>
          <ul className="missing-list">
            {result.missing.map((m) => <li key={m.key}><Link to={m.to}>{m.message}</Link></li>)}
          </ul>
        </div>
      ) : (
        <div className="safe-hero">
          <p className="safe-label">{result.amount >= 0 ? `You can spend until ${until}` : `Money needed until ${until}`}</p>
          <p className={`hero-figure ${result.amount < 0 ? 'is-short' : ''}`}>
            {result.amount < 0 ? <>Short by <Amount cents={-result.amount} /></> : <Amount cents={result.amount} />}
          </p>
          <p className="muted small">
            {result.amount > 0 ? <>About <Amount cents={result.perDay} /> a day for {result.days} {result.days === 1 ? 'day' : 'days'}. </> : null}
            Based only on money you already have.
          </p>
          {result.amount < 0 && <Notice tone="warning" title="Upcoming costs are more than the money available right now.">Look at the breakdown below to see what is set aside. Moving a payment date or using savings could help. You do not have to solve it all today.</Notice>}
          {result.status === 'estimate' && (
            <div className="stack-xs">
              <StatusBadge tone="info" icon="info">Estimate</StatusBadge>
              <ul className="muted small warning-list">{result.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
            </div>
          )}
        </div>
      )}
      {result.projected && (
        <div className="projected">
          <Icon name="paycheck" />
          <p className="small">
            <strong>Expected, not counted yet:</strong> {result.projected.name} paycheck of <Amount cents={result.projected.amount} /> on {date(result.projected.date)}. It is added once you log it.
          </p>
        </div>
      )}
      {result.status === 'incomplete' ? <details className="partial"><summary>See what is counted so far</summary><p className="muted small">This is not a spending amount. Total so far: {money(result.amount)}</p>{breakdown}</details> : breakdown}
    </div>
  );
}

// ---------------------------------------------------------------- obligations

const GROUP_ORDER: ObligationGroup[] = ['overdue', 'today', 'week', 'subscriptions', 'paydays'];
const PER_GROUP = 5;

export function Obligations({ items }: { items: Obligation[] }) {
  const { date } = useSettings();
  const { run, showDetails } = useDashboardActions();
  const { notify } = useToast();
  const [expanded, setExpanded] = useState<string[]>([]);
  const today = todayISO();

  if (items.length === 0) {
    return <EmptyState icon="calendar" title="Nothing coming up">No bills, payments, subscriptions or paydays in the next two weeks. Add them on their pages and they appear here.</EmptyState>;
  }

  const actionFor = (item: Obligation): { label: string; onClick: () => void } | null => {
    switch (item.kind) {
      case 'bill': return { label: 'Mark paid', onClick: () => run({ type: 'billPayment', prefill: { billId: item.sourceId, dueDate: item.date } }) };
      case 'debt': return { label: 'Record payment', onClick: () => run({ type: 'debtPayment', prefill: { debtId: item.sourceId } }) };
      case 'subscription': return item.amountCents == null ? null : { label: 'Record charge', onClick: () => run({ type: 'subscriptionCharge', prefill: { subscriptionId: item.sourceId, renewalDate: item.date } }) };
      case 'payday': return item.date <= today ? { label: 'Log paycheck', onClick: () => run({ type: 'paycheck', prefill: { incomeSourceId: item.sourceId, scheduledDate: item.date } }) } : null;
      case 'reminder': return { label: 'Mark done', onClick: async () => { const undo = await completeReminder(item.sourceId); notify('Marked as done.', { action: { label: 'Undo', onClick: () => void undoAction(undo) } }); } };
    }
  };

  return (
    <div className="obligations">
      {GROUP_ORDER.map((group) => {
        const rows = items.filter((i) => i.group === group);
        if (rows.length === 0) return null;
        const open = expanded.includes(group);
        const shown = open ? rows : rows.slice(0, PER_GROUP);
        return (
          <section key={group} className={`obligation-group group-${group}`} aria-label={GROUP_LABELS[group]}>
            <h3 className="obligation-heading">{GROUP_LABELS[group]} <span className="collapsible-meta">{rows.length}</span></h3>
            <ul className="obligation-list">
              {shown.map((item) => {
                const action = actionFor(item);
                return (
                  <li key={item.key} className="obligation">
                    <div className="obligation-main">
                      <span className="obligation-title">{item.title}</span>
                      <span className="muted small">
                        {date(item.date)} · {relativeDays(item.date, today)}
                        {item.autopay && item.kind === 'bill' ? ' · autopay' : ''}
                      </span>
                    </div>
                    <div className="obligation-side">
                      {item.amountCents !== null && <Amount cents={item.amountCents} />}
                      {item.kind !== 'payday' && item.kind !== 'subscription' && <DueBadge status={item.status} />}
                    </div>
                    <div className="obligation-actions row">
                      {action && <Button size="sm" variant={item.required ? 'secondary' : 'ghost'} onClick={action.onClick} aria-label={`${action.label}: ${item.title}`}>{action.label}</Button>}
                      <Button size="sm" variant="ghost" onClick={() => showDetails({ table: item.sourceTable, id: item.sourceId })} aria-label={`Details: ${item.title}`}>Details</Button>
                    </div>
                  </li>
                );
              })}
            </ul>
            {rows.length > PER_GROUP && (
              <Button size="sm" variant="ghost" onClick={() => setExpanded((e) => (open ? e.filter((g) => g !== group) : [...e, group]))}>
                {open ? 'Show fewer' : `Show ${rows.length - PER_GROUP} more`}
              </Button>
            )}
          </section>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- monthly overview

export function Overview({ overview, isCurrentMonth }: { overview: MonthlyOverview; isCurrentMonth: boolean }) {
  const { showDetails } = useDashboardActions();
  const o = overview;
  const add = (to: string, text: string) => <Link to={to}>{text}</Link>;
  const savingsTotal = o.savings.hasSavingsAccounts ? o.savings.accountsTotal : o.savings.goalsSaved;
  return (
    <div className="stack">
      <div className="grid grid-stats">
        <StatCard icon="wallet" label="Available in your accounts" value={o.hasSpendableAccounts ? <Amount cents={o.availableCash} /> : '—'} hint={o.hasSpendableAccounts ? <>{isCurrentMonth ? 'Checking and cash, right now' : 'Checking and cash, right now (not by month)'}{o.creditAvailable !== null && <> · <Amount cents={o.creditAvailable} /> credit available, not included</>}</> : add('/accounts', 'Add a checking or cash account')} />
        <StatCard icon="paycheck" label="Expected income" value={o.income.hasSources || o.income.received > 0 ? <Amount cents={o.income.expected} /> : '—'} hint={o.income.hasSources ? <><Amount cents={o.income.stillExpected} /> still to come</> : add('/paycheck', 'Add your income')} />
        <StatCard icon="check" label="Income received" value={<Amount cents={o.income.received} />} hint="Paychecks and other money in, logged this month" />
        <StatCard icon="receipt" label="Bills" value={o.bills.count > 0 ? <Amount cents={o.bills.total} /> : '—'} hint={o.bills.count > 0 ? <><Amount cents={o.bills.paid} /> paid · <Amount cents={o.bills.remaining} /> to go</> : add('/bills', 'Add your bills')} />
        <StatCard icon="scale" label="Debt payments" value={o.debts.total > 0 ? <Amount cents={o.debts.total} /> : '—'} hint={o.debts.total > 0 ? <><Amount cents={o.debts.paid} /> paid · <Amount cents={o.debts.remaining} /> to go</> : 'No debt payments this month'} />
        <StatCard icon="cart" label="Everyday spending" value={<Amount cents={o.spending} />} hint="Not counting bills, debt payments or transfers" />
        <StatCard icon="sprout" label="Total savings" value={o.savings.hasSavingsAccounts || o.savings.goalsSaved > 0 ? <Amount cents={savingsTotal} /> : '—'} hint={o.savings.hasSavingsAccounts ? <>In savings accounts · <Amount cents={o.savings.contributedThisMonth} /> added this month</> : o.savings.goalsSaved > 0 ? 'Saved toward goals' : add('/savings', 'Add a savings goal')} />
        <StatCard
          icon="sparkle"
          label={o.unallocated >= 0 ? 'Not yet assigned' : 'Over-assigned'}
          value={o.totalIncome > 0 ? <Amount cents={Math.abs(o.unallocated)} /> : '—'}
          hint={o.totalIncome > 0 ? (o.unallocated >= 0 ? 'Income not yet given a job this month' : 'Planned and spent is more than income') : 'Shows once income is added'}
        />
      </div>
      {o.accounts.length > 0 && (
        <CollapsibleSection title="Account balances" storageId="dashboard-account-balances" defaultOpen={false} headingLevel={3} meta={`${o.accounts.length}`}>
          <ul className="account-list">
            {o.accounts.map((a) => (
              <li key={a.id}>
                <button type="button" className="link-button" onClick={() => showDetails({ table: 'accounts', id: a.id })}>{a.name}</button>
                <span className="muted small">{ACCOUNT_TYPE_LABEL[a.type] ?? a.type}{a.balanceKnown && a.balanceAsOf ? ` · checked ${relativeDays(a.balanceAsOf)}` : ''}{a.spendable ? '' : a.type === 'checking' || a.type === 'cash' ? ' · not in available' : ''}</span>
                <span className="account-balance">
                  {!a.balanceKnown ? <span className="muted small">Not added yet</span> : a.hideBalance ? <span className="muted small">Hidden</span> : <><Amount cents={a.balanceCents} />{a.liability && <span className="muted small"> owed</span>}</>}
                </span>
              </li>
            ))}
          </ul>
        </CollapsibleSection>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- routines

export function Routines() {
  const { settings, update } = useSettings();
  const [kind, setKind] = useState<RoutineKind>('daily');
  const today = todayISO();
  const state = routineState(settings, kind, today);
  const counts = (['daily', 'weekly', 'monthly'] as RoutineKind[]).map((k) => {
    const s = routineState(settings, k, today);
    return { k, done: s.items.filter((i) => s.done.includes(i.id)).length, total: s.items.length };
  });
  return (
    <div className="stack">
      <SegmentedControl
        label="Routine"
        value={kind}
        onChange={setKind}
        options={counts.map((c) => ({ value: c.k, label: `${ROUTINE_LABELS[c.k].title.replace(' reset', '')} ${c.done}/${c.total}` }))}
      />
      <p className="muted small">{ROUTINE_LABELS[kind].when}. It resets on its own{kind === 'weekly' ? ' at the start of each week' : kind === 'monthly' ? ' at the start of each month' : ' each day'}. <Link to="/settings">Change the steps</Link></p>
      {kind === 'daily' && !settings.checkin.enabled ? (
        <Notice tone="info" title="The daily check-in is turned off." actions={<Button size="sm" onClick={() => void update({ checkin: { enabled: true } })}>Turn it on</Button>}>It is optional. You can also change it in Settings, under Reminders.</Notice>
      ) : state.items.length === 0 ? (
        <EmptyState icon="list" title="No steps yet">Add steps for this routine in Settings.</EmptyState>
      ) : (
        <Checklist
          title={ROUTINE_LABELS[kind].title}
          items={state.items.map((i) => ({ ...i, done: state.done.includes(i.id) }))}
          onToggle={(id, checked) => void update(toggleRoutineItem(settings, kind, today, id, checked))}
        />
      )}
    </div>
  );
}
