import { useMemo, useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Amount, Notice } from '../../components/display';
import { DateInput, MoneyInput, Select, TextInput } from '../../components/fields';
import { GROUP_LABELS, GROUP_ORDER } from '../../finance/allocations';
import type { FinanceData } from '../../finance/data';
import { compareScenario, EMPTY_SCENARIO, type Scenario, type ScenarioSide } from '../../finance/forecast';
import { createId } from '../../lib/ids';
import { addDays, today as todayISO } from '../../lib/dates';
import { parseMoney, sumCents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { usePaycheckPrefs } from './paycheckUi';

const money0 = (raw: string) => (raw.trim() ? parseMoney(raw) ?? 0 : 0);

/** Try changes without saving anything: the next paycheck's plan and the forecast, before and after. */
export function SimulatorView({ data }: { data: FinanceData }) {
  const [prefs] = usePaycheckPrefs();
  const today = todayISO();
  const [incomePct, setIncomePct] = useState('');
  const [incomeAmt, setIncomeAmt] = useState('');
  const [incomeDir, setIncomeDir] = useState<'less' | 'more'>('less');
  const [bonusAmt, setBonusAmt] = useState('');
  const [bonusDate, setBonusDate] = useState(addDays(today, 7));
  const [expenses, setExpenses] = useState<Array<{ id: string; label: string; amount: string; date: string }>>([]);
  const [debtId, setDebtId] = useState('');
  const [debtAmt, setDebtAmt] = useState('');
  const [goalId, setGoalId] = useState('');
  const [goalAmt, setGoalAmt] = useState('');
  const [billId, setBillId] = useState('');
  const [billAmt, setBillAmt] = useState('');

  const sign = incomeDir === 'less' ? -1 : 1;
  const scenario: Scenario = {
    ...EMPTY_SCENARIO,
    incomeChangeBps: sign * Math.round((Number.parseFloat(incomePct) || 0) * 100),
    incomeChangeCents: sign * money0(incomeAmt),
    bonus: money0(bonusAmt) > 0 ? { date: bonusDate, amountCents: money0(bonusAmt) } : null,
    expenses: expenses.map((e) => ({ id: e.id, label: e.label, date: e.date, amountCents: money0(e.amount) })),
    extraDebt: debtId && money0(debtAmt) > 0 ? { debtId, amountCents: money0(debtAmt) } : null,
    extraSavings: goalId && money0(goalAmt) > 0 ? { goalId, amountCents: money0(goalAmt) } : null,
    billChanges: billId && billAmt.trim() && parseMoney(billAmt) !== null ? [{ billId, amountCents: parseMoney(billAmt)! }] : [],
  };
  const key = JSON.stringify(scenario);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const result = useMemo(() => compareScenario(data, scenario, today, prefs, 90), [data, key, today, prefs.priorityOrder, prefs.splitLookaheadDays]);
  const changed = key !== JSON.stringify(EMPTY_SCENARIO);
  const reset = () => {
    setIncomePct(''); setIncomeAmt(''); setBonusAmt(''); setExpenses([]); setDebtId(''); setDebtAmt(''); setGoalId(''); setGoalAmt(''); setBillId(''); setBillAmt('');
  };

  return (
    <section className="stack" aria-labelledby="sim-heading">
      <h2 id="sim-heading" className="section-title">What if?</h2>
      <Notice tone="info" title="Nothing here is saved">Try a change and see how it would affect your next paycheck and the next 90 days. Your records stay exactly as they are.</Notice>
      <div className="sim-grid">
        <Card title="Change" headingLevel={3}>
          <div className="stack">
            <fieldset className="suggest-group">
              <legend className="field-label">Pay</legend>
              <div className="form-grid">
                <Select showOptional={false} label="Pay is" value={incomeDir} onChange={(v) => setIncomeDir(v as 'less' | 'more')} options={[{ value: 'less', label: 'Lower' }, { value: 'more', label: 'Higher' }]} />
                <TextInput showOptional={false} label="By percent" value={incomePct} onChange={setIncomePct} inputMode="decimal" placeholder="10" />
                <MoneyInput showOptional={false} label="Or by an amount each paycheck" value={incomeAmt} onChange={setIncomeAmt} />
              </div>
            </fieldset>
            <fieldset className="suggest-group">
              <legend className="field-label">A bonus or one-off payment</legend>
              <div className="form-grid">
                <MoneyInput showOptional={false} label="Bonus amount" value={bonusAmt} onChange={setBonusAmt} />
                <DateInput showOptional={false} label="Bonus date" value={bonusDate} onChange={setBonusDate} />
              </div>
            </fieldset>
            <fieldset className="suggest-group">
              <legend className="field-label">Unexpected expenses</legend>
              {expenses.map((e, i) => (
                <div key={e.id} className="form-grid">
                  <TextInput showOptional={false} label={`Expense ${i + 1}: what`} value={e.label} onChange={(v) => setExpenses(expenses.map((x) => (x.id === e.id ? { ...x, label: v } : x)))} placeholder="Car repair" />
                  <MoneyInput showOptional={false} label={`Expense ${i + 1}: amount`} value={e.amount} onChange={(v) => setExpenses(expenses.map((x) => (x.id === e.id ? { ...x, amount: v } : x)))} />
                  <DateInput showOptional={false} label={`Expense ${i + 1}: date`} value={e.date} onChange={(v) => setExpenses(expenses.map((x) => (x.id === e.id ? { ...x, date: v } : x)))} />
                  <Button size="sm" variant="ghost" icon="trash" label={`Remove expense ${i + 1}`} onClick={() => setExpenses(expenses.filter((x) => x.id !== e.id))} />
                </div>
              ))}
              <Button size="sm" icon="plus" onClick={() => setExpenses([...expenses, { id: createId(), label: '', amount: '', date: addDays(today, 3) }])}>Add an expense</Button>
            </fieldset>
            <fieldset className="suggest-group">
              <legend className="field-label">Extra debt payment each month</legend>
              <div className="form-grid">
                <Select showOptional={false} label="Debt" value={debtId} onChange={setDebtId} options={data.debts.filter((d) => !d.archived).map((d) => ({ value: d.id, label: d.name }))} placeholder="Choose a debt" />
                <MoneyInput showOptional={false} label="Extra each month" value={debtAmt} onChange={setDebtAmt} />
              </div>
            </fieldset>
            <fieldset className="suggest-group">
              <legend className="field-label">More savings each month</legend>
              <div className="form-grid">
                <Select showOptional={false} label="Goal" value={goalId} onChange={setGoalId} options={data.goals.filter((g) => !g.archived).map((g) => ({ value: g.id, label: g.name }))} placeholder="Choose a goal" />
                <MoneyInput showOptional={false} label="Extra into savings each month" value={goalAmt} onChange={setGoalAmt} />
              </div>
            </fieldset>
            <fieldset className="suggest-group">
              <legend className="field-label">A bill changes</legend>
              <div className="form-grid">
                <Select showOptional={false} label="Bill" value={billId} onChange={setBillId} options={data.bills.filter((b) => !b.archived && b.status === 'active').map((b) => ({ value: b.id, label: b.name }))} placeholder="Choose a bill" />
                <MoneyInput showOptional={false} label="New amount" value={billAmt} onChange={setBillAmt} />
              </div>
            </fieldset>
            {changed && <Button variant="ghost" onClick={reset}>Clear all changes</Button>}
          </div>
        </Card>
        <div className="stack" aria-live="polite">
          <Comparison base={result.base} next={result.scenario} changed={changed} />
        </div>
      </div>
    </section>
  );
}

function Comparison({ base, next, changed }: { base: ScenarioSide; next: ScenarioSide; changed: boolean }) {
  const { money, date } = useSettings();
  const groupTotal = (side: ScenarioSide, g: string) => sumCents((side.suggestion?.lines ?? []).filter((l) => l.group === g).map((l) => l.amountCents));
  const groups = GROUP_ORDER.filter((g) => groupTotal(base, g) || groupTotal(next, g));
  const row = (label: string, a: number, b: number) => (
    <tr key={label}>
      <th scope="row">{label}</th>
      <td className="num"><Amount cents={a} /></td>
      <td className="num"><Amount cents={b} /></td>
      <td className="num">{a === b ? <span className="muted">same</span> : <Amount cents={b - a} signDisplay="exceptZero" />}</td>
    </tr>
  );
  return (
    <>
      <Card title={next.paycheck ? `Next paycheck (${date(next.paycheck.expectedDate)})` : 'Next paycheck'} headingLevel={3}>
        {!base.paycheck || !base.suggestion || !next.suggestion ? <p className="muted small">No upcoming paycheck to compare. Add your income first.</p> : (
          <>
            <div className="chart-table-wrap" role="region" aria-label="Next paycheck, now and what if" tabIndex={0}>
              <table className="report-table">
                <thead><tr><th scope="col">Suggested</th><th scope="col" className="num">Now</th><th scope="col" className="num">What if</th><th scope="col" className="num">Change</th></tr></thead>
                <tbody>
                  {row('Paycheck (expected)', base.paycheck.amountCents, next.paycheck?.amountCents ?? 0)}
                  {groups.map((g) => row(GROUP_LABELS[g], groupTotal(base, g), groupTotal(next, g)))}
                  {row('Left without a job', base.suggestion.leftoverCents, next.suggestion.leftoverCents)}
                  {row('Short by', base.suggestion.shortfallCents, next.suggestion.shortfallCents)}
                </tbody>
              </table>
            </div>
            {next.suggestion.shortfallCents > base.suggestion.shortfallCents && (
              <Notice tone="warning" title={`That paycheck would be ${money(next.suggestion.shortfallCents)} short`}>Bills, debts and essentials stay in full; the shortfall shows what would need another source.</Notice>
            )}
          </>
        )}
      </Card>
      <Card title="Next 90 days (projected)" headingLevel={3}>
        <div className="chart-table-wrap" role="region" aria-label="Next 90 days, now and what if" tabIndex={0}>
          <table className="report-table">
            <thead><tr><th scope="col">Projected</th><th scope="col" className="num">Now</th><th scope="col" className="num">What if</th><th scope="col" className="num">Change</th></tr></thead>
            <tbody>
              {row('Expected pay', base.forecast.incomeCents, next.forecast.incomeCents)}
              {row('Due', base.forecast.obligationsCents, next.forecast.obligationsCents)}
              {row('Balance at the end', base.forecast.endCents, next.forecast.endCents)}
              {row('Lowest balance', base.forecast.lowest.balanceCents, next.forecast.lowest.balanceCents)}
            </tbody>
          </table>
        </div>
        <p className="small">
          {next.forecast.shortfallDates.length
            ? `With these changes the projected balance would go below zero on ${date(next.forecast.shortfallDates[0])}.`
            : changed ? 'With these changes no shortfall is projected.' : 'Make a change on the left to compare.'}
        </p>
      </Card>
    </>
  );
}
