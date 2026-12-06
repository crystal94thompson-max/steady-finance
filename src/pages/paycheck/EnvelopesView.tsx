import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, EmptyState, Notice, ProgressBar, StatusBadge } from '../../components/display';
import { DateInput, MoneyInput, Select, TextInput, Toggle } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { ENVELOPE_PURPOSE_OPTIONS, ENVELOPE_TARGET_OPTIONS } from '../../db/entities';
import type { Envelope, EnvelopePurpose } from '../../db/types';
import { envelopeStatuses, type EnvelopeStatus } from '../../finance/allocations';
import type { FinanceData } from '../../finance/data';
import { addSuggestedEnvelopes, archiveEnvelope, moveEnvelopeMoney, saveEnvelope } from '../../finance/paycheckActions';
import { today as todayISO } from '../../lib/dates';
import { centsToDecimalString, parseMoney } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { accountOptions } from '../spending/spendingUi';
import { accountName, useUndoToast } from './paycheckUi';

const TARGET_PER_TEXT: Record<Envelope['targetPer'], string> = { paycheck: 'each paycheck', month: 'each month', total: 'in total' };

/**
 * Virtual envelopes: money from paychecks given a purpose. They are views over allocations and
 * spending, so they never add to account balances or create entries.
 */
export function EnvelopesView({ data }: { data: FinanceData }) {
  const { money, date } = useSettings();
  const { notify } = useToast();
  const [editing, setEditing] = useState<Envelope | 'new' | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const today = todayISO();
  const statuses = envelopeStatuses(data, today);
  const history = data.allocationAdjustments.filter((a) => !a.archived).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const names = new Map(data.envelopes.map((e) => [e.id, e.name]));

  return (
    <section className="stack" aria-labelledby="envelopes-heading">
      <div className="row wrap between">
        <h2 id="envelopes-heading" className="section-title">Envelopes</h2>
        <div className="row wrap">
          <Button icon="plus" variant="primary" onClick={() => setEditing('new')}>Add envelope</Button>
          {statuses.length > 1 && <Button icon="transfer" onClick={() => setMoving(statuses.find((s) => s.remainingCents > 0)?.envelope.id ?? statuses[0].envelope.id)}>Move money</Button>}
        </div>
      </div>
      <p className="muted small">An envelope is a label on money you already have. It is not a separate account, and nothing here changes your balances.</p>
      {statuses.length === 0 ? (
        <Card>
          <EmptyState icon="wallet" title="No envelopes yet" action={<Button onClick={() => void addSuggestedEnvelopes(today).then((n) => notify(n ? `Added ${n} envelopes. Set a target for the ones you want to use.` : 'You already have those envelopes.'))}>Add suggested envelopes</Button>}>
            Envelopes hold money for groceries, transport, personal spending, extra debt payments or a buffer. Spending in their categories comes out of them.
          </EmptyState>
        </Card>
      ) : (
        <ul className="envelope-grid">
          {statuses.map((s) => <EnvelopeCard key={s.envelope.id} status={s} data={data} onEdit={() => setEditing(s.envelope)} onMove={() => setMoving(s.envelope.id)} />)}
        </ul>
      )}
      {statuses.length > 0 && statuses.length < 6 && (
        <p className="small"><Button size="sm" variant="ghost" onClick={() => void addSuggestedEnvelopes(today).then((n) => notify(n ? `Added ${n} envelopes.` : 'You already have all the suggested envelopes.'))}>Add the suggested envelopes I do not have</Button></p>
      )}
      <CollapsibleSection title="Moves between envelopes" storageId="envelope-history" defaultOpen={false} headingLevel={3} meta={String(history.length)}>
        {history.length === 0 ? <p className="muted small">Money you move between envelopes is listed here.</p> : (
          <ul className="adjust-list">
            {history.map((a) => (
              <li key={a.id}>
                <span>{date(a.date)}: {money(a.amountCents)} from {names.get(a.fromEnvelopeId ?? '') ?? 'unassigned'} to {names.get(a.toEnvelopeId ?? '') ?? 'unassigned'}</span>
                {a.reason && <span className="muted small"> · {a.reason}</span>}
              </li>
            ))}
          </ul>
        )}
      </CollapsibleSection>
      <EnvelopeDialog envelope={editing} data={data} onClose={() => setEditing(null)} />
      <MoveDialog fromId={moving} statuses={statuses} onClose={() => setMoving(null)} />
    </section>
  );
}

function EnvelopeCard({ status: s, data, onEdit, onMove }: { status: EnvelopeStatus; data: FinanceData; onEdit: () => void; onMove: () => void }) {
  const { money } = useSettings();
  const e = s.envelope;
  const account = accountName(data, e.accountId);
  const categories = e.categoryIds.map((id) => data.categories.find((c) => c.id === id)?.name).filter(Boolean);
  return (
    <li className="card envelope-card">
      <div className="budget-head">
        <h3 className="budget-name">{e.name}</h3>
        {e.essential && <StatusBadge tone="neutral">Essential</StatusBadge>}
      </div>
      <p className="envelope-remaining"><Amount cents={s.remainingCents} /> <span className="muted small">{s.remainingCents < 0 ? 'more spent than it held' : 'left'}</span></p>
      {s.progress !== null && (
        <>
          <ProgressBar value={s.progress} label={`${e.name}: ${Math.round(s.progress * 100)}% of its target funded`} tone={s.remainingCents < 0 ? 'blush' : 'sage'} />
          <p className="small">{money(s.fundedCents)} of {money(s.targetCents!)} {TARGET_PER_TEXT[e.targetPer]}</p>
        </>
      )}
      <dl className="envelope-facts small">
        <div><dt>Given</dt><dd><Amount cents={s.allocatedCents} /></dd></div>
        <div><dt>Spent</dt><dd><Amount cents={s.spentCents} /></dd></div>
        {(s.movedInCents > 0 || s.movedOutCents > 0) && <div><dt>Moved</dt><dd><Amount cents={s.movedInCents - s.movedOutCents} signDisplay="exceptZero" /></dd></div>}
        {s.plannedCents > 0 && <div><dt>Planned</dt><dd><Amount cents={s.plannedCents} /> <span className="muted">(not here yet)</span></dd></div>}
      </dl>
      <p className="muted small">
        {categories.length ? `Spending in ${categories.join(', ')}` : e.debtId ? 'Extra payments to its debt' : 'Not linked to spending'}
        {account ? ` · kept in ${account}` : ''}
      </p>
      <div className="row">
        <Button size="sm" variant="ghost" onClick={onEdit} aria-label={`Edit ${e.name}`}>Edit</Button>
        <Button size="sm" variant="ghost" onClick={onMove} aria-label={`Move money from ${e.name}`}>Move money</Button>
      </div>
    </li>
  );
}

function EnvelopeDialog({ envelope, data, onClose }: { envelope: Envelope | 'new' | null; data: FinanceData; onClose: () => void }) {
  const isNew = envelope === 'new';
  return (
    <Modal open={envelope !== null} onClose={onClose} title={isNew ? 'Add envelope' : envelope ? `Edit ${envelope.name}` : 'Envelope'}>
      {envelope && <EnvelopeForm key={isNew ? 'new' : envelope.id} envelope={isNew ? null : envelope} data={data} onDone={onClose} />}
    </Modal>
  );
}

function EnvelopeForm({ envelope, data, onDone }: { envelope: Envelope | null; data: FinanceData; onDone: () => void }) {
  const undoToast = useUndoToast();
  const { notify } = useToast();
  const today = todayISO();
  const [name, setName] = useState(envelope?.name ?? '');
  const [purpose, setPurpose] = useState<EnvelopePurpose>(envelope?.purpose ?? 'other');
  const [essential, setEssential] = useState(envelope?.essential ?? false);
  const [target, setTarget] = useState(envelope?.targetCents != null ? centsToDecimalString(envelope.targetCents) : '');
  const [targetPer, setTargetPer] = useState<Envelope['targetPer']>(envelope?.targetPer ?? 'month');
  const [categoryIds, setCategoryIds] = useState<string[]>(envelope?.categoryIds ?? []);
  const [debtId, setDebtId] = useState(envelope?.debtId ?? '');
  const [accountId, setAccountId] = useState(envelope?.accountId ?? '');
  const [startDate, setStartDate] = useState(envelope?.startDate ?? today);
  const [error, setError] = useState<string | null>(null);
  const takenBy = new Map<string, string>();
  for (const e of data.envelopes) if (!e.archived && e.id !== envelope?.id) for (const c of e.categoryIds) takenBy.set(c, e.name);
  const categories = data.categories.filter((c) => !c.archived && c.kind === 'expense' && !c.parentId);

  const save = async () => {
    setError(null);
    try {
      const targetCents = target.trim() ? parseMoney(target) : null;
      if (target.trim() && targetCents === null) throw new Error('Enter the target as an amount, like 400.00, or leave it blank.');
      const { undo } = await saveEnvelope({ id: envelope?.id, name, purpose, essential, targetCents, targetPer, categoryIds, debtId: debtId || null, accountId: accountId || null, startDate }, today);
      undoToast(envelope ? `Saved ${name.trim()}.` : `Added ${name.trim()}.`, undo);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  };
  const archive = async () => {
    try {
      const undo = await archiveEnvelope(envelope!.id, today);
      undoToast(`Put away ${envelope!.name}.`, undo);
      onDone();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That could not be done.');
    }
  };

  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="form-grid">
        <TextInput label="Name" required value={name} onChange={setName} placeholder="e.g. Groceries" />
        <Select label="What it is for" value={purpose} onChange={(v) => setPurpose(v as EnvelopePurpose)} options={ENVELOPE_PURPOSE_OPTIONS} />
        <MoneyInput label="Target" value={target} onChange={setTarget} help="Optional. How much you want in it." />
        <Select label="Target is for" value={targetPer} onChange={(v) => setTargetPer(v as Envelope['targetPer'])} options={ENVELOPE_TARGET_OPTIONS} />
        {purpose === 'extra_debt' && (
          <Select label="Debt it pays down" value={debtId} onChange={setDebtId} options={data.debts.filter((d) => !d.archived).map((d) => ({ value: d.id, label: d.name }))} placeholder="Any debt" />
        )}
        <Select label="Kept in account" value={accountId} onChange={setAccountId} options={accountOptions(data.accounts, accountId)} placeholder="Not set" help="For your information only." />
        <DateInput label="Counts spending from" value={startDate} onChange={setStartDate} />
      </div>
      <Toggle label="Essential" checked={essential} onChange={setEssential} help="Essential envelopes are funded before flexible spending." />
      {categories.length > 0 && (
        <fieldset className="category-picks">
          <legend className="field-label">Spending categories that come out of it</legend>
          <div className="category-pick-grid">
            {categories.map((c) => (
              <label key={c.id} className="checkbox-row">
                <input type="checkbox" checked={categoryIds.includes(c.id)} disabled={takenBy.has(c.id)}
                  onChange={(e) => setCategoryIds(e.target.checked ? [...categoryIds, c.id] : categoryIds.filter((x) => x !== c.id))} />
                <span>{c.name}{takenBy.has(c.id) && <span className="muted small"> (in {takenBy.get(c.id)})</span>}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions">
        {envelope && <Button variant="ghost" icon="archive" onClick={() => void archive()}>Put away</Button>}
        <Button type="submit" variant="primary">{envelope ? 'Save' : 'Add envelope'}</Button>
      </div>
    </form>
  );
}

function MoveDialog({ fromId, statuses, onClose }: { fromId: string | null; statuses: EnvelopeStatus[]; onClose: () => void }) {
  return (
    <Modal open={fromId !== null} onClose={onClose} title="Move money between envelopes" description="Only the labels change. Your account balances stay the same.">
      {fromId && <MoveForm key={fromId} fromId={fromId} statuses={statuses} onDone={onClose} />}
    </Modal>
  );
}

function MoveForm({ fromId, statuses, onDone }: { fromId: string; statuses: EnvelopeStatus[]; onDone: () => void }) {
  const { money } = useSettings();
  const undoToast = useUndoToast();
  const [from, setFrom] = useState(fromId);
  const [to, setTo] = useState(statuses.find((s) => s.envelope.id !== fromId)?.envelope.id ?? '');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const source = statuses.find((s) => s.envelope.id === from);
  const options = statuses.map((s) => ({ value: s.envelope.id, label: `${s.envelope.name} (${money(Math.max(0, s.remainingCents))} left)` }));
  const save = async () => {
    setError(null);
    try {
      const cents = parseMoney(amount);
      if (!cents || cents <= 0) throw new Error('Enter an amount greater than zero.');
      const today = todayISO();
      const undo = await moveEnvelopeMoney({ fromEnvelopeId: from, toEnvelopeId: to, amountCents: cents, reason, date: today, today });
      undoToast(`Moved ${money(cents)}.`, undo);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be moved.');
    }
  };
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="form-grid">
        <Select label="From" value={from} onChange={setFrom} options={options} />
        <Select label="To" value={to} onChange={setTo} options={options.filter((o) => o.value !== from)} placeholder="Choose an envelope" />
        <MoneyInput label="Amount" required value={amount} onChange={setAmount} help={source ? `Up to ${money(Math.max(0, source.remainingCents))}.` : undefined} />
        <TextInput label="Why" value={reason} onChange={setReason} placeholder="e.g. Groceries ran over" />
      </div>
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions"><Button type="submit" variant="primary" icon="transfer">Move</Button></div>
    </form>
  );
}
