import { useMemo, useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, Notice } from '../../components/display';
import { DateInput, MoneyInput, Select, TextInput } from '../../components/fields';
import type { PaymentFrequency, RepaymentMethod } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { saveStrategy, setCustomOrder } from '../../finance/debtActions';
import { compareStrategies, PROJECTION_ASSUMPTIONS, simDebtsFrom, type SimResult } from '../../finance/debtMath';
import { addMonths } from '../../lib/dates';
import { centsToDecimalString, parseMoney } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { durationLabel, METHOD_HINTS, METHOD_LABELS, monthLabel, type DebtModel } from './debtUi';

export const FREQUENCY_OPTIONS: Array<{ value: PaymentFrequency; label: string }> = [{ value: 'monthly', label: 'Monthly' }, { value: 'biweekly', label: 'Every two weeks' }, { value: 'weekly', label: 'Weekly' }];
const METHOD_ORDER: RepaymentMethod[] = ['avalanche', 'snowball', 'custom', 'target', 'minimum'];

export function AssumptionsNote() {
  return (
    <CollapsibleSection title="How these estimates work" storageId="debt-assumptions" defaultOpen={false} headingLevel={3} optional>
      <ul className="small assumptions">{PROJECTION_ASSUMPTIONS.map((a) => <li key={a}>{a}</li>)}</ul>
    </CollapsibleSection>
  );
}

/** Compare repayment methods with the same money, then save the one you will follow. Comparing never changes records. */
export function PlanView({ model }: { data: FinanceData; model: DebtModel }) {
  const { money } = useSettings();
  const { notify } = useToast();
  const s = model.strategy;
  const [method, setMethod] = useState<RepaymentMethod>(s?.method ?? 'avalanche');
  const [extra, setExtra] = useState(s ? centsToDecimalString(s.extraCents) : '');
  const [frequency, setFrequency] = useState<PaymentFrequency>(s?.frequency ?? 'monthly');
  const [target, setTarget] = useState(s?.targetDate ?? addMonths(model.today, 24));
  const [name, setName] = useState(s?.name ?? 'My plan');
  const active = model.activeViews;
  const defaultOrder = useMemo(() => {
    const saved = s?.customOrder?.filter((id) => active.some((v) => v.debt.id === id)) ?? [];
    const rest = active.filter((v) => !saved.includes(v.debt.id)).sort((a, b) => (a.debt.priorityOrder ?? 999) - (b.debt.priorityOrder ?? 999)).map((v) => v.debt.id);
    return [...saved, ...rest];
  }, [s, active]);
  const [order, setOrder] = useState<string[]>(defaultOrder);
  const extraCents = extra.trim() ? parseMoney(extra) ?? 0 : 0;
  const debts = useMemo(() => simDebtsFrom(model.views, model.today), [model]);
  const results = useMemo(
    () => compareStrategies(debts, { extraCents, frequency, start: model.today, customOrder: order, targetDate: target }),
    [debts, extraCents, frequency, order, target, model.today],
  );
  const chosen = results[method];
  const nameOf = (id: string) => model.views.find((v) => v.debt.id === id)?.debt.name ?? '';

  if (!active.length) return <Notice tone="success" title="No active debts">There is nothing to plan right now.</Notice>;

  const save = async () => {
    try {
      await saveStrategy({ name: name.trim() || 'My plan', method, extraCents, frequency, customOrder: method === 'custom' ? order : [], targetDate: method === 'target' ? target : null, active: true });
      if (method === 'custom') await setCustomOrder(order);
      notify('Saved. This is the plan Steady follows for estimates and suggestions. Nothing is paid automatically.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That could not be saved.', { tone: 'danger' });
    }
  };
  const move = (i: number, by: number) => {
    const next = [...order];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x);
    setOrder(next);
  };

  return (
    <section className="stack" aria-labelledby="plan-heading">
      <h2 id="plan-heading" className="section-title">Repayment plan</h2>
      <p className="muted small">Every debt always gets its required payment first. Only the extra money follows the order of the method you choose.</p>
      <div className="sim-grid">
        <Card title="Your plan" headingLevel={3}>
          <div className="stack">
            <Select showOptional={false} label="Method" value={method} onChange={(v) => setMethod(v as RepaymentMethod)} options={METHOD_ORDER.map((m) => ({ value: m, label: METHOD_LABELS[m] }))} help={METHOD_HINTS[method]} />
            {method !== 'minimum' && (
              <div className="form-grid">
                <MoneyInput showOptional={false} label="Extra each payment" value={extra} onChange={setExtra} help="On top of the required payments." />
                <Select showOptional={false} label="How often" value={frequency} onChange={(v) => setFrequency(v as PaymentFrequency)} options={FREQUENCY_OPTIONS} />
              </div>
            )}
            {method === 'target' && <DateInput showOptional={false} label="Debt-free by" value={target} onChange={setTarget} />}
            {method === 'custom' && (
              <fieldset className="suggest-group">
                <legend className="field-label">Order for extra payments</legend>
                <ol className="order-list">
                  {order.map((id, i) => (
                    <li key={id}>
                      <span>{i + 1}. {nameOf(id)}</span>
                      <span className="row">
                        <Button size="sm" variant="ghost" icon="chevronUp" label={`Move ${nameOf(id)} up`} disabled={i === 0} onClick={() => move(i, -1)} />
                        <Button size="sm" variant="ghost" icon="chevronDown" label={`Move ${nameOf(id)} down`} disabled={i === order.length - 1} onClick={() => move(i, 1)} />
                      </span>
                    </li>
                  ))}
                </ol>
              </fieldset>
            )}
            <TextInput showOptional={false} label="Plan name" value={name} onChange={setName} />
            <div className="row wrap">
              <Button variant="primary" icon="check" onClick={() => void save()}>Follow this plan</Button>
            </div>
            {s && <p className="small muted">Now following: {s.name} ({METHOD_LABELS[s.method].toLowerCase()}).</p>}
          </div>
        </Card>
        <div className="stack" aria-live="polite">
          {chosen && <PlanResult result={chosen} nameOf={nameOf} />}
          {method === 'target' && chosen?.neededExtraMonthlyCents != null && (
            <Notice tone="info" title={chosen.neededExtraMonthlyCents === 0 ? 'Reachable with the required payments' : `About ${money(chosen.neededExtraMonthlyCents)} extra a month`}>
              {chosen.neededExtraMonthlyCents === 0 ? `The required payments already finish by ${monthLabel(target)}.` : `That is what it would take to be debt-free by ${monthLabel(target)}.`}
            </Notice>
          )}
          {method === 'target' && chosen && chosen.neededExtraMonthlyCents == null && <Notice tone="warning" title="Not reachable by that date">Even with much more each month, the estimate goes past that date. Try a later date.</Notice>}
        </div>
      </div>
      <Card title="Compare methods" headingLevel={3} description="The same money, different orders. Nothing here is saved or paid.">
        <div className="chart-table-wrap" role="region" aria-label="Repayment methods compared" tabIndex={0}>
          <table className="report-table">
            <thead><tr><th scope="col">Method</th><th scope="col">Debt-free (est.)</th><th scope="col" className="num">Time</th><th scope="col" className="num">Interest (est.)</th><th scope="col" className="num">Each month</th></tr></thead>
            <tbody>
              {METHOD_ORDER.map((m) => {
                const r = results[m];
                return (
                  <tr key={m} className={m === method ? 'is-selected' : undefined}>
                    <th scope="row">{METHOD_LABELS[m]}{m === method ? ' (chosen)' : ''}</th>
                    {r ? (
                      <>
                        <td>{r.debtFreeMonth ? monthLabel(r.debtFreeMonth) : 'Not within 50 years'}</td>
                        <td className="num">{durationLabel(r.months)}</td>
                        <td className="num"><Amount cents={r.totalInterestCents} /></td>
                        <td className="num"><Amount cents={r.requiredMonthlyCents + r.extraMonthlyCents} /></td>
                      </>
                    ) : <td colSpan={4} className="muted">{m === 'custom' ? 'Set an order first' : 'Choose a date first'}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <AssumptionsNote />
      </Card>
    </section>
  );
}

export function PlanResult({ result: r, nameOf, title = 'Estimated result' }: { result: SimResult; nameOf: (id: string) => string; title?: string }) {
  const { money } = useSettings();
  return (
    <Card title={title} headingLevel={3}>
      <dl className="zb-totals">
        <div><dt>Debt-free</dt><dd>{r.debtFreeMonth ? monthLabel(r.debtFreeMonth) : 'Not yet'}</dd></div>
        <div><dt>Time</dt><dd>{durationLabel(r.months)}</dd></div>
        <div><dt>Interest</dt><dd>{money(r.totalInterestCents)}</dd></div>
        <div><dt>Required a month</dt><dd>{money(r.requiredMonthlyCents)}</dd></div>
        <div><dt>Extra a month</dt><dd>{money(r.extraMonthlyCents)}</dd></div>
      </dl>
      <div className="chart-table-wrap" role="region" aria-label={`${title}: each debt`} tabIndex={0}>
        <table className="report-table">
          <thead><tr><th scope="col">Debt</th><th scope="col">Paid off (est.)</th><th scope="col" className="num">Interest (est.)</th></tr></thead>
          <tbody>
            {[...r.perDebt].sort((a, b) => (a.months ?? 9999) - (b.months ?? 9999)).map((d) => (
              <tr key={d.id}><th scope="row">{nameOf(d.id)}</th><td>{d.payoffMonth ? monthLabel(d.payoffMonth) : 'Not within 50 years'}</td><td className="num"><Amount cents={d.interestCents} /></td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

