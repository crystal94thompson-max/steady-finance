import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Notice, StatusBadge } from '../../components/display';
import { MoneyInput, Select, TextArea, TextInput, Toggle } from '../../components/fields';
import { repo } from '../../db/repository';
import type { ProfilePrefs } from '../../db/settings';
import type { RecordTableName } from '../../db/types';
import { confirmationQueue, confirmFields, DATA_STATUS_LABEL, type ConfirmationItem } from '../../finance/dataStatus';
import { PRIORITY_FOCUS_LABEL, paycheckPrefsFrom, type FinancialPriority, type PriorityFocus } from '../../finance/financialPriorities';
import { applySetup, type ApplyResult } from '../../finance/setup/apply';
import { buildSetupPlan, PLAN_SECTION_TITLE, type PlanItem, type PlanSection, type SetupPlan } from '../../finance/setup/plan';
import { parseSetupFile, type SetupFile } from '../../finance/setup/profile';
import { useFinanceData } from '../../hooks/useFinanceData';
import { today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';

const deviceZone = () => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return ''; }
};
const zones = (): string[] => {
  try { return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? []; } catch { return []; }
};

/** About you: name, time zone, pay and how you plan. Every field can be changed at any time. */
export function ProfileSettings() {
  const { settings, update } = useSettings();
  const p = settings.profile;
  const set = (changes: Partial<ProfilePrefs>) => void update({ profile: changes });
  const device = deviceZone();
  const zoneList = useMemo(zones, []);
  return (
    <Card title="Your profile" headingLevel={3} description="Used for greetings, estimates and planning. Everything here is optional and stays on this device.">
      <div className="stack">
        <div className="form-grid">
          <TextInput label="Full name" value={p.fullName} onChange={(fullName) => set({ fullName })} autoComplete="name" />
          <TextInput label="Name to greet you by" value={settings.displayName} onChange={(displayName) => void update({ displayName })} autoComplete="given-name" />
          <TextInput label="Time zone" value={p.timeZone} onChange={(timeZone) => set({ timeZone })} list="tz-list" placeholder={device || 'e.g. America/New_York'}
            help={device ? `This device uses ${device}.` : undefined} />
          <datalist id="tz-list">{zoneList.map((z) => <option key={z} value={z} />)}</datalist>
          <TextInput label="Work" value={p.employment} onChange={(employment) => set({ employment })} placeholder="e.g. Full-time" />
          <Select label="Budget cycle" value={p.budgetCycle} onChange={(v) => set({ budgetCycle: v as ProfilePrefs['budgetCycle'] })} showOptional={false}
            options={[{ value: 'monthly', label: 'Monthly' }, { value: 'paycheck', label: 'Each paycheck' }]} />
          <Select label="How often you are paid" value={p.payFrequency} onChange={(v) => set({ payFrequency: v as ProfilePrefs['payFrequency'] })} placeholder="Not set"
            options={[{ value: 'weekly', label: 'Every week' }, { value: 'biweekly', label: 'Every 2 weeks' }, { value: 'semimonthly', label: 'Twice a month' }, { value: 'monthly', label: 'Monthly' }, { value: 'irregular', label: 'It varies' }]} />
          <MoneyInput label="Usual paycheck" value={p.paycheckEstimateCents} onChange={(_, c) => set({ paycheckEstimateCents: c })} help={p.incomeConfirmed ? 'Confirmed.' : 'An estimate until you confirm it.'} />
          <MoneyInput label="Usual monthly income" value={p.monthlyIncomeEstimateCents} onChange={(_, c) => set({ monthlyIncomeEstimateCents: c })} />
          <Select label="Planning method" value={p.planningMethod} onChange={(v) => set({ planningMethod: v as ProfilePrefs['planningMethod'] })} placeholder="Not set"
            options={[{ value: 'zero_based_paycheck', label: 'Zero-based by paycheck' }, { value: 'zero_based_monthly', label: 'Zero-based by month' }, { value: 'percentages', label: 'Percentages' }, { value: 'simple', label: 'Keep it simple' }]} />
        </div>
        <Toggle label="My income amounts are confirmed" checked={p.incomeConfirmed} onChange={(incomeConfirmed) => set({ incomeConfirmed })}
          help="Turn on once your real paychecks match. Actual amounts and dates are recorded on each paycheck in the Paycheck Planner." />
        {p.timeZone && device && p.timeZone !== device && (
          <Notice tone="info" title="This device is in a different time zone">
            Dates (what is due today, paydays) follow this device’s clock, {device}. Your profile says {p.timeZone}.
          </Notice>
        )}
      </div>
    </Card>
  );
}

/** Your financial priorities: reorder, rename, add or remove. They steer paycheck suggestions. */
export function FinancialPrioritiesSettings() {
  const { settings, update } = useSettings();
  const list = settings.financialPriorities;
  const [draft, setDraft] = useState('');
  const [focus, setFocus] = useState<PriorityFocus>('savings');
  const save = (next: FinancialPriority[]) => void update({ financialPriorities: next, paycheck: paycheckPrefsFrom(next) });
  const move = (i: number, by: -1 | 1) => {
    const j = i + by;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    save(next);
  };
  const add = () => {
    const label = draft.trim();
    if (!label) return;
    save([...list, { id: `p-${Date.now().toString(36)}`, label, focus }]);
    setDraft('');
  };
  return (
    <Card title="Financial priorities" headingLevel={3}
      description="In your order. The Paycheck Planner follows it when it suggests where money goes. Bills and debt payments that are due always come first, and spending money only comes after essentials, debt and savings.">
      <div className="stack">
        <ol className="fin-priorities">
          {list.map((p, i) => (
            <li key={p.id} className="fin-priority">
              <span className="fin-priority-num" aria-hidden="true">{i + 1}</span>
              <TextInput label={`Priority ${i + 1}`} value={p.label} onChange={(label) => save(list.map((x) => (x.id === p.id ? { ...x, label } : x)))} showOptional={false} />
              <Select label="About" value={p.focus} showOptional={false} onChange={(v) => save(list.map((x) => (x.id === p.id ? { ...x, focus: v as PriorityFocus } : x)))}
                options={Object.entries(PRIORITY_FOCUS_LABEL).map(([value, label]) => ({ value, label }))} />
              <span className="row-inline">
                <Button size="sm" variant="ghost" icon="chevronUp" label={`Move ${p.label} up`} disabled={i === 0} onClick={() => move(i, -1)} />
                <Button size="sm" variant="ghost" icon="chevronDown" label={`Move ${p.label} down`} disabled={i === list.length - 1} onClick={() => move(i, 1)} />
                <Button size="sm" variant="ghost" icon="trash" label={`Remove ${p.label}`} onClick={() => save(list.filter((x) => x.id !== p.id))} />
              </span>
            </li>
          ))}
        </ol>
        <div className="form-grid">
          <TextInput label="Add a priority" value={draft} onChange={setDraft} placeholder="e.g. Save for a move" />
          <Select label="About" value={focus} onChange={(v) => setFocus(v as PriorityFocus)} showOptional={false} options={Object.entries(PRIORITY_FOCUS_LABEL).map(([value, label]) => ({ value, label }))} />
        </div>
        <div><Button size="sm" icon="plus" onClick={add} disabled={!draft.trim()}>Add priority</Button></div>
      </div>
    </Card>
  );
}

const ACTION_BADGE = {
  add: { tone: 'success', label: 'Will be added', icon: 'plus' },
  exists: { tone: 'neutral', label: 'Already in Steady', icon: 'check' },
  removed: { tone: 'neutral', label: 'Not added back', icon: 'clock' },
} as const;

/**
 * Personal setup: load your private setup file, review every item, then add what you tick.
 * Nothing is saved until you press the button, and only missing items are ever added.
 */
export function PersonalSetupImport() {
  const data = useFinanceData();
  const { settings } = useSettings();
  const { notify } = useToast();
  const [file, setFile] = useState<SetupFile | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [paste, setPaste] = useState('');
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<ApplyResult | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const today = todayISO();
  const plan: SetupPlan | null = useMemo(() => (file && data ? buildSetupPlan(file, data, settings, today) : null), [file, data, settings, today]);

  const read = (text: string) => {
    const r = parseSetupFile(text);
    setErrors(r.errors);
    setFile(r.file);
    setUnticked(new Set());
    setResult(null);
  };
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 2_000_000) { setErrors(['That file is too large to be a setup file.']); return; }
    read(await f.text());
    if (input.current) input.current.value = '';
  };
  const chosen = plan ? plan.items.filter((i) => i.action === 'add' && !unticked.has(i.id)) : [];
  const apply = async () => {
    if (!file || !chosen.length) return;
    setBusy(true);
    try {
      const r = await applySetup(file, chosen.map((i) => i.id), today);
      setResult(r);
      notify(`Personal setup added ${r.added} item${r.added === 1 ? '' : 's'}.`, { tone: 'success' });
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Setup could not be applied. Nothing was changed.', { tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  const toggle = (id: string, on: boolean) => setUnticked((s) => { const n = new Set(s); if (on) n.delete(id); else n.add(id); return n; });
  const sections = plan ? (Object.keys(PLAN_SECTION_TITLE) as PlanSection[]).map((s) => ({ s, items: plan.items.filter((i) => i.section === s) })).filter((g) => g.items.length) : [];

  return (
    <Card title="Load a setup file" headingLevel={3}
      description="A setup file lists your income, bills, subscriptions, accounts, debts, categories and goals. It is read on this device only, you review everything first, and only what is missing is added. Running it again never adds anything twice or changes what you entered.">
      <div className="stack">
        <div className="row wrap">
          <input ref={input} type="file" accept="application/json,.json" className="visually-hidden" id="setup-file" aria-label="Setup file" tabIndex={-1} onChange={(e) => void onFile(e.target.files?.[0])} />
          <Button icon="upload" onClick={() => input.current?.click()}>Choose setup file</Button>
          {file && <Button variant="ghost" onClick={() => { setFile(null); setErrors([]); setResult(null); }}>Close the file</Button>}
        </div>
        {!file && (
          <details className="setup-paste">
            <summary>Or paste the file’s text</summary>
            <div className="stack">
              <TextArea label="Setup file text" value={paste} onChange={setPaste} rows={5} showOptional={false} />
              <div><Button size="sm" onClick={() => read(paste)} disabled={!paste.trim()}>Review</Button></div>
            </div>
          </details>
        )}
        {errors.length > 0 && (
          <Notice tone="warning" title="That file could not be used. Nothing was changed.">
            <ul>{errors.slice(0, 8).map((e) => <li key={e}>{e}</li>)}</ul>
          </Notice>
        )}
        {result && (
          <Notice tone="success" title={`Added ${result.added} item${result.added === 1 ? '' : 's'}`}
            actions={<Link to="/" className="btn btn-secondary btn-sm">Go to the dashboard</Link>}>
            Balances were not assumed: each account asks for its balance under Accounts. Anything marked as an estimate or missing is listed under “Needs confirmation” below.
          </Notice>
        )}
        {plan && !result && (
          <section className="setup-review stack" aria-labelledby="setup-review-heading">
            <h4 id="setup-review-heading" className="section-subtitle">Review before anything is added</h4>
            <p className="small">
              <strong>{plan.counts.add}</strong> to add{plan.counts.exists ? <>, <strong>{plan.counts.exists}</strong> already in Steady (left as they are)</> : null}
              {plan.counts.removed ? <>, <strong>{plan.counts.removed}</strong> you deleted before (not added back)</> : null}.
              {' '}Untick anything you do not want.
            </p>
            {sections.map(({ s, items }) => (
              <fieldset key={s} className="setup-section">
                <legend>{PLAN_SECTION_TITLE[s]} <span className="count-pill">{items.length}</span></legend>
                <ul className="setup-items">
                  {items.map((item) => <SetupItemRow key={item.id} item={item} checked={item.action === 'add' && !unticked.has(item.id)} onToggle={(on) => toggle(item.id, on)} />)}
                </ul>
              </fieldset>
            ))}
            <div className="row wrap">
              <Button variant="primary" icon="check" onClick={() => void apply()} disabled={busy || chosen.length === 0}>
                {chosen.length ? `Add ${chosen.length} item${chosen.length === 1 ? '' : 's'}` : 'Nothing to add'}
              </Button>
              <span className="small muted">Nothing is paid, moved or marked as paid.</span>
            </div>
          </section>
        )}
      </div>
    </Card>
  );
}

function SetupItemRow({ item, checked, onToggle }: { item: PlanItem; checked: boolean; onToggle: (on: boolean) => void }) {
  const badge = ACTION_BADGE[item.action];
  const id = `setup-${item.id.replace(/[^a-z0-9]/gi, '-')}`;
  return (
    <li className={`setup-item is-${item.action}`}>
      <input type="checkbox" id={id} checked={checked} disabled={item.action !== 'add'} onChange={(e) => onToggle(e.target.checked)} />
      <label htmlFor={id} className="setup-item-body">
        <span className="setup-item-title">{item.title}</span>
        <span className="small muted">{item.detail}</span>
        {item.reason && <span className="small muted">{item.reason}</span>}
      </label>
      <span className="setup-item-badges">
        <StatusBadge tone={badge.tone} icon={badge.icon}>{badge.label}</StatusBadge>
        {item.action === 'add' && item.flags.map((f) => (
          <StatusBadge key={f.label} tone={f.status === 'missing' ? 'warning' : 'info'} icon={f.status === 'missing' ? 'alert' : 'info'}>{DATA_STATUS_LABEL[f.status]}: {f.label}</StatusBadge>
        ))}
      </span>
    </li>
  );
}

/** Values still marked as estimates, missing or out of date, with a way to confirm or fix each. */
export function NeedsConfirmation() {
  const data = useFinanceData();
  const { notify } = useToast();
  const queue = data ? confirmationQueue(data, todayISO()) : [];
  const confirm = async (item: ConfirmationItem) => {
    const record = (data?.[item.table as keyof typeof data] as Array<{ id: string; dataStatus?: Record<string, string> }> | undefined)?.find((r) => r.id === item.id);
    if (!record) return;
    const fields = item.fields.filter((f) => f.status === 'estimate').map((f) => f.field);
    await repo(item.table as RecordTableName).update(item.id, { dataStatus: confirmFields(record as never, fields) } as never);
    notify(`${item.name}: marked as confirmed.`, { tone: 'success' });
  };
  return (
    <Card title="Needs confirmation" headingLevel={3}
      description="Estimates, missing details and balances that have not been checked for a while. Editing a value confirms it; for an estimate that is already right, press “It’s right”.">
      {queue.length === 0 ? <p className="small muted">Everything is confirmed.</p> : (
        <ul className="confirm-list">
          {queue.map((item) => (
            <li key={`${item.table}:${item.id}`} className="confirm-item">
              <span className="confirm-name">{item.name}</span>
              <span className="row-inline wrap">
                {item.fields.map((f) => (
                  <StatusBadge key={f.field} tone={f.status === 'estimate' ? 'info' : 'warning'} icon={f.status === 'estimate' ? 'info' : 'alert'}>{DATA_STATUS_LABEL[f.status]}: {f.label}</StatusBadge>
                ))}
              </span>
              <span className="row-inline">
                {item.fields.some((f) => f.status === 'estimate') && <Button size="sm" variant="ghost" icon="check" onClick={() => void confirm(item)}>It’s right</Button>}
                <Link className="btn btn-ghost btn-sm" to={item.path}>{item.fields.some((f) => f.status !== 'estimate') ? 'Fill in' : 'Open'}</Link>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
