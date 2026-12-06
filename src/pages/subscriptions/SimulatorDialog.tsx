import { useState } from 'react';
import { Button } from '../../components/Button';
import { Amount, Notice } from '../../components/display';
import { MoneyInput, Select } from '../../components/fields';
import { Modal } from '../../components/Modal';
import type { FinanceData } from '../../finance/data';
import { chargeAmount, isEnded, monthlyCost, simulate, subSchedule, type SimulatedChange } from '../../finance/subscriptions';
import { FREQUENCIES, FREQUENCY_LABELS, scheduleLabel, type Frequency } from '../../lib/recurrence';

/**
 * "What if" for subscriptions: pick some to stop or switch plans and see the difference.
 * Everything here is temporary. Nothing is saved and no subscription changes.
 */
export function SimulatorDialog({ open, data, onClose }: { open: boolean; data: FinanceData; onClose: () => void }) {
  return (
    <Modal open={open} title="What if…" description="Try changes without saving anything." onClose={onClose} size="lg">
      {open && <Simulator data={data} onClose={onClose} />}
    </Modal>
  );
}

type Choice = { action: 'keep' | 'cancel' | 'plan'; amountCents: number | null; frequency: Frequency; switchFeeCents: number | null };

function Simulator({ data, onClose }: { data: FinanceData; onClose: () => void }) {
  const subs = data.subscriptions.filter((s) => !s.archived && !isEnded(s)).sort((a, b) => b.amountCents - a.amountCents || a.name.localeCompare(b.name));
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const choiceFor = (id: string): Choice => {
    const sub = subs.find((s) => s.id === id)!;
    return choices[id] ?? { action: 'keep', amountCents: sub.amountCents, frequency: sub.frequency === 'custom' ? 'monthly' : sub.frequency, switchFeeCents: null };
  };
  const set = (id: string, change: Partial<Choice>) => setChoices((c) => ({ ...c, [id]: { ...choiceFor(id), ...change } }));
  const changes: SimulatedChange[] = Object.entries(choices)
    .filter(([, c]) => c.action !== 'keep')
    .map(([id, c]) => (c.action === 'cancel'
      ? { subscriptionId: id, action: 'cancel' }
      : { subscriptionId: id, action: 'plan', amountCents: c.amountCents ?? 0, schedule: { frequency: c.frequency }, switchFeeCents: c.switchFeeCents ?? 0 }));
  const result = simulate(data.subscriptions, changes);

  return (
    <div className="stack">
      <Notice tone="info" title="Nothing here is saved.">Choose what to try for each subscription. Your records stay exactly as they are.</Notice>
      <ul className="sim-list">
        {subs.map((sub) => {
          const c = choiceFor(sub.id);
          return (
            <li key={sub.id} className="sim-row">
              <div className="sim-row-head">
                <strong>{sub.name}</strong>
                <span className="muted small"><Amount cents={chargeAmount(sub)} /> {scheduleLabel(subSchedule(sub)).toLowerCase()} · <Amount cents={monthlyCost(sub)} /> a month</span>
              </div>
              <div className="form-grid">
                <Select label={`Try for ${sub.name}`} value={c.action} onChange={(v) => set(sub.id, { action: v as Choice['action'] })}
                  options={[{ value: 'keep', label: 'No change' }, { value: 'cancel', label: 'Stop it' }, { value: 'plan', label: 'Switch plan' }]} />
                {c.action === 'plan' && (
                  <>
                    <MoneyInput label="New price" value={c.amountCents} onChange={(_, v) => set(sub.id, { amountCents: v })} help={sub.feesCents ? 'Current taxes and fees are added.' : undefined} />
                    <Select label="How often" value={c.frequency} onChange={(v) => set(sub.id, { frequency: v as Frequency })} options={FREQUENCIES.filter((f) => f !== 'once' && f !== 'custom').map((f) => ({ value: f, label: FREQUENCY_LABELS[f] }))} />
                    <MoneyInput label="One-time switching fee" value={c.switchFeeCents} onChange={(_, v) => set(sub.id, { switchFeeCents: v })} />
                  </>
                )}
              </div>
              {c.action === 'cancel' && sub.cancelFeeCents ? <p className="muted small">Includes the <Amount cents={sub.cancelFeeCents} /> cancellation fee.</p> : null}
            </li>
          );
        })}
      </ul>
      <section className="occ-panel" aria-live="polite" aria-labelledby="sim-result">
        <h3 id="sim-result" className="section-subtitle">Result (estimate)</h3>
        {changes.length === 0 ? <p className="muted small">Choose a change above to see the difference.</p> : (
          <dl className="occ-facts">
            <div><dt>Now, per month</dt><dd><Amount cents={result.currentMonthlyCents} /></dd></div>
            <div><dt>After, per month</dt><dd><Amount cents={result.newMonthlyCents} /></dd></div>
            <div><dt>Difference per month</dt><dd><Amount cents={result.monthlySavingsCents} /></dd></div>
            <div><dt>Difference per year</dt><dd><Amount cents={result.annualSavingsCents} /></dd></div>
            <div><dt>One-time fees</dt><dd><Amount cents={result.feesCents} /></dd></div>
            <div><dt>First year, after fees</dt><dd><Amount cents={result.firstYearNetCents} /></dd></div>
          </dl>
        )}
      </section>
      <div className="form-actions">
        <Button variant="ghost" onClick={() => setChoices({})}>Reset</Button>
        <Button variant="primary" onClick={onClose}>Done</Button>
      </div>
    </div>
  );
}
