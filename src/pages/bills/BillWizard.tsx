import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/display';
import { DateInput, MoneyInput, Select, TextInput, Toggle } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { createBill } from '../../finance/bills';
import { useFinanceData } from '../../hooks/useFinanceData';
import { today } from '../../lib/dates';
import { parseMoney } from '../../lib/money';
import { FREQUENCIES, FREQUENCY_LABELS, scheduleLabel, type CustomUnit, type Frequency } from '../../lib/recurrence';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';

/**
 * Optional guided bill setup: one short question per screen, sensible answers filled in,
 * and only the name, amount and date required. Everything else can be skipped.
 */

type StepId = 'name' | 'amount' | 'schedule' | 'payment' | 'paycheck' | 'review';
const STEPS: StepId[] = ['name', 'amount', 'schedule', 'payment', 'paycheck', 'review'];
const QUESTION: Record<StepId, string> = {
  name: 'What is the bill?',
  amount: 'How much is it usually?',
  schedule: 'When is it due?',
  payment: 'How do you pay it?',
  paycheck: 'Which paycheck covers it?',
  review: 'Check and save',
};

interface Draft {
  name: string; amount: string; variable: boolean; dueDate: string; frequency: Frequency; customEvery: string; customUnit: CustomUnit;
  autopay: boolean; accountId: string; incomeSourceId: string; paycheckSplit: string; essential: boolean;
}

export function BillWizard({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Add a bill" description="One question at a time. Only the name, amount and due date are needed." size="md">
      {open && <WizardBody onDone={onClose} />}
    </Modal>
  );
}

function WizardBody({ onDone }: { onDone: () => void }) {
  const data = useFinanceData();
  const { money } = useSettings();
  const { notify } = useToast();
  const [draft, setDraft] = useState<Draft>({
    name: '', amount: '', variable: false, dueDate: today(), frequency: 'monthly', customEvery: '6', customUnit: 'weeks',
    autopay: false, accountId: '', incomeSourceId: '', paycheckSplit: '1', essential: true,
  });
  const [index, setIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const headingId = useId();
  const step = STEPS[index];
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => { setDraft((d) => ({ ...d, [key]: value })); setError(null); };
  useEffect(() => { bodyRef.current?.querySelector<HTMLElement>('h3')?.focus(); }, [step]);

  const accounts = (data?.accounts ?? []).filter((a) => !a.archived);
  const incomes = (data?.incomeSources ?? []).filter((s) => !s.archived);

  const check = (id: StepId): string | null => {
    if (id === 'name' && !draft.name.trim()) return 'Give the bill a name, like “Rent” or “Phone”.';
    if (id === 'amount' && (parseMoney(draft.amount) === null || parseMoney(draft.amount)! <= 0)) return draft.variable ? 'Enter a typical amount, like 85.00. A rough guess is fine.' : 'Enter the amount, like 85.00.';
    if (id === 'schedule') {
      if (!draft.dueDate) return 'Choose the next date it is due.';
      if (draft.frequency === 'custom' && !(Number(draft.customEvery) >= 1)) return 'Enter how many days, weeks or months between payments.';
    }
    return null;
  };
  const next = () => { const p = check(step); if (p) return setError(p); setIndex((i) => Math.min(i + 1, STEPS.length - 1)); };
  const back = () => { setError(null); setIndex((i) => Math.max(0, i - 1)); };

  const save = async () => {
    const problem = STEPS.map(check).find(Boolean);
    if (problem) return setError(problem);
    setSaving(true);
    try {
      const bill = await createBill({
        name: draft.name.trim(), amountCents: parseMoney(draft.amount), isVariableAmount: draft.variable, dueDate: draft.dueDate, frequency: draft.frequency,
        customEvery: draft.frequency === 'custom' ? Number(draft.customEvery) : null, customUnit: draft.frequency === 'custom' ? draft.customUnit : null,
        autopay: draft.autopay, accountId: draft.accountId || null, incomeSourceId: draft.incomeSourceId || null, paycheckSplit: draft.incomeSourceId ? draft.paycheckSplit : null,
        isEssential: draft.essential, status: 'active', remindersEnabled: true, weekendRule: 'none', notes: '',
      });
      notify(`${bill.name} is set up. Its due dates are on the list.`);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const schedule = { frequency: draft.frequency, customEvery: Number(draft.customEvery) || 1, customUnit: draft.customUnit };
  return (
    <div className="wizard" ref={bodyRef}>
      <div className="wizard-progress">
        <span className="small muted">Step {index + 1} of {STEPS.length}</span>
        <div className="progress" role="progressbar" aria-label="Setup progress" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={index + 1} aria-valuetext={`Step ${index + 1} of ${STEPS.length}`}>
          <div className="progress-fill progress-sage" style={{ width: `${((index + 1) / STEPS.length) * 100}%` }} />
        </div>
      </div>
      <form className="stack" noValidate aria-labelledby={headingId} onSubmit={(e) => { e.preventDefault(); if (step === 'review') void save(); else next(); }}>
        <h3 id={headingId} className="wizard-question" tabIndex={-1}>{QUESTION[step]}</h3>
        {step === 'name' && <TextInput label="Bill name" required value={draft.name} onChange={(v) => set('name', v)} placeholder="e.g. Rent" />}
        {step === 'amount' && (
          <div className="stack">
            <MoneyInput label={draft.variable ? 'Typical amount' : 'Amount'} required value={draft.amount} onChange={(v) => set('amount', v)} />
            <Toggle label="The amount changes each time" checked={draft.variable} onChange={(v) => set('variable', v)} help="For bills like power or water. You can enter the real amount each time you pay." />
          </div>
        )}
        {step === 'schedule' && (
          <div className="form-grid">
            <DateInput label="Next due date" required value={draft.dueDate} onChange={(v) => set('dueDate', v)} />
            <Select label="How often" required value={draft.frequency} onChange={(v) => set('frequency', v as Frequency)} options={FREQUENCIES.map((f) => ({ value: f, label: FREQUENCY_LABELS[f] }))} />
            {draft.frequency === 'custom' && (
              <>
                <TextInput label="Every" inputMode="numeric" value={draft.customEvery} onChange={(v) => set('customEvery', v.replace(/\D/g, ''))} />
                <Select label="Unit" value={draft.customUnit} onChange={(v) => set('customUnit', v as CustomUnit)} options={[{ value: 'days', label: 'Days' }, { value: 'weeks', label: 'Weeks' }, { value: 'months', label: 'Months' }]} />
              </>
            )}
          </div>
        )}
        {step === 'payment' && (
          <div className="stack">
            <Select label="Paid from" value={draft.accountId} onChange={(v) => set('accountId', v)} options={accounts.map((a) => ({ value: a.id, label: a.name }))} placeholder="Choose later" help="The account the money leaves. Optional." />
            <Toggle label="Autopay is set up" checked={draft.autopay} onChange={(v) => set('autopay', v)} help="Steady still asks you to confirm each payment, because autopay can fail. It never pays anything itself." />
            <Toggle label="Essential (must be paid)" checked={draft.essential} onChange={(v) => set('essential', v)} />
          </div>
        )}
        {step === 'paycheck' && (
          <div className="stack">
            <Select label="Paid from paycheck" value={draft.incomeSourceId} onChange={(v) => set('incomeSourceId', v)} options={incomes.map((s) => ({ value: s.id, label: s.name }))} placeholder="Not assigned" help={incomes.length === 0 ? 'No income added yet. You can skip this and assign it later.' : 'The money is set aside from this paycheck before it is due.'} />
            {draft.incomeSourceId && (
              <Select label="Set aside from" value={draft.paycheckSplit} onChange={(v) => set('paycheckSplit', v)} options={[{ value: '1', label: 'One paycheck' }, { value: '2', label: 'Split across 2 paychecks' }, { value: '3', label: 'Split across 3 paychecks' }, { value: '4', label: 'Split across 4 paychecks' }]} help="For example, half the rent from each of two paychecks." />
            )}
          </div>
        )}
        {step === 'review' && (
          <dl className="wizard-review">
            <div><dt>Bill</dt><dd>{draft.name}</dd></div>
            <div><dt>Amount</dt><dd>{money(parseMoney(draft.amount))}{draft.variable ? ' (changes)' : ''}</dd></div>
            <div><dt>Due</dt><dd>{draft.dueDate}, {scheduleLabel(schedule).toLowerCase()}</dd></div>
            <div><dt>Paid from</dt><dd>{accounts.find((a) => a.id === draft.accountId)?.name ?? 'Not chosen'}{draft.autopay ? ' · autopay' : ''}</dd></div>
            <div><dt>Paycheck</dt><dd>{incomes.find((s) => s.id === draft.incomeSourceId)?.name ?? 'Not assigned'}{draft.incomeSourceId && draft.paycheckSplit !== '1' ? ` · split ${draft.paycheckSplit} ways` : ''}</dd></div>
          </dl>
        )}
        {error && <Notice tone="warning" title={error} />}
        <div className="wizard-actions">
          {index > 0 ? <Button variant="ghost" onClick={back} icon="chevronLeft">Back</Button> : <Button variant="ghost" onClick={onDone}>Cancel</Button>}
          <div className="row-actions">
            {step === 'paycheck' && <Button variant="ghost" onClick={() => { setDraft((d) => ({ ...d, incomeSourceId: '', paycheckSplit: '1' })); setIndex((i) => i + 1); }}>Skip</Button>}
            {step === 'review' ? <Button variant="primary" type="submit" busy={saving}>Save bill</Button> : <Button variant="primary" type="submit">Next</Button>}
          </div>
        </div>
      </form>
    </div>
  );
}
