import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState, Notice, ProgressBar, StatusBadge } from '../../components/display';
import { DateInput, MoneyInput, Select, SegmentedControl, TextInput } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { CHALLENGE_KIND_LABELS } from '../../db/entities';
import type { SavingsChallenge } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { completeChallengeSlot, createChallenge, setChallengeStatus, undoChallengeSlot, reopenChallengeSlot } from '../../finance/savingsActions';
import { CHALLENGE_PRESETS, challengeTotal, daysWithoutSpending, roundUpCandidates, SLOT_NOUN, type ChallengeView } from '../../finance/savingsMath';
import { addDays, today as todayISO } from '../../lib/dates';
import { centsToDecimalString, parseMoney, sumCents, type Cents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { cashAccounts, pct, useUndoToast, type SavingsModel } from './savingsUi';

/** Savings challenges: pick a challenge, change any number, and fill it in at your own pace. */
export function ChallengesView({ data, model }: { data: FinanceData; model: SavingsModel }) {
  const [creating, setCreating] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const list = model.challenges.filter((c) => showDone || c.challenge.status !== 'completed');
  const finished = model.challenges.length - model.challenges.filter((c) => c.challenge.status !== 'completed').length;
  return (
    <section className="stack" aria-labelledby="challenges-heading">
      <div className="row wrap between">
        <h2 id="challenges-heading" className="section-title">Savings challenges</h2>
        <div className="row wrap">
          {finished > 0 && <Button size="sm" variant="ghost" aria-pressed={showDone} onClick={() => setShowDone((x) => !x)}>{showDone ? 'Hide finished' : `Show finished (${finished})`}</Button>}
          <Button size="sm" icon="plus" onClick={() => setCreating(true)}>Start a challenge</Button>
        </div>
      </div>
      {model.challenges.length === 0 && (
        <Card>
          <EmptyState icon="sparkle" title="No challenges yet" action={<Button variant="primary" icon="plus" onClick={() => setCreating(true)}>Start a challenge</Button>}>
            A challenge is an optional way to build a habit: fill envelopes, save a little more each week, or round up purchases. Pause any time; progress is kept.
          </EmptyState>
        </Card>
      )}
      {list.map((c) => <ChallengeCard key={c.challenge.id} view={c} data={data} />)}
      <NewChallengeDialog open={creating} data={data} onClose={() => setCreating(false)} />
    </section>
  );
}

function ChallengeCard({ view: c, data }: { view: ChallengeView; data: FinanceData }) {
  const { money } = useSettings();
  const undoToast = useUndoToast();
  const ch = c.challenge;
  const goal = data.goals.find((g) => g.id === ch.goalId);
  const noun = SLOT_NOUN[ch.kind];
  const status = async (s: SavingsChallenge['status']) => undoToast(s === 'paused' ? `${ch.name} is paused. Progress is kept.` : `${ch.name} is active again.`, await setChallengeStatus(ch.id, s));
  return (
    <Card title={ch.name} headingLevel={3} description={`${CHALLENGE_KIND_LABELS[ch.kind]}${goal ? ` · saves into ${goal.name}` : ' · not tied to a goal'}`}
      actions={ch.status === 'paused' ? <StatusBadge tone="neutral" icon="clock">Paused</StatusBadge> : ch.status === 'completed' ? <StatusBadge tone="success" icon="check">Finished</StatusBadge> : undefined}>
      <div className="stack">
        {c.totalCents != null ? (
          <>
            <ProgressBar value={c.share} label={`${ch.name}: ${c.doneCount} of ${ch.slotCount} done`} />
            <p className="small">{c.doneCount} of {ch.slotCount} {noun.toLowerCase()}s done · {money(c.savedCents)} of {money(c.totalCents)} ({pct(c.share)}){c.expectedByNow != null && ch.status === 'active' ? ` · at a ${ch.frequency} pace, about ${c.expectedByNow} would be done by now` : ''}.</p>
          </>
        ) : <p className="small">{money(c.savedCents)} saved from {c.entries.length} {c.entries.length === 1 ? 'batch' : 'batches'} of round-ups.</p>}
        {ch.kind === 'round_up' ? <RoundUps view={c} data={data} /> : <EnvelopeGrid view={c} data={data} />}
        <div className="row wrap">
          {ch.status === 'active' && <Button size="sm" variant="ghost" onClick={() => void status('paused')} aria-label={`Pause ${ch.name}`}>Pause</Button>}
          {ch.status === 'paused' && <Button size="sm" onClick={() => void status('active')} aria-label={`Resume ${ch.name}`}>Resume</Button>}
        </div>
      </div>
    </Card>
  );
}

/**
 * The envelopes (weeks, days…) as a grid of buttons. Choosing one only selects it; nothing is recorded
 * until you press "Record" or "Mark done".
 */
function EnvelopeGrid({ view: c, data }: { view: ChallengeView; data: FinanceData }) {
  const { money, date } = useSettings();
  const { notify } = useToast();
  const undoToast = useUndoToast();
  const ch = c.challenge;
  const noun = SLOT_NOUN[ch.kind];
  const [selected, setSelected] = useState<number | null>(null);
  const [how, setHow] = useState<'assigned' | 'transfer'>('assigned');
  const [accountId, setAccountId] = useState('');
  const [when, setWhen] = useState(todayISO());
  const [part, setPart] = useState<Cents | null>(null);
  const slot = selected != null ? c.slots[selected - 1] : null;
  const left = slot ? slot.amountCents - slot.fundedCents : 0;
  const goal = data.goals.find((g) => g.id === ch.goalId);
  const accounts = cashAccounts(data).filter((a) => a.account.id !== goal?.accountId);
  const freeDays = ch.kind === 'no_spend' ? daysWithoutSpending(data, addDays(todayISO(), -6), todayISO()) : [];

  const run = async (record: boolean) => {
    if (!slot) return;
    try {
      const amount = part != null && part > 0 ? part : left;
      const res = await completeChallengeSlot({ challengeId: ch.id, slot: slot.slot, date: when, amountCents: amount, record, method: how, accountId: how === 'transfer' ? accountId || null : null });
      const full = amount >= left;
      undoToast(`${noun} ${slot.slot} ${full ? 'done' : `has ${money(slot.fundedCents + amount)} of ${money(slot.amountCents)}`}${record && goal ? `: ${money(amount)} added to ${goal.name}` : ''}.${res.finished ? ` ${ch.name} is finished.` : ''}`, res);
      setPart(null);
      if (res.milestones.length) notify(`Milestone reached: ${res.milestones.map((m) => m.label).join(', ')}.`, { tone: 'success' });
      setSelected(null);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That could not be saved.', { tone: 'danger' });
    }
  };
  const undo = async () => {
    const last = slot?.entries[slot.entries.length - 1];
    if (!slot || !last) return;
    try { undoToast(`${noun} ${slot.slot}: the last ${money(last.amountCents)} was taken back.`, await undoChallengeSlot(last.id)); } catch (e) { notify(e instanceof Error ? e.message : 'That could not be undone.', { tone: 'danger' }); }
  };
  const reopen = async () => {
    if (!slot) return;
    try {
      const n = await reopenChallengeSlot(ch.id, slot.slot);
      notify(`${noun} ${slot.slot} is open again (${n} ${n === 1 ? 'amount' : 'amounts'} taken back).`, { tone: 'success' });
    } catch (e) { notify(e instanceof Error ? e.message : 'That could not be reopened.', { tone: 'danger' }); }
  };

  return (
    <div className="stack">
      <ul className="challenge-grid" aria-label={`${ch.name}: ${noun.toLowerCase()}s`}>
        {c.slots.map((s) => (
          <li key={s.slot}>
            <button type="button" className={`challenge-env ${s.entry ? 'is-done' : s.fundedCents > 0 ? 'is-partial' : ''} ${selected === s.slot ? 'is-selected' : ''}`} aria-pressed={selected === s.slot}
              aria-label={`${noun} ${s.slot}, ${money(s.amountCents)}${s.entry ? ', done' : s.fundedCents > 0 ? `, ${money(s.fundedCents)} in so far` : ''}`} onClick={() => { setSelected(selected === s.slot ? null : s.slot); setPart(null); }}
              style={!s.entry && s.fundedCents > 0 ? { ['--fill' as string]: `${Math.round((s.fundedCents / s.amountCents) * 100)}%` } : undefined}>
              <span className="challenge-env-num" aria-hidden="true">{s.entry ? '✓' : s.slot}</span>
              <span className="challenge-env-amt num" aria-hidden="true">{money(s.amountCents)}</span>
            </button>
          </li>
        ))}
      </ul>
      {ch.kind === 'no_spend' && freeDays.length > 0 && <p className="small muted">Days this week with no spending recorded: {freeDays.map((d) => date(d)).join(', ')}. You decide what counts.</p>}
      {slot && (
        <div className="challenge-panel" role="region" aria-label={`${noun} ${slot.slot}`}>
          <h4 className="section-subtitle">{noun} {slot.slot}: {money(slot.amountCents)}</h4>
          {slot.entries.length > 0 && (
            <>
              <p className="small">
                {slot.entry ? `Done on ${date(slot.entry.date)}` : `${money(slot.fundedCents)} in so far, ${money(left)} to go`}
                {slot.entries.length > 1 ? ` (${slot.entries.map((e) => `${money(e.amountCents)} on ${date(e.date)}`).join(', ')})` : ''}
                {slot.entries.some((e) => e.contributionId) ? ', with contributions recorded' : ''}.
              </p>
              <div className="row wrap">
                <Button size="sm" variant="ghost" onClick={() => void undo()}>{slot.entries.length > 1 ? 'Take back the last amount' : `Undo this ${noun.toLowerCase()}`}</Button>
                {slot.entries.length > 1 && <Button size="sm" variant="ghost" onClick={() => void reopen()}>Reopen ({slot.entries.length} amounts)</Button>}
              </div>
            </>
          )}
          {slot.entry ? null : ch.status !== 'active' ? <p className="small muted">Resume the challenge to record this.</p> : (
            <>
              <p className="small muted">Selecting it does not record anything. Fill it all at once, or put in part now and the rest later:</p>
              <div className="form-grid">
                <MoneyInput label="Amount" value={part} onChange={(_, c) => setPart(c)} help={`Leave blank for the ${slot.fundedCents > 0 ? 'rest' : 'full amount'}: ${money(left)}.`} />
                <DateInput label="Date" required value={when} onChange={setWhen} />
                {goal && <SegmentedControl label="How" value={how} onChange={setHow} options={[{ value: 'assigned', label: 'Already in savings' }, { value: 'transfer', label: 'I moved it' }]} />}
                {goal && how === 'transfer' && <Select label="Moved from" required value={accountId} onChange={setAccountId} placeholder="Choose an account" options={accounts.map((a) => ({ value: a.account.id, label: a.account.name }))} />}
              </div>
              <div className="row wrap">
                {goal && <Button size="sm" variant="primary" icon="plus" onClick={() => void run(true)}>Record {money(part && part > 0 ? Math.min(part, left) : left)} for {goal.name}</Button>}
                <Button size="sm" icon="check" onClick={() => void run(false)}>{part && part > 0 && part < left ? 'Add without recording money' : `Mark done${goal ? ' without recording money' : ''}`}</Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function RoundUps({ view: c, data }: { view: ChallengeView; data: FinanceData }) {
  const { money } = useSettings();
  const { notify } = useToast();
  const undoToast = useUndoToast();
  const ch = c.challenge;
  const goal = data.goals.find((g) => g.id === ch.goalId);
  const candidates = roundUpCandidates(data, ch);
  const total = sumCents(candidates.map((x) => x.roundUpCents));
  const record = async () => {
    try {
      const res = await completeChallengeSlot({ challengeId: ch.id, slot: null, date: todayISO(), amountCents: total, record: true, transactionIds: candidates.map((x) => x.transaction.id) });
      undoToast(`${money(total)} in round-ups recorded${goal ? ` for ${goal.name}` : ''}.`, res);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That could not be saved.', { tone: 'danger' });
    }
  };
  if (candidates.length === 0) return <p className="small muted">No new purchases to round up since the last batch.</p>;
  return (
    <div className="stack">
      <p>{candidates.length} {candidates.length === 1 ? 'purchase' : 'purchases'} since {ch.startDate} round up to <strong>{money(total)}</strong> (to the next {money(ch.roundToCents ?? 100)}).</p>
      {ch.status === 'active' ? <Button size="sm" variant="primary" icon="plus" onClick={() => void record()}>Record {money(total)}{goal ? ` for ${goal.name}` : ''}</Button> : <p className="small muted">Resume the challenge to record round-ups.</p>}
      <p className="small muted">Recording only notes the amount you set aside{goal ? ` and adds it to ${goal.name}` : ''}. Each purchase is rounded up once.</p>
    </div>
  );
}

function NewChallengeDialog({ open, data, onClose }: { open: boolean; data: FinanceData; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Start a challenge" description="Pick a starting point, then change any number to suit you." size="lg">
      {open && <NewChallengeForm data={data} onDone={onClose} />}
    </Modal>
  );
}

function NewChallengeForm({ data, onDone }: { data: FinanceData; onDone: () => void }) {
  const { money } = useSettings();
  const undoToast = useUndoToast();
  const [presetId, setPresetId] = useState('env100');
  const preset = CHALLENGE_PRESETS.find((p) => p.id === presetId)!;
  const [name, setName] = useState(preset.name);
  const [slots, setSlots] = useState(String(preset.slotCount));
  const [start, setStart] = useState(centsToDecimalString(preset.startCents));
  const [inc, setInc] = useState(centsToDecimalString(preset.incrementCents));
  const [frequency, setFrequency] = useState<SavingsChallenge['frequency']>(preset.frequency);
  const [roundTo, setRoundTo] = useState(centsToDecimalString(preset.roundToCents ?? 100));
  const [goalId, setGoalId] = useState('');
  const [startDate, setStartDate] = useState(todayISO());
  const [error, setError] = useState<string | null>(null);
  const pick = (id: string) => {
    const p = CHALLENGE_PRESETS.find((x) => x.id === id)!;
    setPresetId(id); setName(p.name); setSlots(String(p.slotCount)); setStart(centsToDecimalString(p.startCents)); setInc(centsToDecimalString(p.incrementCents)); setFrequency(p.frequency);
    setRoundTo(centsToDecimalString(p.roundToCents ?? 100));
  };
  const n = Number.parseInt(slots, 10) || 0;
  const startCents = parseMoney(start) ?? 0;
  const incCents = parseMoney(inc) ?? 0;
  const total = challengeTotal({ slotCount: n, startCents, incrementCents: incCents });
  const save = async () => {
    setError(null);
    try {
      const res = await createChallenge({ name, kind: preset.kind, goalId: goalId || null, startDate, frequency, slotCount: n, startCents, incrementCents: incCents, roundToCents: parseMoney(roundTo) });
      undoToast(`${res.challenge.name} started.`, res);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  };
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
      {error && <Notice tone="danger" title="Not started">{error}</Notice>}
      <Select label="Challenge" value={presetId} onChange={pick} options={CHALLENGE_PRESETS.map((p) => ({ value: p.id, label: p.name }))} help={preset.hint} />
      <div className="form-grid">
        <TextInput label="Name" required value={name} onChange={setName} />
        <Select label="Saves into" value={goalId} onChange={setGoalId} placeholder="No goal (track progress only)" options={data.goals.filter((g) => !g.archived).map((g) => ({ value: g.id, label: g.name }))} />
        <DateInput label="Start date" required value={startDate} onChange={setStartDate} />
        {preset.kind === 'round_up' ? (
          <MoneyInput label="Round each purchase up to" required value={roundTo} onChange={setRoundTo} help="1.00 rounds $4.30 up to $5.00 and saves $0.70." />
        ) : (
          <>
            <TextInput label={`Number of ${SLOT_NOUN[preset.kind].toLowerCase()}s`} required value={slots} onChange={setSlots} inputMode="numeric" />
            <MoneyInput label="Starting amount" required value={start} onChange={setStart} />
            <MoneyInput label="Increase each time" value={inc} onChange={setInc} help="0 keeps every amount the same." />
            <Select label="How often" value={frequency} onChange={(v) => setFrequency(v as SavingsChallenge['frequency'])} options={[{ value: 'any', label: 'Whenever you like' }, { value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'biweekly', label: 'Every two weeks' }, { value: 'monthly', label: 'Monthly' }]} />
          </>
        )}
      </div>
      {preset.kind !== 'round_up' && n > 0 && startCents > 0 && (
        <p>{n} {SLOT_NOUN[preset.kind].toLowerCase()}s from {money(startCents)} to {money(startCents + incCents * (n - 1))}: <strong>{money(total)}</strong> in all.</p>
      )}
      <div className="row wrap">
        <Button type="submit" variant="primary">Start</Button>
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}
