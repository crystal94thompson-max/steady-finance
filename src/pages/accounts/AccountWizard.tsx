import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/display';
import { DateInput, MoneyInput, Select, TextInput, Toggle } from '../../components/fields';
import { Icon, type IconName } from '../../components/Icon';
import { Modal } from '../../components/Modal';
import type { Account, AccountPurpose, AccountType } from '../../db/types';
import { useRecords } from '../../hooks/useRecords';
import { ACCOUNT_TYPES, ACCOUNT_TYPE_ORDER, FAMILY_LABELS, FAMILY_ORDER, PURPOSE_LABELS, typeInfo } from '../../finance/accountTypes';
import { saveWizardAccount } from '../../finance/accounts';
import { isLiabilityAccount } from '../../finance/accountTypes';
import { today } from '../../lib/dates';
import { centsToDecimalString, formatBps, parseMoney, parsePercentToBps } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';

/**
 * Guided account setup. One question per screen, a sensible answer already filled in,
 * every optional step skippable, and "Save and finish later" on every screen after the name.
 */

type StepId = 'type' | 'name' | 'institution' | 'balance' | 'details' | 'purpose' | 'review';

interface Draft {
  type: AccountType;
  customIsLiability: boolean;
  name: string;
  institution: string;
  balance: string;
  balanceLater: boolean;
  openingDate: string;
  creditLimit: string;
  minimumPayment: string;
  paymentDueDate: string;
  apr: string;
  purpose: AccountPurpose;
  goalId: string;
  excludeFromAvailable: boolean;
}

function draftFrom(account: Account | null | undefined): Draft {
  const type = account?.type ?? 'checking';
  return {
    type,
    customIsLiability: Boolean(account?.customIsLiability),
    name: account?.name ?? '',
    institution: account?.institution ?? '',
    balance: account?.openingBalanceCents != null ? centsToDecimalString(account.openingBalanceCents) : '',
    balanceLater: false,
    openingDate: account?.openingDate ?? today(),
    creditLimit: account?.creditLimitCents != null ? centsToDecimalString(account.creditLimitCents) : '',
    minimumPayment: account?.minimumPaymentCents != null ? centsToDecimalString(account.minimumPaymentCents) : '',
    paymentDueDate: account?.paymentDueDate ?? '',
    apr: account?.aprBps != null ? String(account.aprBps / 100) : '',
    purpose: account?.purpose ?? typeInfo(type).purpose,
    goalId: account?.goalId ?? '',
    excludeFromAvailable: Boolean(account?.excludeFromAvailable),
  };
}

function hasDetailStep(type: AccountType): boolean {
  const f = typeInfo(type).fields;
  return f.includes('creditLimitCents') || f.includes('minimumPaymentCents') || f.includes('paymentDueDate') || f.includes('aprBps');
}

export function stepsFor(type: AccountType): StepId[] {
  const steps: StepId[] = ['type', 'name'];
  if (typeInfo(type).fields.includes('institution')) steps.push('institution');
  steps.push('balance');
  if (hasDetailStep(type)) steps.push('details');
  steps.push('purpose', 'review');
  return steps;
}

const QUESTION: Record<StepId, string> = {
  type: 'What kind of account is it?',
  name: 'What do you call this account?',
  institution: 'Which bank or provider is it with?',
  balance: 'What is the balance today?',
  details: 'A few details for this account',
  purpose: 'What is this account mainly for?',
  review: 'Check and save',
};

export function AccountWizard({ open, onClose, resume }: { open: boolean; onClose: () => void; resume?: Account | null }) {
  return (
    <Modal open={open} onClose={onClose} title={resume ? `Finish setting up ${resume.name}` : 'Add an account'} description="One question at a time. You can save and finish later at any point." size="md">
      {open && <WizardBody key={resume?.id ?? 'new'} resume={resume} onDone={onClose} />}
    </Modal>
  );
}

function WizardBody({ resume, onDone }: { resume?: Account | null; onDone: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => draftFrom(resume));
  const steps = useMemo(() => stepsFor(draft.type), [draft.type]);
  // A resumed account starts at its first unanswered question.
  const [stepIndex, setStepIndex] = useState(() => {
    if (!resume) return 0;
    const s = stepsFor(resume.type);
    return resume.openingBalanceCents == null ? s.indexOf('balance') : s.indexOf('review');
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const headingId = useId();
  const { notify } = useToast();
  const goals = (useRecords('goals', { includeArchived: false }) ?? []).filter((g) => !g.archived);

  const step = steps[Math.min(stepIndex, steps.length - 1)];
  const info = typeInfo(draft.type);
  const owes = isLiabilityAccount({ type: draft.type, customIsLiability: draft.customIsLiability });
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setError(null);
  };

  useEffect(() => {
    // Move focus to the question so screen readers announce it and keyboard users start there.
    bodyRef.current?.querySelector<HTMLElement>('h3')?.focus();
  }, [step]);

  /** Returns an error message for the current step, if any. */
  const check = (id: StepId): string | null => {
    if (id === 'name' && !draft.name.trim()) return 'Give the account a name you will recognise, like “Everyday checking”.';
    if (id === 'balance' && !draft.balanceLater) {
      if (draft.balance.trim() === '') return 'Enter the balance, or choose “I’ll add it later”.';
      if (parseMoney(draft.balance) === null) return 'Enter an amount like 1250 or 1,250.50.';
    }
    if (id === 'details') {
      for (const [label, raw] of [['Credit limit', draft.creditLimit], ['Minimum payment', draft.minimumPayment]] as const) {
        if (raw.trim() && (parseMoney(raw) === null || parseMoney(raw)! < 0)) return `${label}: enter a positive amount, or leave it blank.`;
      }
      if (draft.apr.trim() && parsePercentToBps(draft.apr) === null) return 'Interest rate: enter a percentage like 19.99, or leave it blank.';
    }
    if (id === 'purpose' && draft.purpose === 'goal' && !draft.goalId) return 'Choose the goal, or pick a different purpose.';
    return null;
  };

  const toInput = (): Record<string, unknown> => {
    const fields = info.fields;
    const money = (raw: string) => (raw.trim() ? parseMoney(raw) : null);
    return {
      name: draft.name.trim() || info.label,
      type: draft.type,
      customIsLiability: draft.type === 'custom' ? draft.customIsLiability : false,
      institution: fields.includes('institution') ? draft.institution.trim() : '',
      openingBalanceCents: draft.balanceLater ? null : money(draft.balance),
      openingDate: draft.openingDate || today(),
      creditLimitCents: fields.includes('creditLimitCents') ? money(draft.creditLimit) : null,
      minimumPaymentCents: fields.includes('minimumPaymentCents') ? money(draft.minimumPayment) : null,
      paymentDueDate: fields.includes('paymentDueDate') && draft.paymentDueDate ? draft.paymentDueDate : null,
      aprBps: fields.includes('aprBps') && draft.apr.trim() ? parsePercentToBps(draft.apr) : null,
      purpose: draft.purpose,
      goalId: draft.purpose === 'goal' ? draft.goalId || null : null,
      excludeFromAvailable: fields.includes('excludeFromAvailable') ? draft.excludeFromAvailable : false,
      includeInNetWorth: resume?.includeInNetWorth ?? true,
      icon: resume?.icon ?? info.icon,
      color: resume?.color ?? info.color,
      notes: resume?.notes ?? '',
    };
  };

  const save = async (finished: boolean) => {
    const problem = finished ? steps.map(check).find(Boolean) : !draft.name.trim() ? check('name') : null;
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    try {
      const account = await saveWizardAccount(toInput(), { existingId: resume?.id, finished });
      notify(account.draft ? `Saved ${account.name}. It is marked “Finish setup” so you can come back to it.` : `${account.name} is set up.`);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong while saving. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const next = () => {
    const problem = check(step);
    if (problem) return setError(problem);
    setError(null);
    setStepIndex((i) => Math.min(i + 1, steps.length - 1));
  };
  const back = () => {
    setError(null);
    setStepIndex((i) => Math.max(0, i - 1));
  };
  const skip = () => {
    if (step === 'institution') set('institution', '');
    if (step === 'details') setDraft((d) => ({ ...d, creditLimit: '', minimumPayment: '', paymentDueDate: '', apr: '' }));
    setError(null);
    setStepIndex((i) => i + 1);
  };

  const skippable = step === 'institution' || step === 'details';
  const position = stepIndex + 1;

  return (
    <div className="wizard" ref={bodyRef}>
      <div className="wizard-progress">
        <span className="small muted">Step {position} of {steps.length}</span>
        <div className="progress" role="progressbar" aria-label="Setup progress" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={position} aria-valuetext={`Step ${position} of ${steps.length}`}>
          <div className="progress-fill progress-sage" style={{ width: `${(position / steps.length) * 100}%` }} />
        </div>
      </div>

      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (step === 'review') void save(true);
          else next();
        }}
        aria-labelledby={headingId}
      >
        <h3 id={headingId} className="wizard-question" tabIndex={-1}>{step === 'balance' && owes ? 'How much do you owe today?' : QUESTION[step]}</h3>

        {step === 'type' && <TypeStep value={draft.type} onChange={(type) => setDraft((d) => ({ ...d, type, purpose: typeInfo(type).purpose, name: d.name }))} customIsLiability={draft.customIsLiability} onCustomLiability={(v) => set('customIsLiability', v)} />}

        {step === 'name' && (
          <TextInput label="Account nickname" required value={draft.name} placeholder={`e.g. ${info.label === 'Checking' ? 'Everyday checking' : info.label}`} onChange={(v) => set('name', v)} help="Any name that helps you recognise it. No account numbers needed." />
        )}

        {step === 'institution' && (
          <TextInput label="Bank or provider" value={draft.institution} placeholder="e.g. Community Credit Union" onChange={(v) => set('institution', v)} help="Only the name, for your reference. Steady never asks for bank logins." />
        )}

        {step === 'balance' && (
          <div className="stack">
            {!draft.balanceLater && (
              <MoneyInput
                label={owes ? 'Amount owed' : 'Balance'}
                required
                value={draft.balance}
                onChange={(raw) => set('balance', raw)}
                help={owes ? 'The balance shown by the lender. Enter it as a positive number.' : 'The balance your bank shows today. A rough number is fine; you can correct it later.'}
              />
            )}
            {!draft.balanceLater && (
              <details className="wizard-more">
                <summary>Use a different date</summary>
                <DateInput label="Balance on" value={draft.openingDate} onChange={(v) => set('openingDate', v || today())} help="Entries dated on or after this day will change the balance." />
              </details>
            )}
            <Toggle label="I’ll add it later" checked={draft.balanceLater} onChange={(v) => set('balanceLater', v)} help="The account will be saved and marked “Finish setup”. Totals that need it will say so." />
          </div>
        )}

        {step === 'details' && (
          <div className="stack">
            <p className="muted small">All optional. Skip anything you do not know.</p>
            <div className="form-grid">
              {info.fields.includes('creditLimitCents') && <MoneyInput label="Credit limit" value={draft.creditLimit} onChange={(raw) => set('creditLimit', raw)} />}
              {info.fields.includes('minimumPaymentCents') && <MoneyInput label="Minimum payment" value={draft.minimumPayment} onChange={(raw) => set('minimumPayment', raw)} />}
              {info.fields.includes('paymentDueDate') && <DateInput label="Next payment due" value={draft.paymentDueDate} onChange={(v) => set('paymentDueDate', v)} />}
              {info.fields.includes('aprBps') && <TextInput label={owes ? 'Interest rate (APR %)' : 'Interest rate (APY %)'} inputMode="decimal" value={draft.apr} onChange={(v) => set('apr', v)} />}
            </div>
          </div>
        )}

        {step === 'purpose' && (
          <div className="stack">
            <ChoiceList
              name="purpose"
              legend="Purpose"
              value={draft.purpose}
              onChange={(v) => set('purpose', v as AccountPurpose)}
              options={(Object.keys(PURPOSE_LABELS) as AccountPurpose[]).map((p) => ({ value: p, label: PURPOSE_LABELS[p] }))}
            />
            {draft.purpose === 'goal' && (
              <Select label="Which goal?" required value={draft.goalId} placeholder="Choose a goal" options={goals.map((g) => ({ value: g.id, label: g.name }))} onChange={(v) => set('goalId', v)} help={goals.length === 0 ? 'No goals yet. Pick another purpose for now, or add a goal on the Savings page first.' : undefined} />
            )}
            {info.fields.includes('excludeFromAvailable') && (
              <Toggle label="Leave out of “available to spend”" checked={draft.excludeFromAvailable} onChange={(v) => set('excludeFromAvailable', v)} help="Turn on if this money is set aside, for example only for bills." />
            )}
          </div>
        )}

        {step === 'review' && <Review draft={draft} owes={owes} goals={goals} onEdit={(id) => setStepIndex(steps.indexOf(id))} />}

        {error && <Notice tone="warning" title="One thing to check">{error}</Notice>}

        <div className="wizard-actions">
          <div className="row">
            {stepIndex > 0 && <Button icon="chevronLeft" onClick={back}>Back</Button>}
          </div>
          <div className="row">
            {stepIndex >= 1 && step !== 'review' && (
              <Button variant="ghost" onClick={() => void save(false)} busy={saving}>Save and finish later</Button>
            )}
            {skippable && <Button variant="ghost" onClick={skip}>Skip</Button>}
            <Button variant="primary" type="submit" busy={saving} icon={step === 'review' ? 'check' : 'chevronRight'}>{step === 'review' ? 'Save account' : 'Next'}</Button>
          </div>
        </div>
      </form>
    </div>
  );
}

function TypeStep({ value, onChange, customIsLiability, onCustomLiability }: { value: AccountType; onChange: (t: AccountType) => void; customIsLiability: boolean; onCustomLiability: (v: boolean) => void }) {
  const name = useId();
  return (
    <div className="stack">
      {FAMILY_ORDER.map((family) => {
        const types = ACCOUNT_TYPE_ORDER.filter((t) => ACCOUNT_TYPES[t].family === family);
        return (
          <fieldset key={family} className="type-family">
            <legend className="small muted">{FAMILY_LABELS[family]}</legend>
            <div className="type-grid">
              {types.map((t) => (
                <label key={t} className={`type-option ${value === t ? 'is-selected' : ''}`}>
                  <input type="radio" name={name} value={t} checked={value === t} onChange={() => onChange(t)} />
                  <span className={`acct-tile acct-${ACCOUNT_TYPES[t].color}`} aria-hidden="true"><Icon name={ACCOUNT_TYPES[t].icon as IconName} size={18} /></span>
                  <span className="stack-xs">
                    <span className="type-label">{ACCOUNT_TYPES[t].label}</span>
                    <span className="small muted">{ACCOUNT_TYPES[t].description}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
      {value === 'custom' && <Toggle label="This is money I owe" checked={customIsLiability} onChange={onCustomLiability} help="Turn on for a debt, so its balance counts as owed." />}
    </div>
  );
}

function ChoiceList({ name, legend, value, options, onChange }: { name: string; legend: string; value: string; options: Array<{ value: string; label: string }>; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <fieldset className="purpose-list">
      <legend className="visually-hidden">{legend}</legend>
      {options.map((o) => (
        <label key={o.value} className={`purpose-choice ${value === o.value ? 'is-selected' : ''}`}>
          <input type="radio" name={`${name}-${id}`} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
          <span>{o.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

function Review({ draft, owes, goals, onEdit }: { draft: Draft; owes: boolean; goals: Array<{ id: string; name: string }>; onEdit: (step: StepId) => void }) {
  const { money, date } = useSettings();
  const info = typeInfo(draft.type);
  const rows: Array<{ label: string; value: ReactNode; step: StepId }> = [
    { label: 'Type', value: info.label + (draft.type === 'custom' && draft.customIsLiability ? ' (money owed)' : ''), step: 'type' },
    { label: 'Nickname', value: draft.name || info.label, step: 'name' },
  ];
  if (info.fields.includes('institution')) rows.push({ label: 'Bank or provider', value: draft.institution || 'Not added', step: 'institution' });
  rows.push({ label: owes ? 'Amount owed' : 'Balance', value: draft.balanceLater ? 'Add later' : `${money(parseMoney(draft.balance))} on ${date(draft.openingDate)}`, step: 'balance' });
  if (hasDetailStep(draft.type)) {
    const parts = [
      draft.creditLimit && `limit ${money(parseMoney(draft.creditLimit))}`,
      draft.minimumPayment && `minimum ${money(parseMoney(draft.minimumPayment))}`,
      draft.paymentDueDate && `due ${date(draft.paymentDueDate)}`,
      draft.apr && `${formatBps(parsePercentToBps(draft.apr))} interest`,
    ].filter(Boolean);
    rows.push({ label: 'Details', value: parts.length ? parts.join(', ') : 'None added', step: 'details' });
  }
  const goalName = goals.find((g) => g.id === draft.goalId)?.name;
  rows.push({ label: 'Purpose', value: PURPOSE_LABELS[draft.purpose] + (goalName ? `: ${goalName}` : '') + (draft.excludeFromAvailable ? ' · left out of available to spend' : ''), step: 'purpose' });
  return (
    <dl className="review-list">
      {rows.map((r) => (
        <div key={r.label} className="review-row">
          <dt className="small muted">{r.label}</dt>
          <dd>{r.value}</dd>
          <Button size="sm" variant="ghost" onClick={() => onEdit(r.step)} aria-label={`Change ${r.label.toLowerCase()}`}>Change</Button>
        </div>
      ))}
    </dl>
  );
}
