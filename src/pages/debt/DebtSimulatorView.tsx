import { useMemo, useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Amount, Notice, StatusBadge } from '../../components/display';
import { DateInput, MoneyInput, Select, TextInput } from '../../components/fields';
import type { DebtSimulation, LumpSumSource, PaymentFrequency, RepaymentMethod } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { deleteSimulation, saveSimulation } from '../../finance/debtActions';
import { simDebtsFrom, simulatePayoff } from '../../finance/debtMath';
import { createId } from '../../lib/ids';
import { addMonths } from '../../lib/dates';
import { centsToDecimalString, formatBps, parseMoney, parsePercentToBps } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { AssumptionsNote, FREQUENCY_OPTIONS, PlanResult } from './PlanView';
import { durationLabel, LUMP_SOURCE_LABELS, METHOD_LABELS, monthLabel, type DebtModel } from './debtUi';

interface Lump { id: string; date: string; amount: string; debtId: string; source: LumpSumSource; label: string }
interface Rate { debtId: string; rate: string }

const money0 = (raw: string) => (raw.trim() ? parseMoney(raw) ?? 0 : 0);

/** What-if: try changes and see the estimate move. Clearly hypothetical; nothing here touches your records or your plan. */
export function DebtSimulatorView({ data, model }: { data: FinanceData; model: DebtModel }) {
  const { money } = useSettings();
  const { notify } = useToast();
  const s = model.strategy;
  const [simId, setSimId] = useState('');
  const [name, setName] = useState('');
  const [method, setMethod] = useState<RepaymentMethod>(s?.method ?? 'avalanche');
  const [extra, setExtra] = useState(s ? centsToDecimalString(s.extraCents) : '');
  const [frequency, setFrequency] = useState<PaymentFrequency>(s?.frequency ?? 'monthly');
  const [target, setTarget] = useState(s?.targetDate ?? addMonths(model.today, 24));
  const [lumps, setLumps] = useState<Lump[]>([]);
  const [rates, setRates] = useState<Rate[]>([]);
  const active = model.activeViews;
  const debts = useMemo(() => simDebtsFrom(model.views, model.today), [model]);
  const order = s?.customOrder?.length ? s.customOrder : active.map((v) => v.debt.id);

  const rateOverrides = Object.fromEntries(rates.filter((r) => r.debtId && parsePercentToBps(r.rate) !== null).map((r) => [r.debtId, parsePercentToBps(r.rate)!]));
  const opts = {
    method, extraCents: money0(extra), frequency, customOrder: order, targetDate: method === 'target' ? target : null, start: model.today,
    lumpSums: lumps.filter((l) => money0(l.amount) > 0).map((l) => ({ date: l.date, amountCents: money0(l.amount), debtId: l.debtId || null })), rateOverrides,
  };
  const key = JSON.stringify(opts);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const result = useMemo(() => simulatePayoff(debts, opts), [debts, key]);
  const current = model.projection;
  const nameOf = (id: string) => model.views.find((v) => v.debt.id === id)?.debt.name ?? '';
  const sims = data.debtSimulations.filter((x) => !x.archived);

  const load = (id: string) => {
    setSimId(id);
    const x = sims.find((y) => y.id === id);
    if (!x) return;
    setName(x.name); setMethod(x.method); setExtra(centsToDecimalString(x.extraCents)); setFrequency(x.frequency); if (x.targetDate) setTarget(x.targetDate);
    setLumps(x.lumpSums.map((l) => ({ id: l.id, date: l.date, amount: centsToDecimalString(l.amountCents), debtId: l.debtId ?? '', source: l.source, label: l.label })));
    setRates(x.rateOverrides.map((r) => ({ debtId: r.debtId, rate: String(r.aprBps / 100) })));
  };
  const save = async () => {
    try {
      const input: Omit<DebtSimulation, keyof import('../../db/types').BaseRecord> = {
        name: name.trim() || 'What-if', method, extraCents: money0(extra), frequency, customOrder: order, targetDate: method === 'target' ? target : null,
        lumpSums: lumps.filter((l) => money0(l.amount) > 0).map((l) => ({ id: l.id, date: l.date, amountCents: money0(l.amount), debtId: l.debtId || null, source: l.source, label: l.label })),
        rateOverrides: Object.entries(rateOverrides).map(([debtId, aprBps]) => ({ debtId, aprBps })),
      };
      const saved = await saveSimulation(input, simId || null);
      setSimId(saved.id);
      notify('What-if saved. It is still only a what-if: your records and plan are unchanged.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That could not be saved.', { tone: 'danger' });
    }
  };
  const reset = () => { setSimId(''); setName(''); setLumps([]); setRates([]); setExtra(s ? centsToDecimalString(s.extraCents) : ''); setMethod(s?.method ?? 'avalanche'); setFrequency(s?.frequency ?? 'monthly'); };
  const debtOptions = active.map((v) => ({ value: v.debt.id, label: v.debt.name }));

  if (!active.length) return <Notice tone="success" title="No active debts">There is nothing to try out right now.</Notice>;
  const monthsSaved = current.months != null && result.months != null ? current.months - result.months : null;

  return (
    <section className="stack debt-whatif" aria-labelledby="debt-sim-heading">
      <div className="row wrap between">
        <h2 id="debt-sim-heading" className="section-title">What if?</h2>
        <StatusBadge tone="info" icon="sparkle">Hypothetical</StatusBadge>
      </div>
      <Notice tone="info" title="A what-if, not your plan">Try changes and see how the estimate would move. Your debts, payments and the plan you follow stay exactly as they are.</Notice>
      <div className="sim-grid">
        <Card title="Change" headingLevel={3}>
          <div className="stack">
            {sims.length > 0 && (
              <Select showOptional={false} label="Saved what-ifs" value={simId} onChange={load} placeholder="Start fresh" options={sims.map((x) => ({ value: x.id, label: x.name }))} />
            )}
            <div className="form-grid">
              <Select showOptional={false} label="Method" value={method} onChange={(v) => setMethod(v as RepaymentMethod)} options={(['avalanche', 'snowball', 'custom', 'target', 'minimum'] as RepaymentMethod[]).map((m) => ({ value: m, label: METHOD_LABELS[m] }))} />
              <MoneyInput showOptional={false} label="Extra each payment" value={extra} onChange={setExtra} />
              <Select showOptional={false} label="How often" value={frequency} onChange={(v) => setFrequency(v as PaymentFrequency)} options={FREQUENCY_OPTIONS} />
              {method === 'target' && <DateInput showOptional={false} label="Debt-free by" value={target} onChange={setTarget} />}
            </div>
            <fieldset className="suggest-group">
              <legend className="field-label">One-time money</legend>
              <p className="small muted">A bonus, tax refund, military retention bonus or other irregular income. Choose a debt, or let it go where your method puts extra.</p>
              {lumps.map((l, i) => (
                <div key={l.id} className="form-grid lump-row">
                  <Select showOptional={false} label={`One-time ${i + 1}: kind`} value={l.source} onChange={(v) => setLumps(lumps.map((x) => (x.id === l.id ? { ...x, source: v as LumpSumSource } : x)))} options={(Object.keys(LUMP_SOURCE_LABELS) as LumpSumSource[]).map((k) => ({ value: k, label: LUMP_SOURCE_LABELS[k] }))} />
                  <MoneyInput showOptional={false} label={`One-time ${i + 1}: amount`} value={l.amount} onChange={(v) => setLumps(lumps.map((x) => (x.id === l.id ? { ...x, amount: v } : x)))} />
                  <DateInput showOptional={false} label={`One-time ${i + 1}: date`} value={l.date} onChange={(v) => setLumps(lumps.map((x) => (x.id === l.id ? { ...x, date: v } : x)))} />
                  <Select showOptional={false} label={`One-time ${i + 1}: goes to`} value={l.debtId} onChange={(v) => setLumps(lumps.map((x) => (x.id === l.id ? { ...x, debtId: v } : x)))} placeholder="Where the method puts it" options={debtOptions} />
                  <Button size="sm" variant="ghost" icon="trash" label={`Remove one-time ${i + 1}`} onClick={() => setLumps(lumps.filter((x) => x.id !== l.id))} />
                </div>
              ))}
              <Button size="sm" icon="plus" onClick={() => setLumps([...lumps, { id: createId(), date: addMonths(model.today, 1), amount: '', debtId: '', source: 'bonus', label: '' }])}>Add one-time money</Button>
            </fieldset>
            <fieldset className="suggest-group">
              <legend className="field-label">A different rate</legend>
              {rates.map((r, i) => (
                <div key={i} className="form-grid">
                  <Select showOptional={false} label={`Rate ${i + 1}: debt`} value={r.debtId} onChange={(v) => setRates(rates.map((x, j) => (j === i ? { ...x, debtId: v } : x)))} placeholder="Choose a debt" options={debtOptions} />
                  <TextInput showOptional={false} label={`Rate ${i + 1}: APR %`} value={r.rate} onChange={(v) => setRates(rates.map((x, j) => (j === i ? { ...x, rate: v } : x)))} inputMode="decimal"
                    help={r.debtId ? `Now ${formatBps(model.views.find((v) => v.debt.id === r.debtId)?.aprBps ?? 0)}.` : undefined} />
                  <Button size="sm" variant="ghost" icon="trash" label={`Remove rate ${i + 1}`} onClick={() => setRates(rates.filter((_, j) => j !== i))} />
                </div>
              ))}
              <Button size="sm" icon="plus" onClick={() => setRates([...rates, { debtId: '', rate: '' }])}>Try a different rate</Button>
            </fieldset>
            <div className="form-grid">
              <TextInput showOptional={false} label="Name this what-if" value={name} onChange={setName} placeholder="e.g. Tax refund to the card" />
            </div>
            <div className="row wrap">
              <Button icon="check" onClick={() => void save()}>Save what-if</Button>
              {simId && <Button variant="ghost" icon="trash" onClick={() => void deleteSimulation(simId).then(reset)}>Delete</Button>}
              <Button variant="ghost" onClick={reset}>Clear</Button>
            </div>
          </div>
        </Card>
        <div className="stack" aria-live="polite">
          <Card title="Compared with your plan" headingLevel={3}>
            <div className="chart-table-wrap" role="region" aria-label="Your plan and the what-if" tabIndex={0}>
              <table className="report-table">
                <thead><tr><th scope="col">Estimate</th><th scope="col">Your plan</th><th scope="col">What if</th></tr></thead>
                <tbody>
                  <tr><th scope="row">Debt-free</th><td>{monthLabel(current.debtFreeMonth)}</td><td>{monthLabel(result.debtFreeMonth)}</td></tr>
                  <tr><th scope="row">Time</th><td>{durationLabel(current.months)}</td><td>{durationLabel(result.months)}</td></tr>
                  <tr><th scope="row">Interest</th><td><Amount cents={current.totalInterestCents} /></td><td><Amount cents={result.totalInterestCents} /></td></tr>
                  <tr><th scope="row">Each month</th><td><Amount cents={current.requiredMonthlyCents + current.extraMonthlyCents} /></td><td><Amount cents={result.requiredMonthlyCents + result.extraMonthlyCents} /></td></tr>
                </tbody>
              </table>
            </div>
            <p className="small">
              {monthsSaved == null ? 'Change something on the left to compare.'
                : monthsSaved > 0 ? `About ${durationLabel(monthsSaved)} sooner and ${money(Math.max(0, current.totalInterestCents - result.totalInterestCents))} less interest.`
                : monthsSaved < 0 ? `About ${durationLabel(-monthsSaved)} longer.` : 'About the same time.'}
            </p>
            {method === 'target' && result.neededExtraMonthlyCents != null && result.neededExtraMonthlyCents > 0 && <p className="small">Reaching {monthLabel(target)} would take about {money(result.neededExtraMonthlyCents)} extra a month.</p>}
          </Card>
          <PlanResult result={result} nameOf={nameOf} title="What-if, each debt" />
          <AssumptionsNote />
        </div>
      </div>
    </section>
  );
}

