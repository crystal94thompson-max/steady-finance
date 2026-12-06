import { useState } from 'react';
import { Button } from '../../components/Button';
import { Amount, Notice, StatusBadge } from '../../components/display';
import { DateInput, MoneyInput, Select, TextInput } from '../../components/fields';
import type { AllocationGroup } from '../../db/types';
import { GROUP_LABELS, GROUP_ORDER, type SuggestionLine } from '../../finance/allocations';
import type { FinanceData } from '../../finance/data';
import type { PaycheckView } from '../../finance/income';
import { receivePaycheck, saveAllocations } from '../../finance/paycheckActions';
import { DuplicateError } from '../../finance/actions';
import { centsToDecimalString, parseMoney, sumCents } from '../../lib/money';
import { today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { accountOptions } from '../spending/spendingUi';
import { targetOptions, useUndoToast } from './paycheckUi';

/**
 * Review suggested amounts before anything is saved. Each line can be unticked or changed.
 * Approving saves reservations only: no money moves.
 */
export function SuggestionReview({ paycheck, lines, availableCents, shortfallCents, onDone, approveLabel = 'Set aside the ticked amounts', empty, notInTemplate }: {
  paycheck: PaycheckView;
  lines: SuggestionLine[];
  availableCents: number;
  shortfallCents?: number;
  onDone?: () => void;
  approveLabel?: string;
  empty?: string;
  notInTemplate?: SuggestionLine[];
}) {
  const { money, date } = useSettings();
  const undoToast = useUndoToast();
  const [ticked, setTicked] = useState<Record<string, boolean>>(() => Object.fromEntries(lines.map((l) => [l.id, l.amountCents > 0])));
  const [amounts, setAmounts] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.id, centsToDecimalString(l.amountCents)])));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const chosen = lines.filter((l) => ticked[l.id]).map((l) => ({ ...l, amountCents: parseMoney(amounts[l.id]) ?? 0 }));
  const total = sumCents(chosen.map((l) => l.amountCents));
  const left = availableCents - total;

  if (!lines.length) return <p className="muted small">{empty ?? 'Nothing to suggest here right now.'}</p>;

  const approve = async () => {
    setSaving(true);
    setError(null);
    try {
      if (chosen.some((l) => parseMoney(amounts[l.id]) === null)) throw new Error('Enter each ticked amount as a number, like 140.00.');
      const { undo, count } = await saveAllocations(paycheck.key, chosen, 'suggested');
      undoToast(`Set aside ${count} ${count === 1 ? 'amount' : 'amounts'}${paycheck.isProjected ? ' (planned until the paycheck arrives)' : ''}.`, undo);
      onDone?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const groups = GROUP_ORDER.filter((g) => lines.some((l) => l.group === g));
  return (
    <div className="stack">
      {groups.map((g) => (
        <fieldset key={g} className="suggest-group">
          <legend className="section-subtitle">{GROUP_LABELS[g]}</legend>
          <ul className="suggest-list">
            {lines.filter((l) => l.group === g).map((l) => (
              <li key={l.id} className={`suggest-line${ticked[l.id] ? '' : ' is-off'}`}>
                <label className="checkbox-row">
                  <input type="checkbox" checked={Boolean(ticked[l.id])} onChange={(e) => setTicked((t) => ({ ...t, [l.id]: e.target.checked }))} />
                  <span>{l.label}</span>
                </label>
                <span className="suggest-meta small muted">
                  {l.reason}{l.dueDate ? ` · due ${date(l.dueDate)}` : ''}
                  {l.must && <> · <StatusBadge tone="neutral">Needed</StatusBadge></>}
                  {l.reduced && <> · less than the {money(l.needCents)} it needs</>}
                  {l.createEnvelope && <> · creates a {l.label} envelope</>}
                </span>
                <MoneyInput label={`Amount for ${l.label}`} value={amounts[l.id] ?? ''} onChange={(raw) => setAmounts((a) => ({ ...a, [l.id]: raw }))} showOptional={false} />
              </li>
            ))}
          </ul>
        </fieldset>
      ))}
      {notInTemplate && notInTemplate.length > 0 && (
        <Notice tone="info" title="Due soon but not in this template">
          {notInTemplate.map((l) => `${l.label} (${money(l.needCents)})`).join(', ')}. Add them here or with “Suggest a plan”.
        </Notice>
      )}
      <dl className="zb-totals" aria-live="polite">
        <div><dt>{paycheck.isProjected ? 'Expected to assign (not here yet)' : 'Not assigned yet'}</dt><dd><Amount cents={availableCents} /></dd></div>
        <div><dt>Ticked</dt><dd><Amount cents={total} /></dd></div>
        <div><dt>{left >= 0 ? 'Left after this' : 'More than this paycheck'}</dt><dd><Amount cents={Math.abs(left)} /></dd></div>
      </dl>
      {(shortfallCents ?? 0) > 0 && (
        <Notice tone="warning" title={`This paycheck is ${money(shortfallCents!)} short of what is needed`}>
          Bills, debt payments and essentials are shown in full so nothing is quietly left out. You could move money from an envelope, use your buffer, or plan part of it from the next paycheck.
        </Notice>
      )}
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions">
        <Button variant="primary" icon="check" busy={saving} disabled={!chosen.length} onClick={() => void approve()}>{approveLabel}</Button>
      </div>
      <p className="muted small">This only sets money aside in Steady. No money is moved between your accounts.</p>
    </div>
  );
}

/** Confirm a paycheck arrived: logs it as income once (or links the entry already logged). */
export function ReceiveForm({ paycheck, data, onDone }: { paycheck: PaycheckView; data: FinanceData; onDone?: () => void }) {
  const undoToast = useUndoToast();
  const [when, setWhen] = useState(paycheck.expectedDate <= todayISO() ? paycheck.expectedDate : todayISO());
  const [amount, setAmount] = useState(centsToDecimalString(paycheck.expectedCents));
  const [accountId, setAccountId] = useState(paycheck.accountId ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const cents = parseMoney(amount);
      if (!cents) throw new Error('Enter the amount that arrived.');
      const { undo, linkedExisting } = await receivePaycheck({ key: paycheck.key, date: when, amountCents: cents, accountId: accountId || null });
      undoToast(linkedExisting ? 'This paycheck was already logged, so it is linked rather than added again.' : 'Paycheck received and logged.', undo);
      onDone?.();
    } catch (e) {
      setError(e instanceof DuplicateError || e instanceof Error ? e.message : 'That could not be saved.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="form-grid">
        <MoneyInput label="Amount that arrived" required value={amount} onChange={setAmount} help={`Expected: ${centsToDecimalString(paycheck.expectedCents)}. Use what really landed.`} />
        <DateInput label="Date it arrived" required value={when} onChange={setWhen} />
        <Select label="Deposited to" value={accountId} onChange={setAccountId} options={accountOptions(data.accounts, accountId)} placeholder="An account I do not track" />
      </div>
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions"><Button variant="primary" type="submit" icon="check" busy={saving}>It arrived</Button></div>
    </form>
  );
}

/** Set aside an amount by hand: for a bill, debt, envelope, goal, or anything else. */
export function AllocationForm({ paycheck, data, onDone }: { paycheck: PaycheckView; data: FinanceData; onDone?: () => void }) {
  const undoToast = useUndoToast();
  const options = targetOptions(data);
  const [target, setTarget] = useState('');
  const [label, setLabel] = useState('');
  const [group, setGroup] = useState<AllocationGroup>('other');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const chosen = options.find((o) => o.value === target);
  const save = async () => {
    setError(null);
    try {
      const cents = parseMoney(amount);
      if (!cents || cents <= 0) throw new Error('Enter an amount greater than zero.');
      const name = chosen ? chosen.label.replace(/^[^:]+: /, '') : label.trim();
      if (!name) throw new Error('Choose what it is for, or give it a name.');
      const { undo } = await saveAllocations(paycheck.key, [{ group: chosen?.group ?? group, targetType: chosen?.targetType ?? 'none', targetId: chosen?.targetId ?? null, label: name, amountCents: cents }], 'manual');
      undoToast(`Set aside ${centsToDecimalString(cents)} for ${name}.`, undo);
      setAmount('');
      setLabel('');
      setTarget('');
      onDone?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  };
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="form-grid">
        <Select label="For" value={target} onChange={setTarget} options={options.map((o) => ({ value: o.value, label: o.label }))} placeholder="Something else (type a name)" />
        {!chosen && <TextInput label="Name" value={label} onChange={setLabel} placeholder="e.g. Birthday gift" />}
        {!chosen && <Select label="Group" value={group} onChange={(v) => setGroup(v as AllocationGroup)} options={GROUP_ORDER.map((g) => ({ value: g, label: GROUP_LABELS[g] }))} />}
        <MoneyInput label="Amount" required value={amount} onChange={setAmount} />
      </div>
      {chosen?.targetType === 'bill' && <p className="muted small">For a bill’s next due date, “Split bills” plans it by due date. An amount here is set aside for the bill in general.</p>}
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions"><Button type="submit" icon="plus">Set aside</Button></div>
    </form>
  );
}
