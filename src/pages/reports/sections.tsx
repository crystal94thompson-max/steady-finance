import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Amount, Notice, ProgressBar, StatusBadge } from '../../components/display';
import { GROUP_LABELS } from '../../finance/allocations';
import { billReports } from '../../finance/billReports';
import type { FinanceData } from '../../finance/data';
import { monthLabel } from '../../finance/period';
import type { Bucket, BudgetLine } from '../../finance/reports/areas';
import type { ReportBundle } from '../../finance/reports/bundle';
import { INSIGHT_KIND_LABELS, withStates, type Insight } from '../../finance/reports/insights';
import { applyBudgetSuggestion, setInsightStatus } from '../../finance/reports/reportActions';
import { formatBps, type Cents } from '../../lib/money';
import { today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useUndoToast } from '../calendar/EventDetails';
import { BarList, Figure, MonthColumns, type DrillRequest } from './reportUi';

export interface SectionProps {
  data: FinanceData;
  b: ReportBundle;
  /** Charts are shown (otherwise tables only). */
  chart: boolean;
  /** Figures to leave out ("section.metric"). */
  hidden: Set<string>;
  onDrill: (r: DrillRequest) => void;
  /** The other period's figures are shown next to these. */
  comparing: boolean;
}

const monthName = (m: string | null, locale?: string) => (m ? monthLabel(m, locale) : 'No estimate');

function Figures({ children }: { children: ReactNode }) {
  return <dl className="rp-figures">{children}</dl>;
}

function SubHeading({ children }: { children: ReactNode }) {
  return <h3 className="rp-subheading">{children}</h3>;
}

// ================================================================ overview (money flows)

export function OverviewSection({ b, hidden, onDrill, comparing }: SectionProps) {
  const f = b.current.flows;
  const o = comparing ? b.compare?.flows : null;
  const show = (k: string) => !hidden.has(`overview.${k}`);
  return (
    <div className="stack">
      <Figures>
        {show('income') && <Figure label="Income received" cents={b.income.receivedCents} before={comparing ? b.compare?.incomeCents : null} onOpen={() => onDrill({ title: 'Income received', ids: b.income.receivedIds })} />}
        {show('spending') && <Figure label="Spending" cents={f.spendingCents} before={o?.spendingCents} hint={f.refundsCents ? <>after <Amount cents={f.refundsCents} /> in refunds</> : undefined} onOpen={() => onDrill({ title: 'Spending', ids: f.ids.spending, spending: true })} />}
        {show('cashOut') && <Figure label="Money out of cash accounts" cents={f.cashOutflowsCents} before={o?.cashOutflowsCents} onOpen={() => onDrill({ title: 'Money out of cash accounts', ids: f.ids.cashOut })} />}
        {show('transfers') && <Figure label="Transfers between your accounts" cents={f.internalTransfersCents} before={o?.internalTransfersCents} onOpen={() => onDrill({ title: 'Transfers between your accounts', ids: f.ids.transfers })} />}
        {show('debtPrincipal') && <Figure label="Debt principal repaid" cents={f.debtPrincipalCents} before={o?.debtPrincipalCents} />}
        {show('savings') && <Figure label="Added to savings goals" cents={f.savingsContributionsCents} before={o?.savingsContributionsCents} onOpen={() => onDrill({ title: 'Added to savings goals', ids: f.ids.savings })} />}
      </Figures>
      <p className="muted small">Each figure is counted once. Spending is purchases less refunds. Money out of cash accounts also includes card and loan payments. Transfers between your own accounts are not spending or saving. Debt principal is the part of payments that lowered what you owe.</p>
    </div>
  );
}

// ================================================================ insights

export function InsightsSection({ data, b }: SectionProps) {
  const withUndo = useUndoToast();
  const [showHidden, setShowHidden] = useState(false);
  const today = todayISO();
  const list = withStates(b.insights, data.insightStates, showHidden);
  const hiddenCount = withStates(b.insights, data.insightStates, true).filter((i) => i.status === 'dismissed').length;
  const act = (i: Insight, status: 'seen' | 'dismissed' | 'confirmed' | 'new') => void withUndo(() => setInsightStatus(i, status, today));
  if (!b.insights.length) return <p className="muted small">No insights right now. They appear when your records show a pattern worth a look, such as a price change or a possible duplicate charge.</p>;
  return (
    <div className="stack">
      <ul className="rp-insights">
        {list.map((i) => (
          <li key={i.key} className={`rp-insight ${i.status === 'dismissed' ? 'is-hidden' : ''}`}>
            <div className="row-between">
              <span className="small muted">{INSIGHT_KIND_LABELS[i.kind]}</span>
              {i.confidence === 'verified'
                ? <StatusBadge tone="info" icon="check">Verified from your records</StatusBadge>
                : <StatusBadge tone="neutral" icon="info">Possible pattern: please review</StatusBadge>}
            </div>
            <h3 className="rp-insight-title">{i.title}</h3>
            <p className="small">{i.detail}</p>
            <details className="rp-evidence">
              <summary>Records behind this ({i.evidence.length})</summary>
              <p className="muted small">{i.basis}</p>
              <ul className="small">
                {i.evidence.map((e, n) => <li key={`${e.id}-${n}`}>{e.date ? `${e.date}: ` : ''}{e.label}{e.amountCents != null && <> · <Amount cents={e.amountCents} /></>}</li>)}
              </ul>
            </details>
            <div className="row rp-insight-actions">
              <Link className="btn btn-ghost btn-sm" to={i.href}>Open</Link>
              {i.status === 'dismissed' ? <Button size="sm" variant="ghost" onClick={() => act(i, 'new')}>Show again</Button> : (
                <>
                  {i.confidence === 'possible' && i.status !== 'confirmed' && <Button size="sm" variant="ghost" onClick={() => act(i, 'confirmed')}>I checked this</Button>}
                  {i.status === 'new' && <Button size="sm" variant="ghost" onClick={() => act(i, 'seen')}>Mark as seen</Button>}
                  <Button size="sm" variant="ghost" onClick={() => act(i, 'dismissed')}>Hide</Button>
                </>
              )}
              {i.status === 'confirmed' && <span className="small muted">You checked this.</span>}
            </div>
          </li>
        ))}
      </ul>
      {hiddenCount > 0 && <Button size="sm" variant="ghost" onClick={() => setShowHidden((v) => !v)}>{showHidden ? 'Leave out hidden insights' : `Show hidden insights (${hiddenCount})`}</Button>}
    </div>
  );
}

// ================================================================ income

export function IncomeSection({ b, chart, hidden, onDrill, comparing }: SectionProps) {
  const { settings } = useSettings();
  const r = b.income;
  const open = (title: string) => (x: Bucket) => onDrill({ title: `${title}: ${x.label}`, ids: x.ids });
  const show = (k: string) => !hidden.has(`income.${k}`);
  const notIncome = r.notIncome.filter((n) => n.cents);
  return (
    <div className="stack">
      <Figures>
        {show('expected') && <Figure label="Expected (from schedules)" cents={r.expectedCents} before={comparing ? b.compare?.expectedIncomeCents : null} hint={`${r.expectedCount} paycheck${r.expectedCount === 1 ? '' : 's'} planned. A plan, not money received.`} />}
        {show('received') && <Figure label="Received" cents={r.receivedCents} before={comparing ? b.compare?.incomeCents : null} onOpen={() => onDrill({ title: 'Income received', ids: r.receivedIds })} emphasis />}
        {show('pending') && r.pendingCents > 0 && <Figure label="Still pending" cents={r.pendingCents} hint="Not counted until it clears." />}
        {show('regular') && <Figure label="Regular income" cents={r.regular.cents} onOpen={() => onDrill({ title: 'Regular income', ids: r.regular.ids })} />}
        {show('irregular') && <Figure label="Irregular or unlinked" cents={r.irregular.cents} onOpen={() => onDrill({ title: 'Irregular or unlinked income', ids: r.irregular.ids })} />}
      </Figures>
      <SubHeading>By source</SubHeading>
      <BarList label="Income received by source" buckets={r.bySource} total={r.receivedCents} onOpen={open('Income')} chart={chart} />
      <SubHeading>Money in that is not income</SubHeading>
      {notIncome.length === 0 ? <p className="muted small">No reimbursements, borrowed money, gifts, refunds or transfers in this period.</p> : (
        <div className="chart-table-wrap" role="region" aria-label="Money in that is not income" tabIndex={0}>
          <table className="report-table">
            <caption className="visually-hidden">Money in that is not income</caption>
            <thead><tr><th scope="col">Kind</th><th scope="col" className="num">Amount</th></tr></thead>
            <tbody>{notIncome.map((n) => <tr key={n.key}><td><button type="button" className="rp-link-button" onClick={() => onDrill({ title: n.label, ids: n.ids })}>{n.label}</button></td><td className="num"><Amount cents={n.cents} /></td></tr>)}</tbody>
          </table>
        </div>
      )}
      <p className="muted small">To mark money in as a reimbursement, borrowed money or a gift, open it from “Received” and choose what it is. Only earned income counts as income.</p>
      <SubHeading>Where received pay was assigned</SubHeading>
      {r.allocation.receivedPaycheckCents === 0 ? <p className="muted small">No paychecks received in this period yet.</p> : (
        <div className="chart-table-wrap" role="region" aria-label="Received pay by group" tabIndex={0}>
          <table className="report-table">
            <caption className="visually-hidden">Received pay by group</caption>
            <thead><tr><th scope="col">Group</th><th scope="col" className="num">Assigned</th></tr></thead>
            <tbody>
              {r.allocation.groups.map((g) => <tr key={g.group}><td>{GROUP_LABELS[g.group]}</td><td className="num"><Amount cents={g.cents} /></td></tr>)}
              <tr><td>Not assigned yet</td><td className="num"><Amount cents={r.allocation.unallocatedCents} /></td></tr>
            </tbody>
          </table>
        </div>
      )}
      {show('trend') && (
        <>
          <SubHeading>Income over 12 months</SubHeading>
          <MonthColumns label="Income received by month" points={r.trend.map((t) => ({ month: t.month, cents: t.receivedCents }))} selected={b.range.to.slice(0, 7)} chart={chart} valueLabel="Received"
            note={<>Expected this month: <Amount cents={r.trend[r.trend.length - 1]?.expectedCents ?? 0} />. {monthLabel(r.trend[0]?.month ?? '', settings.locale)} onward.</>} />
        </>
      )}
    </div>
  );
}

// ================================================================ spending

export function SpendingSection({ b, chart, hidden, onDrill, comparing }: SectionProps) {
  const { date } = useSettings();
  const r = b.spending;
  const open = (title: string) => (x: Bucket) => onDrill({ title: `${title}: ${x.label}`, ids: x.ids, spending: true });
  const show = (k: string) => !hidden.has(`spending.${k}`);
  const perWeek = r.daysCounted > 0 ? (r.purchaseCount / r.daysCounted) * 7 : 0;
  const subs = r.byCategory.filter((c) => c.children?.length);
  return (
    <div className="stack">
      <Figures>
        {show('total') && <Figure label="Total spending" cents={r.totalCents} before={comparing ? b.compare?.flows.spendingCents : null} onOpen={() => onDrill({ title: 'Spending', ids: r.ids, spending: true })} emphasis hint={r.pendingCents ? <>includes <Amount cents={r.pendingCents} /> pending</> : undefined} />}
        {show('daily') && <Figure label="Average a day" cents={r.averageDailyCents} hint={b.range.partial ? 'so far this period' : undefined} />}
        {show('refunds') && r.refundsCents > 0 && <Figure label="Refunds (already taken off)" cents={r.refundsCents} />}
      </Figures>
      {show('frequency') && <p className="small">{r.purchaseCount} purchase{r.purchaseCount === 1 ? '' : 's'} on {r.daysWithSpending} of {r.daysCounted} days{r.daysCounted >= 7 ? `, about ${perWeek.toFixed(1)} a week` : ''}.</p>}
      {show('category') && (<><SubHeading>By category</SubHeading><BarList label="Spending by category" buckets={r.byCategory} total={r.totalCents} onOpen={open('Category')} chart={chart} /></>)}
      {show('category') && subs.length > 0 && (
        <details className="rp-evidence">
          <summary>Subcategories</summary>
          <div className="chart-table-wrap" role="region" aria-label="Spending by subcategory" tabIndex={0}>
            <table className="report-table">
              <caption className="visually-hidden">Spending by subcategory</caption>
              <thead><tr><th scope="col">Category</th><th scope="col">Subcategory</th><th scope="col" className="num">Amount</th></tr></thead>
              <tbody>{subs.flatMap((c) => c.children!.map((s) => <tr key={`${c.key}-${s.key}`}><td>{c.label}</td><td><button type="button" className="rp-link-button" onClick={() => onDrill({ title: `Subcategory: ${s.label}`, ids: s.ids, spending: true })}>{s.label}</button></td><td className="num"><Amount cents={s.cents} /></td></tr>))}</tbody>
            </table>
          </div>
        </details>
      )}
      {show('necessity') && (
        <div className="rp-two">
          <div><SubHeading>Essential and discretionary</SubHeading><BarList label="Essential and discretionary spending" buckets={r.necessity} total={r.totalCents} onOpen={open('Spending')} chart={chart} /></div>
          <div><SubHeading>Planned and unplanned</SubHeading><BarList label="Planned and unplanned spending" buckets={r.planned} total={r.totalCents} onOpen={open('Spending')} chart={chart} /></div>
        </div>
      )}
      {show('merchant') && (<><SubHeading>By merchant</SubHeading><BarList label="Spending by merchant" buckets={r.byMerchant} total={r.totalCents} onOpen={open('Merchant')} chart={chart} limit={6} /></>)}
      {show('account') && (<><SubHeading>By account</SubHeading><BarList label="Spending by account" buckets={r.byAccount} total={r.totalCents} onOpen={open('Account')} chart={chart} /></>)}
      {show('largest') && r.largest.length > 0 && (
        <>
          <SubHeading>Largest purchases</SubHeading>
          <ol className="rp-largest">
            {r.largest.map((l) => <li key={l.id}><button type="button" className="rp-link-button" onClick={() => onDrill({ title: l.description, ids: [l.id], spending: true })}>{l.description || 'No description'}</button><span className="muted small">{date(l.date)}</span><span className="num"><Amount cents={l.cents} /></span></li>)}
          </ol>
        </>
      )}
      {show('trend') && (<><SubHeading>Spending over 12 months</SubHeading><MonthColumns label="Spending by month" points={r.trend} selected={b.range.to.slice(0, 7)} onOpen={(p) => onDrill({ title: `Spending in ${p.month}`, ids: p.ids ?? [], spending: true })} chart={chart} valueLabel="Spending" /></>)}
    </div>
  );
}

// ================================================================ budgets

function BudgetSuggestion({ line }: { line: BudgetLine }) {
  const { money, settings } = useSettings();
  const withUndo = useUndoToast();
  const [asking, setAsking] = useState(false);
  if (!line.suggestionCents) return null;
  const c = line.status.category;
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setAsking(true)}>Use {money(line.suggestionCents)} from now on</Button>
      <ConfirmDialog
        open={asking}
        title={`Change the ${c.name} budget?`}
        confirmLabel="Change the budget"
        tone="primary"
        onCancel={() => setAsking(false)}
        onConfirm={() => { setAsking(false); void withUndo(() => applyBudgetSuggestion(c.id, line.suggestionCents!, { today: todayISO(), weekStartsOn: settings.weekStartsOn, warnAtBps: settings.spending.warnAtBps })); }}
      >
        <p>The budget becomes {money(line.suggestionCents)} from now on. Earlier months keep the {money(line.status.baseCents)} they had, and no transactions change.</p>
      </ConfirmDialog>
    </>
  );
}

export function BudgetsSection({ b, hidden }: SectionProps) {
  const { settings } = useSettings();
  const r = b.budgets;
  const show = (k: string) => !hidden.has(`budgets.${k}`);
  if (!r.lines.length) return <p className="muted small">No budgets are set. Budgets can be added on the <Link to="/spending">Spending</Link> page.</p>;
  return (
    <div className="stack" id="budgets">
      <Figures>
        <Figure label="Budgeted" cents={r.budgetedCents} hint={r.rolloverCents || r.adjustmentsCents ? <>includes <Amount cents={r.rolloverCents} /> carried over and <Amount cents={r.adjustmentsCents} /> moved</> : undefined} />
        <Figure label="Spent" cents={r.actualCents} />
        <Figure label="Remaining" cents={r.remainingCents} />
      </Figures>
      <div className="chart-table-wrap" role="region" aria-label="Budgets compared with spending" tabIndex={0}>
        <table className="report-table">
          <caption className="visually-hidden">Budgets compared with spending</caption>
          <thead><tr><th scope="col">Category</th><th scope="col" className="num">Budget</th><th scope="col" className="num">Carried over</th><th scope="col" className="num">Moved</th><th scope="col" className="num">Spent</th><th scope="col" className="num">Remaining</th><th scope="col">Status</th></tr></thead>
          <tbody>
            {r.lines.map((l) => {
              const s = l.status;
              const used = s.actualCents + s.pendingCents;
              return (
                <tr key={s.category.id}>
                  <th scope="row">{s.category.name}</th>
                  <td className="num"><Amount cents={s.baseCents} /></td>
                  <td className="num"><Amount cents={s.rolloverCents} /></td>
                  <td className="num"><Amount cents={s.adjustmentsCents} signDisplay="exceptZero" /></td>
                  <td className="num"><Amount cents={used} /></td>
                  <td className="num"><Amount cents={s.remainingCents} /></td>
                  <td>{s.level === 'over' ? <StatusBadge tone="warning" icon="alert">Over</StatusBadge> : s.level === 'warn' ? <StatusBadge tone="info">Close to the limit</StatusBadge> : s.level === 'none' ? '—' : <StatusBadge tone="success" icon="check">Within</StatusBadge>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {r.underused.length > 0 && <p className="small">Used less than 60% last period: {r.underused.map((l) => l.status.category.name).join(', ')}.</p>}
      {show('history') && (
        <>
          <SubHeading>How budgets went before</SubHeading>
          <p className="muted small">The last six periods. A pattern is noted when spending was over, or well under, the budget in three or more of them. Changing a budget is always your choice and only applies from now on.</p>
          <ul className="rp-budget-history">
            {r.lines.map((l) => (
              <li key={l.status.category.id}>
                <div className="row-between">
                  <strong>{l.status.category.name}</strong>
                  {l.pattern === 'often_over' && <span className="small">Over in {l.overCount} of {l.history.length}</span>}
                  {l.pattern === 'often_under' && <span className="small">Well under in {l.underCount} of {l.history.length}</span>}
                </div>
                {l.history.length === 0 ? <p className="muted small">No earlier periods yet.</p> : (
                  <div className="chart-table-wrap" role="region" aria-label={`${l.status.category.name} history`} tabIndex={0}>
                    <table className="report-table">
                      <caption className="visually-hidden">{l.status.category.name} history</caption>
                      <thead><tr><th scope="col">Period</th><th scope="col" className="num">Budget</th><th scope="col" className="num">Spent</th></tr></thead>
                      <tbody>{l.history.map((h) => <tr key={h.start}><td>{/^\d{4}-\d{2}$/.test(h.label) ? monthLabel(h.label, settings.locale) : h.label}</td><td className="num"><Amount cents={h.budgetedCents} /></td><td className="num">{h.actualCents > h.budgetedCents && <span aria-hidden="true">▲ </span>}<Amount cents={h.actualCents} /></td></tr>)}</tbody>
                    </table>
                  </div>
                )}
                <BudgetSuggestion line={l} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// ================================================================ bills (kept from the earlier report)

export function BillsSection({ data }: SectionProps) {
  const { date } = useSettings();
  const r = billReports(data, todayISO());
  const m = r.thisMonth;
  return (
    <div className="stack">
      <Figures>
        <Figure label="Due this month" cents={m.committedCents} />
        <Figure label="Paid" cents={m.paidCents} />
        <Figure label="Still to pay" cents={m.remainingCents} />
      </Figures>
      <ProgressBar value={m.count ? m.paidCount / m.count : 0} label={`${m.paidCount} of ${m.count} bills paid this month`} />
      <p className="small">{m.paidCount} of {m.count} bills paid{m.skippedCount ? `, ${m.skippedCount} skipped` : ''}.</p>
      <SubHeading>Yearly cost of everything that repeats</SubHeading>
      <p><Amount cents={r.annual.yearlyCents} /> a year, about <Amount cents={r.annual.monthlyCents} /> a month. Bills, subscriptions and debt minimums; something tracked twice is counted once.</p>
      <details className="rp-evidence">
        <summary>Each item ({r.annual.lines.length})</summary>
        <div className="chart-table-wrap" role="region" aria-label="Yearly cost by item" tabIndex={0}>
          <table className="report-table">
            <caption className="visually-hidden">Yearly cost by item</caption>
            <thead><tr><th scope="col">Item</th><th scope="col">Type</th><th scope="col" className="num">Per year</th></tr></thead>
            <tbody>{r.annual.lines.map((l) => <tr key={`${l.source}-${l.id}`}><td>{l.name}</td><td>{l.source === 'bill' ? 'Bill' : l.source === 'subscription' ? 'Subscription' : 'Debt'}</td><td className="num"><Amount cents={l.yearlyCents} /></td></tr>)}</tbody>
          </table>
        </div>
      </details>
      {r.variable.length > 0 && (
        <>
          <SubHeading>Bills that change</SubHeading>
          <div className="chart-table-wrap" role="region" aria-label="Variable bills" tabIndex={0}>
            <table className="report-table">
              <caption className="visually-hidden">Variable bills</caption>
              <thead><tr><th scope="col">Bill</th><th scope="col" className="num">Average</th><th scope="col" className="num">Range</th><th scope="col" className="num">Times</th></tr></thead>
              <tbody>{r.variable.map((v) => <tr key={v.billId}><td>{v.name}</td><td className="num">{v.averageCents === null ? '—' : <Amount cents={v.averageCents} />}</td><td className="num">{v.lowestCents === null ? '—' : <><Amount cents={v.lowestCents} />–<Amount cents={v.highestCents} /></>}</td><td className="num">{v.samples}</td></tr>)}</tbody>
            </table>
          </div>
        </>
      )}
      {r.changes.length > 0 && (
        <>
          <SubHeading>Changes over time</SubHeading>
          <ul className="occ-payments">{r.changes.map((c) => <li key={c.billId}><span>{c.name}: <Amount cents={c.firstCents} /> → <Amount cents={c.latestCents} /> <span className="muted small">since {date(c.since)}</span></span><span>{c.changeCents > 0 ? 'up' : 'down'} {formatBps(Math.abs(c.changeBps))}</span></li>)}</ul>
        </>
      )}
      {r.byPaycheck.length > 0 && (
        <>
          <SubHeading>Coming up, by paycheck</SubHeading>
          <div className="chart-table-wrap" role="region" aria-label="Bills by paycheck" tabIndex={0}>
            <table className="report-table">
              <caption className="visually-hidden">Bills by paycheck</caption>
              <thead><tr><th scope="col">Payday</th><th scope="col" className="num">For bills</th><th scope="col" className="num">Left</th></tr></thead>
              <tbody>{r.byPaycheck.map((p) => <tr key={`${p.income.id}-${p.date}`}><td>{p.income.name}, {date(p.date)}</td><td className="num"><Amount cents={p.setAsideCents} /></td><td className="num"><Amount cents={p.leftCents} /></td></tr>)}</tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// ================================================================ subscriptions

export function SubscriptionsSection({ b, onDrill, chart }: SectionProps) {
  const { date } = useSettings();
  const r = b.subscriptions;
  const buckets: Bucket[] = r.byCategory.map((c) => ({ key: c.categoryId ?? 'none', label: c.name, cents: c.monthlyCents, count: c.count, ids: [] }));
  return (
    <div className="stack">
      <Figures>
        <Figure label="Monthly cost" cents={r.monthlyCents} hint={`${r.activeCount} still charging`} />
        <Figure label="Yearly cost" cents={r.yearlyCents} />
        <Figure label="Charged in this period" cents={r.spentCents} onOpen={() => onDrill({ title: 'Subscription charges', ids: r.spentIds })} />
      </Figures>
      <div className="rp-two">
        <Notice tone="success" title="Verified savings">
          <p><Amount cents={r.verifiedCents} />: charges that did not happen after you cancelled, worked out from each schedule, less any fees.</p>
        </Notice>
        <Notice tone="info" title="Possible savings (an estimate)">
          <p><Amount cents={r.potentialCents} /> over 12 months if you stopped the {r.potential.length} you are considering. This is not money saved.</p>
        </Notice>
      </div>
      <SubHeading>Monthly cost by category</SubHeading>
      <BarList label="Subscription cost by category, per month" buckets={buckets} total={r.monthlyCents} chart={chart} />
      {r.increases.length > 0 && (
        <>
          <SubHeading>Price increases in this period</SubHeading>
          <ul className="occ-payments">{r.increases.map((i) => <li key={`${i.sub.id}-${i.date}`}><span>{i.sub.name}: <Amount cents={i.fromCents} /> → <Amount cents={i.toCents} /> <span className="muted small">{date(i.date)}</span></span><span className="small">about <Amount cents={i.yearlyEffectCents} /> more a year</span></li>)}</ul>
        </>
      )}
      {r.canceled.length > 0 && (
        <>
          <SubHeading>Cancelled</SubHeading>
          <ul className="occ-payments">{r.canceled.map((c) => <li key={c.sub.id}><span>{c.sub.name} <span className="muted small">{c.cancelledOn ? date(c.cancelledOn) : ''}</span></span><span className="small">saved so far: <Amount cents={c.verifiedCents} /></span></li>)}</ul>
        </>
      )}
      <SubHeading>Renewals in the next 60 days</SubHeading>
      {r.upcoming.length === 0 ? <p className="muted small">None.</p> : (
        <>
          <ul className="occ-payments">{r.upcoming.slice(0, 8).map((u) => <li key={`${u.sub.id}-${u.date}`}><span>{u.sub.name} <span className="muted small">{date(u.date)}</span></span><Amount cents={u.cents} /></li>)}</ul>
          <p className="small">Total: <Amount cents={r.upcomingCents} />{r.upcoming.length > 8 ? ` (${r.upcoming.length} renewals)` : ''}.</p>
        </>
      )}
    </div>
  );
}

// ================================================================ debt

export function DebtSection({ b, chart, comparing }: SectionProps) {
  const { settings } = useSettings();
  const r = b.debt;
  if (!r.count) return <p className="muted small">No debts are tracked.</p>;
  const moved = r.previousDebtFreeMonth && r.debtFreeMonth && r.previousDebtFreeMonth !== r.debtFreeMonth;
  return (
    <div className="stack">
      <Figures>
        <Figure label="Owed now" cents={r.owedCents} emphasis />
        <Figure label="Payments made" cents={r.paymentsCents} hint="Everything paid in this period." />
        <Figure label="Principal repaid" cents={r.principalCents} before={comparing ? b.compare?.flows.debtPrincipalCents : null} />
        <Figure label="Interest and fees paid" cents={r.interestCents} />
        <Figure label="New debt" cents={r.newDebtCents} />
        <Figure label="Change in what is owed" cents={r.balanceChangeCents} hint="Payments less interest charged and new charges." />
      </Figures>
      {r.unsplitCents > 0 && <p className="muted small"><Amount cents={r.unsplitCents} /> of payments is not split into principal and interest yet, so it is counted as principal.</p>}
      <p className="small">Estimated debt-free: <strong>{monthName(r.debtFreeMonth, settings.locale)}</strong> (an estimate from your current plan).{moved && <> At the start of this period the estimate was {monthName(r.previousDebtFreeMonth, settings.locale)}.</>}</p>
      <div className="chart-table-wrap" role="region" aria-label="Progress on each debt" tabIndex={0}>
        <table className="report-table">
          <caption className="visually-hidden">Progress on each debt</caption>
          <thead><tr><th scope="col">Debt</th><th scope="col" className="num">Owed</th><th scope="col" className="num">Paid off</th><th scope="col" className="num">Paid this period</th><th scope="col" className="num">Balance change</th><th scope="col">Estimated payoff</th></tr></thead>
          <tbody>{r.lines.map((l) => (
            <tr key={l.id}>
              <th scope="row">{l.name}</th>
              <td className="num"><Amount cents={l.balanceCents} /></td>
              <td className="num">{Math.round(l.progress * 100)}%</td>
              <td className="num"><Amount cents={l.paidInPeriodCents} /></td>
              <td className="num"><Amount cents={l.balanceChangeCents} signDisplay="exceptZero" /></td>
              <td>{monthName(l.payoffMonth, settings.locale)}{l.previousPayoffMonth && l.previousPayoffMonth !== l.payoffMonth ? <span className="muted small"> (was {monthName(l.previousPayoffMonth, settings.locale)})</span> : ''}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <SubHeading>Repayment over 12 months</SubHeading>
      <MonthColumns label="Debt principal repaid by month" points={r.trend.map((t) => ({ month: t.month, cents: t.principalCents }))} selected={b.range.to.slice(0, 7)} chart={chart} valueLabel="Principal repaid" />
      {r.utilization.some((u) => u.utilization != null) && (
        <details className="rp-evidence">
          <summary>Credit utilization history{r.utilizationNow != null ? ` (now ${Math.round(r.utilizationNow * 100)}%)` : ''}</summary>
          <div className="chart-table-wrap" role="region" aria-label="Credit utilization by month" tabIndex={0}>
            <table className="report-table">
              <caption className="visually-hidden">Credit utilization by month</caption>
              <thead><tr><th scope="col">Month</th><th scope="col" className="num">Balance</th><th scope="col" className="num">Limit</th><th scope="col" className="num">Used</th></tr></thead>
              <tbody>{r.utilization.map((u) => <tr key={u.month}><td>{monthLabel(u.month, settings.locale)}</td><td className="num"><Amount cents={u.balanceCents} /></td><td className="num"><Amount cents={u.limitCents} /></td><td className="num">{u.utilization == null ? '—' : `${Math.round(u.utilization * 100)}%`}</td></tr>)}</tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}

// ================================================================ savings

export function SavingsSection({ b, chart, onDrill, comparing }: SectionProps) {
  const { date } = useSettings();
  const r = b.savings;
  return (
    <div className="stack">
      <Figures>
        <Figure label="Contributions" cents={r.contributionsCents} before={comparing ? b.compare?.flows.savingsContributionsCents : null} onOpen={() => onDrill({ title: 'Savings contributions', ids: r.contributionIds })} />
        <Figure label="Withdrawals" cents={r.withdrawalsCents} />
        <Figure label="Net change" cents={r.netCents} />
        <Figure label="Saved in goals now" cents={r.savedCents} emphasis />
      </Figures>
      <p className="muted small">Moves between goals and transfers between savings accounts are not counted as new savings.</p>
      {r.emergency && (
        <div>
          <SubHeading>Emergency fund</SubHeading>
          <ProgressBar value={r.emergency.targetCents ? r.emergency.savedCents / r.emergency.targetCents : 0} label={`${r.emergency.name}: ${Math.round((r.emergency.targetCents ? r.emergency.savedCents / r.emergency.targetCents : 0) * 100)}% of the target`} />
          <p className="small"><Amount cents={r.emergency.savedCents} /> of <Amount cents={r.emergency.targetCents} />{r.emergency.months != null ? `, about ${r.emergency.months.toFixed(1)} months of essential costs` : ''}.</p>
        </div>
      )}
      {r.goals.length > 0 && (
        <div className="chart-table-wrap" role="region" aria-label="Savings goals" tabIndex={0}>
          <table className="report-table">
            <caption className="visually-hidden">Savings goals</caption>
            <thead><tr><th scope="col">Goal</th><th scope="col" className="num">Saved</th><th scope="col" className="num">Target</th><th scope="col" className="num">Progress</th><th scope="col">Note</th></tr></thead>
            <tbody>{r.goals.map((g) => (
              <tr key={g.id}>
                <th scope="row">{g.name}</th>
                <td className="num"><Amount cents={g.savedCents} /></td>
                <td className="num"><Amount cents={g.targetCents} /></td>
                <td className="num">{Math.round(g.share * 100)}%</td>
                <td className="small">{g.status === 'completed' ? 'Reached' : g.status === 'paused' ? 'Paused' : g.sinking ? (g.ready ? `On track${g.dueDate ? ` for ${date(g.dueDate)}` : ''}` : `Needs more${g.dueDate ? ` by ${date(g.dueDate)}` : ''}`) : ''}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {r.completedInPeriod > 0 && <p className="small">{r.completedInPeriod} goal{r.completedInPeriod === 1 ? '' : 's'} reached in this period.</p>}
      {r.challenges.length > 0 && <p className="small">Challenges: {r.challenges.map((c) => `${c.name} ${c.done} of ${c.total}`).join('; ')}.</p>}
      <p className="small">Months with a contribution, of the last six: {r.steadyMonths}.</p>
      <SubHeading>Net savings over 12 months</SubHeading>
      <MonthColumns label="Net savings by month" points={r.trend} selected={b.range.to.slice(0, 7)} onOpen={(p) => onDrill({ title: `Savings entries in ${p.month}`, ids: p.ids ?? [] })} chart={chart} valueLabel="Added less taken out" />
    </div>
  );
}

// ================================================================ net worth

export function NetWorthSection({ b, chart }: SectionProps) {
  const { settings } = useSettings();
  const r = b.netWorth;
  return (
    <div className="stack">
      {(r.stale.length > 0 || r.unknown.length > 0) && (
        <Notice tone="warning" title="Some balances may not be complete">
          {r.stale.length > 0 && <p>May be out of date: {r.stale.map((s) => `${s.name} (confirmed ${s.days} days ago)`).join(', ')}.</p>}
          {r.unknown.length > 0 && <p>No balance entered, so left out: {r.unknown.map((s) => s.name).join(', ')}.</p>}
          <p><Link to="/accounts">Update balances on Accounts</Link></p>
        </Notice>
      )}
      <Figures>
        <Figure label="Net worth" cents={r.netCents} emphasis hint="Assets minus liabilities." />
        <Figure label="Assets" cents={r.assetsCents} />
        <Figure label="Liabilities" cents={r.liabilitiesCents} />
        <Figure label="Liquid assets" cents={r.liquidCents} hint="Checking, savings and cash." />
        <Figure label="Retirement" cents={r.retirementCents} />
        <Figure label="Investments" cents={r.investmentCents} />
      </Figures>
      {r.excluded.length > 0 && <p className="muted small">Left out: {r.excluded.map((e) => e.name).join(', ')}.</p>}
      <SubHeading>Net worth at the end of each month</SubHeading>
      <MonthColumns label="Net worth by month" points={r.history.map((h) => ({ month: h.month, cents: h.netCents }))} selected={b.range.to.slice(0, 7)} chart={chart} valueLabel="Net worth"
        note="Worked out from the ledger, so it stays correct when older entries are fixed." />
      <details className="rp-evidence">
        <summary>Monthly changes</summary>
        <div className="chart-table-wrap" role="region" aria-label="Net worth monthly changes" tabIndex={0}>
          <table className="report-table">
            <caption className="visually-hidden">Net worth monthly changes</caption>
            <thead><tr><th scope="col">Month</th><th scope="col" className="num">Assets</th><th scope="col" className="num">Liabilities</th><th scope="col" className="num">Net worth</th><th scope="col" className="num">Change</th></tr></thead>
            <tbody>{r.history.map((h) => <tr key={h.month}><td>{monthLabel(h.month, settings.locale)}</td><td className="num"><Amount cents={h.assetsCents} /></td><td className="num"><Amount cents={h.liabilitiesCents} /></td><td className="num"><Amount cents={h.netCents} /></td><td className="num">{h.changeCents == null ? '—' : <Amount cents={h.changeCents} signDisplay="exceptZero" />}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
      {r.liabilities.length > 0 && <p className="small">Outstanding: {r.liabilities.map((l, i) => <span key={l.id}>{i > 0 && ', '}{l.name} <Amount cents={l.cents} /></span>)}.</p>}
    </div>
  );
}

export type SectionComponent = (p: SectionProps) => ReactNode;
export const totalOf = (list: Array<{ cents: Cents }>) => list.reduce((s, x) => s + x.cents, 0);
