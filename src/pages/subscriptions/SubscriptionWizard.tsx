import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/display';
import { DateInput, MoneyInput, Select, TextInput, Toggle } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { IMPORTANCE_OPTIONS } from '../../db/entities';
import { createSubscription } from '../../finance/subscriptionActions';
import { useFinanceData } from '../../hooks/useFinanceData';
import { today } from '../../lib/dates';
import { parseMoney } from '../../lib/money';
import { FREQUENCIES, FREQUENCY_LABELS, scheduleLabel, type CustomUnit, type Frequency } from '../../lib/recurrence';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';

/**
 * Optional guided setup: one short question per screen. Only the name, price, how often and
 * the next renewal are needed; everything else can be skipped and added later.
 */

type StepId = 'name' | 'price' | 'schedule' | 'details' | 'review';
const STEPS: StepId[] = ['name', 'price', 'schedule', 'details', 'review'];
const QUESTION: Record<StepId, string> = {
  name: 'What is the subscription?',
  price: 'How much is each charge?',
  schedule: 'When does it renew?',
  details: 'A few optional details',
  review: 'Check and save',
};

interface Draft {
  name: string; plan: string; amount: string; fees: string; frequency: Frequency; customEvery: string; customUnit: CustomUnit; nextRenewalDate: string;
  trial: boolean; trialEndsOn: string; accountId: string; categoryId: string; importance: string; autoRenew: boolean;
}

export function SubscriptionWizard({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Add a subscription" description="One question at a time. Only the name, price and renewal date are needed." size="md">
      {open && <WizardBody onDone={onClose} />}
    </Modal>
  );
}

function WizardBody({ onDone }: { onDone: () => void }) {
  const data = useFinanceData();
  const { money } = useSettings();
  const { notify } = useToast();
  const [draft, setDraft] = useState<Draft>({
    name: '', plan: '', amount: '', fees: '', frequency: 'monthly', customEvery: '2', customUnit: 'months', nextRenewalDate: today(),
    trial: false, trialEndsOn: '', accountId: '', categoryId: '', importance: '', autoRenew: true,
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
  const categories = (data?.categories ?? []).filter((c) => !c.archived && c.kind === 'expense');
  const fees = draft.fees ? parseMoney(draft.fees) : 0;

  const check = (id: StepId): string | null => {
    if (id === 'name' && !draft.name.trim()) return 'Give it a name, like “Music” or “Cloud storage”.';
    if (id === 'price') {
      if (parseMoney(draft.amount) === null || parseMoney(draft.amount)! <= 0) return 'Enter the price, like 9.99.';
      if (draft.fees && (fees === null || fees < 0)) return 'Enter taxes and fees like 1.20, or leave it empty.';
    }
    if (id === 'schedule') {
      if (draft.trial && !draft.trialEndsOn) return 'Choose the day the free trial ends.';
      if (!draft.nextRenewalDate) return 'Choose the next renewal date.';
      if (draft.frequency === 'custom' && !(Number(draft.customEvery) >= 1)) return 'Enter how many days, weeks or months between charges.';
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
      const sub = await createSubscription({
        name: draft.name.trim(), plan: draft.plan.trim(), amountCents: parseMoney(draft.amount), feesCents: fees || null,
        frequency: draft.frequency, customEvery: draft.frequency === 'custom' ? Number(draft.customEvery) : null, customUnit: draft.frequency === 'custom' ? draft.customUnit : null,
        nextRenewalDate: draft.trial && draft.trialEndsOn ? draft.trialEndsOn : draft.nextRenewalDate, status: draft.trial ? 'trial' : 'active',
        trialEndsOn: draft.trial ? draft.trialEndsOn || null : null, autoRenew: draft.autoRenew, startDate: today(),
        accountId: draft.accountId || null, categoryId: draft.categoryId || null, importance: draft.importance || null, notes: '',
      });
      notify(`${sub.name} is set up.`);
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
        {step === 'name' && (
          <div className="stack">
            <TextInput label="Service name" required value={draft.name} onChange={(v) => set('name', v)} placeholder="e.g. Music" />
            <TextInput label="Plan" value={draft.plan} onChange={(v) => set('plan', v)} placeholder="e.g. Family" help="Optional." />
          </div>
        )}
        {step === 'price' && (
          <div className="form-grid">
            <MoneyInput label="Price" required value={draft.amount} onChange={(v) => set('amount', v)} />
            <MoneyInput label="Taxes and fees" value={draft.fees} onChange={(v) => set('fees', v)} help="Optional. Added to each charge." />
          </div>
        )}
        {step === 'schedule' && (
          <div className="stack">
            <div className="form-grid">
              <Select label="How often" required value={draft.frequency} onChange={(v) => set('frequency', v as Frequency)} options={FREQUENCIES.filter((f) => f !== 'once').map((f) => ({ value: f, label: FREQUENCY_LABELS[f] }))} />
              {draft.frequency === 'custom' && (
                <>
                  <TextInput label="Every" inputMode="numeric" value={draft.customEvery} onChange={(v) => set('customEvery', v.replace(/\D/g, ''))} />
                  <Select label="Unit" value={draft.customUnit} onChange={(v) => set('customUnit', v as CustomUnit)} options={[{ value: 'days', label: 'Days' }, { value: 'weeks', label: 'Weeks' }, { value: 'months', label: 'Months' }]} />
                </>
              )}
              {!draft.trial && <DateInput label="Next renewal" required value={draft.nextRenewalDate} onChange={(v) => set('nextRenewalDate', v)} />}
            </div>
            <Toggle label="This is a free trial" checked={draft.trial} onChange={(v) => set('trial', v)} />
            {draft.trial && <DateInput label="Free trial ends" required value={draft.trialEndsOn} onChange={(v) => { set('trialEndsOn', v); set('nextRenewalDate', v || today()); }} help="The first charge is expected on this date unless you cancel before." />}
          </div>
        )}
        {step === 'details' && (
          <div className="stack">
            <Select label="Paid from" value={draft.accountId} onChange={(v) => set('accountId', v)} options={accounts.map((a) => ({ value: a.id, label: a.name }))} placeholder="Choose later" />
            <Select label="Category" value={draft.categoryId} onChange={(v) => set('categoryId', v)} options={categories.map((c) => ({ value: c.id, label: c.name }))} placeholder="No category" />
            <Select label="How much do you use it?" value={draft.importance} onChange={(v) => set('importance', v)} options={IMPORTANCE_OPTIONS} placeholder="Not set" />
            <Toggle label="Renews by itself" checked={draft.autoRenew} onChange={(v) => set('autoRenew', v)} help="Turn off if it ends unless you renew it." />
          </div>
        )}
        {step === 'review' && (
          <dl className="wizard-review">
            <div><dt>Subscription</dt><dd>{draft.name}{draft.plan ? ` (${draft.plan})` : ''}</dd></div>
            <div><dt>Each charge</dt><dd>{money((parseMoney(draft.amount) ?? 0) + (fees ?? 0))}{fees ? ' including taxes and fees' : ''}</dd></div>
            <div><dt>Renews</dt><dd>{scheduleLabel(schedule)}{draft.trial ? `, first charge ${draft.trialEndsOn || 'not set'}` : `, next ${draft.nextRenewalDate}`}</dd></div>
            <div><dt>Paid from</dt><dd>{accounts.find((a) => a.id === draft.accountId)?.name ?? 'Not chosen'}</dd></div>
          </dl>
        )}
        {error && <Notice tone="warning" title={error} />}
        <div className="wizard-actions">
          {index > 0 ? <Button variant="ghost" onClick={back} icon="chevronLeft">Back</Button> : <Button variant="ghost" onClick={onDone}>Cancel</Button>}
          <div className="row-actions">
            {step === 'details' && <Button variant="ghost" onClick={() => setIndex((i) => i + 1)}>Skip</Button>}
            {step === 'review' ? <Button variant="primary" type="submit" busy={saving}>Save subscription</Button> : <Button variant="primary" type="submit">Next</Button>}
          </div>
        </div>
      </form>
    </div>
  );
}
