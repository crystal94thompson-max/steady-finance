import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { EmptyState, Notice, StatusBadge, type StatusTone } from '../../components/display';
import { Select, TextInput, Toggle } from '../../components/fields';
import type { AutomationKey, AutomationRule, AutomationRun, AutomationRunStatus, AutomationTrigger } from '../../db/types';
import { AUTOMATION_BY_KEY, AUTOMATIONS, NOTIFICATION_KIND_LABELS, settingsFor, type AutomationDef } from '../../finance/automation/definitions';
import { nextRunText, runAutomationNow, setAutomationEnabled, undoAutomationRun, updateAutomationSettings } from '../../finance/automation/engine';
import type { FinanceData } from '../../finance/data';
import { useFinanceData } from '../../hooks/useFinanceData';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { CalendarSettingsPanel } from '../calendar/RemindersPanel';
import { ModulePage } from '../ModulePlaceholder';
import { TransactionAssist } from './TransactionAssist';

type View = 'automations' | 'reminders' | 'transactions' | 'history';
const VIEWS: Array<{ id: View; label: string }> = [
  { id: 'automations', label: 'Automations' },
  { id: 'reminders', label: 'Reminder settings' },
  { id: 'transactions', label: 'Transaction inbox' },
  { id: 'history', label: 'History' },
];

export const STATUS_DISPLAY: Record<AutomationRunStatus, { tone: StatusTone; label: string; icon: 'check' | 'info' | 'alert' | 'x' | 'restore' }> = {
  success: { tone: 'success', label: 'Done', icon: 'check' },
  nothing: { tone: 'neutral', label: 'Nothing to do', icon: 'info' },
  failed: { tone: 'danger', label: 'Did not finish', icon: 'alert' },
  skipped: { tone: 'neutral', label: 'Skipped', icon: 'x' },
  undone: { tone: 'info', label: 'Undone', icon: 'restore' },
};

const TRIGGER_TEXT: Record<AutomationTrigger, string> = {
  open: 'When Steady opened', schedule: 'On its schedule', manual: 'You ran it', catch_up: 'Catching up after Steady was closed',
};

function useTimeText() {
  const { settings } = useSettings();
  return (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(settings.locale, { dateStyle: 'medium', timeStyle: 'short' }) : 'Not yet');
}

/** The automation center: what runs, what it never does, its settings and its full history. */
export function AutomationPage() {
  const data = useFinanceData();
  const [params, setParams] = useSearchParams();
  const view = (VIEWS.some((v) => v.id === params.get('view')) ? params.get('view') : 'automations') as View;
  const setView = (v: View) => setParams(v === 'automations' ? {} : { view: v }, { replace: true });
  if (!data) return <ModulePage moduleId="automation"><p className="muted" role="status">Loading…</p></ModulePage>;
  return (
    <ModulePage moduleId="automation">
      <Notice tone="info" title="What automations never do">
        Automations only add due dates, reminders and messages, and (if you allow it) fill in categories using rules you approved. They never mark a bill paid, confirm income, cancel a subscription, move money or contact a bank. They run while Steady is open; after it has been closed they catch up once.
      </Notice>
      <nav className="view-tabs" aria-label="Automation views">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" className="view-tab" aria-current={view === v.id ? 'page' : undefined} onClick={() => setView(v.id)}>{v.label}</button>
        ))}
      </nav>
      {view === 'automations' && <AutomationList data={data} onHistory={(key) => setParams({ view: 'history', automation: key }, { replace: true })} />}
      {view === 'reminders' && <ReminderPrefs data={data} />}
      {view === 'transactions' && <TransactionAssist data={data} />}
      {view === 'history' && <HistoryView data={data} />}
    </ModulePage>
  );
}

function AutomationList({ data, onHistory }: { data: FinanceData; onHistory: (key: AutomationKey) => void }) {
  const records = new Map(data.automations.filter((a) => !a.archived).map((a) => [a.key, a]));
  return (
    <ul className="automation-list">
      {AUTOMATIONS.map((def) => <AutomationItem key={def.key} def={def} rec={records.get(def.key) ?? null} lastRun={lastRunOf(data, def.key)} onHistory={() => onHistory(def.key)} />)}
    </ul>
  );
}

function lastRunOf(data: FinanceData, key: AutomationKey): AutomationRun | null {
  return data.automationRuns.filter((r) => r.automationKey === key && !r.archived).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null;
}

function AutomationItem({ def, rec, lastRun, onHistory }: { def: AutomationDef; rec: AutomationRule | null; lastRun: AutomationRun | null; onHistory: () => void }) {
  const { notify } = useToast();
  const time = useTimeText();
  const [busy, setBusy] = useState(false);
  const enabled = rec?.enabled ?? def.defaultEnabled;
  const status = rec?.lastStatus ? STATUS_DISPLAY[rec.lastStatus] : null;
  const runNow = async () => {
    setBusy(true);
    try {
      const run = await runAutomationNow(def.key);
      notify(run.summary, { tone: run.status === 'failed' ? 'danger' : 'success' });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'That did not work.', { tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className={`automation card${enabled ? '' : ' is-off'}`} data-automation={def.key}>
      <div className="automation-head">
        <Toggle label={<strong>{def.label}</strong>} checked={enabled} onChange={(on) => void setAutomationEnabled(def.key, on).then(() => notify(on ? `${def.label}: on` : `${def.label}: off. Planned reminders it made are cancelled.`))} />
        <span className="automation-status">
          {!enabled ? <StatusBadge tone="neutral" icon="x">Off</StatusBadge> : status ? <StatusBadge tone={status.tone} icon={status.icon}>{status.label}</StatusBadge> : <StatusBadge tone="neutral" icon="clock">Not run yet</StatusBadge>}
        </span>
      </div>
      <p className="small">{def.does}</p>
      <p className="small automation-never"><strong>Never:</strong> {def.never.replace(/^Never /, '')}</p>
      <dl className="automation-facts small">
        <div><dt>Last run</dt><dd>{time(rec?.lastRunAt)}</dd></div>
        <div><dt>Next run</dt><dd>{rec ? nextRunText(rec) : 'When Steady next checks'}</dd></div>
        <div><dt>Makes</dt><dd>{def.makes}</dd></div>
      </dl>
      {lastRun && enabled && <p className="small muted">Last result: {lastRun.summary}</p>}
      {rec?.lastError && rec.lastStatus === 'failed' && (
        <Notice tone="warning" title="The last run did not finish">
          {rec.lastError}. Nothing was half-changed: it will try again on its own{rec.failureCount > 1 ? ` (${rec.failureCount} tries so far)` : ''}.
        </Notice>
      )}
      {def.settings.length > 0 && <AutomationSettingsForm def={def} rec={rec} />}
      <div className="row">
        <Button size="sm" icon="repeat" busy={busy} disabled={!enabled} onClick={() => void runNow()}>Run now</Button>
        <Button size="sm" variant="ghost" icon="history" onClick={onHistory}>History<span className="visually-hidden">: {def.label}</span></Button>
        <Link className="btn btn-ghost btn-sm" to={def.href}>Open related page<span className="visually-hidden">: {def.label}</span></Link>
      </div>
    </li>
  );
}

function AutomationSettingsForm({ def, rec }: { def: AutomationDef; rec: AutomationRule | null }) {
  const { notify } = useToast();
  const current = settingsFor(def.key, rec?.settings);
  const [draft, setDraft] = useState<Record<string, string | boolean>>(() => Object.fromEntries(def.settings.map((s) => [s.key, s.type === 'boolean' ? Boolean(current[s.key]) : String(current[s.key])])));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const patch: Record<string, number | boolean> = {};
    for (const s of def.settings) patch[s.key] = s.type === 'boolean' ? Boolean(draft[s.key]) : Number(draft[s.key]);
    const saved = await updateAutomationSettings(def.key, patch);
    setDraft(Object.fromEntries(def.settings.map((s) => [s.key, s.type === 'boolean' ? Boolean(saved[s.key]) : String(saved[s.key])])));
    notify(`Saved. ${def.label} uses the new settings from its next check.`);
  };
  return (
    <details className="automation-settings">
      <summary>Change settings<span className="visually-hidden">: {def.label}</span></summary>
      <form className="stack-sm" onSubmit={submit}>
        {def.settings.map((s) => s.type === 'boolean' ? (
          <Toggle key={s.key} label={s.label} help={s.help} checked={Boolean(draft[s.key])} onChange={(v) => setDraft({ ...draft, [s.key]: v })} />
        ) : (
          <TextInput key={s.key} label={`${s.label}${s.unit ? ` (${s.unit})` : ''}`} inputMode="numeric" value={String(draft[s.key])} onChange={(v) => setDraft({ ...draft, [s.key]: v })} help={`Between ${s.min} and ${s.max}.${s.help ? ` ${s.help}` : ''}`} />
        ))}
        <div><Button type="submit" size="sm" variant="primary">Save settings</Button></div>
      </form>
    </details>
  );
}

function ReminderPrefs({ data }: { data: FinanceData }) {
  const { settings, update, date } = useSettings();
  const time = useTimeText();
  const n = settings.notifications;
  const pending = data.scheduledReminders.filter((r) => !r.archived && r.status === 'pending').sort((a, b) => a.fireAt.localeCompare(b.fireAt));
  const recent = data.scheduledReminders.filter((r) => !r.archived && r.status !== 'pending').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 15);
  const STATUS: Record<string, string> = { delivered: 'Shown', cancelled: 'Not needed', replaced: 'Replaced by a later one', pending: 'Planned' };
  return (
    <div className="stack">
      <Card title="How reminders reach you" headingLevel={2}>
        <div className="stack">
          <Toggle label="Reminders on" help="Turns every reminder off or on at once. Your settings are kept." checked={settings.reminders.enabled} onChange={(enabled) => void update({ reminders: { enabled } })} />
          <div className="form-grid">
            <Select label="Device notifications for" showOptional={false} value={n.level} onChange={(v) => void update({ notifications: { level: v as typeof n.level } })} options={[
              { value: 'important', label: 'Only things that need action' },
              { value: 'all', label: 'Everything in the inbox' },
              { value: 'summary', label: 'One summary instead of single notices' },
            ]} help="Everything still appears in the inbox." />
            <TextInput label="Remind me at" type="time" value={n.reminderTime} onChange={(v) => /^\d\d:\d\d$/.test(v) && void update({ notifications: { reminderTime: v } })} help="Routines use their own preferred time." />
          </div>
          <Toggle label="Remind me every day about overdue items" help="Off: one reminder when something becomes overdue." checked={n.repeatOverdue} onChange={(repeatOverdue) => void update({ notifications: { repeatOverdue } })} />
          <p className="small muted">Device notifications also need to be allowed in <Link to="/settings">Settings</Link>. They only appear while Steady is open in a browser tab, never during quiet hours, and each message only once.</p>
        </div>
      </Card>
      <Card title="Days before, quiet hours, summaries and limits" headingLevel={2} description="The same settings the Financial Calendar uses.">
        <CalendarSettingsPanel />
      </Card>
      <CollapsibleSection title={`Planned reminders (${pending.length})`} storageId="automation-planned" defaultOpen={false}>
        {pending.length === 0 ? <p className="muted">None planned right now.</p> : (
          <ul className="plain-rows">
            {pending.slice(0, 40).map((r) => (
              <li key={r.id}><strong>{r.title}</strong> <span className="small muted">· {NOTIFICATION_KIND_LABELS[r.kind]} on {date(r.eventDate)} · reminder at {time(r.fireAt)}</span></li>
            ))}
          </ul>
        )}
      </CollapsibleSection>
      <CollapsibleSection title="Recent reminder decisions" storageId="automation-recent-reminders" defaultOpen={false} optional>
        {recent.length === 0 ? <p className="muted">Nothing yet.</p> : (
          <ul className="plain-rows">
            {recent.map((r) => (
              <li key={r.id}><strong>{r.title}</strong> <span className="small muted">· {STATUS[r.status]}{r.reason ? `: ${r.reason}` : ''}</span></li>
            ))}
          </ul>
        )}
      </CollapsibleSection>
    </div>
  );
}

function HistoryView({ data }: { data: FinanceData }) {
  const [params, setParams] = useSearchParams();
  const { notify } = useToast();
  const time = useTimeText();
  const key = params.get('automation') ?? '';
  const status = params.get('status') ?? '';
  const runs = data.automationRuns
    .filter((r) => !r.archived && (!key || r.automationKey === key) && (!status || r.status === status))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const shown = runs.slice(0, 100);
  const setFilter = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    next.set('view', 'history');
    if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };
  const undo = async (run: AutomationRun) => {
    try {
      const r = await undoAutomationRun(run.id);
      notify(`Put back ${r.restored} ${r.restored === 1 ? 'record' : 'records'}${r.skipped ? `; ${r.skipped} left as you changed them since` : ''}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'That did not work.', { tone: 'danger' });
    }
  };
  return (
    <div className="stack">
      <div className="form-grid">
        <Select label="Automation" showOptional={false} value={key} onChange={(v) => setFilter('automation', v)} options={[{ value: '', label: 'All automations' }, ...AUTOMATIONS.map((a) => ({ value: a.key, label: a.label }))]} />
        <Select label="Result" showOptional={false} value={status} onChange={(v) => setFilter('status', v)} options={[{ value: '', label: 'Any result' }, ...(Object.keys(STATUS_DISPLAY) as AutomationRunStatus[]).map((s) => ({ value: s, label: STATUS_DISPLAY[s].label }))]} />
      </div>
      <p className="small muted">Kept for 90 days (runs with nothing to do: 7 days). Records an automation made are marked as made automatically; they are never payments or real money movements.</p>
      {shown.length === 0 ? <EmptyState icon="history" title="No runs to show">Automations run when Steady opens and every few minutes while it is open.</EmptyState> : (
        <ol className="run-list">
          {shown.map((r) => {
            const s = STATUS_DISPLAY[r.status];
            return (
              <li key={r.id} className="run card">
                <div className="row-between">
                  <strong>{AUTOMATION_BY_KEY.get(r.automationKey)?.label ?? r.automationKey}</strong>
                  <StatusBadge tone={s.tone} icon={s.icon}>{s.label}</StatusBadge>
                </div>
                <p className="small">{r.summary}</p>
                <p className="small muted">
                  {time(r.startedAt)} · {TRIGGER_TEXT[r.trigger]}{r.attempt > 1 ? ` · try ${r.attempt}` : ''}
                  {r.created.length ? ` · ${r.created.length} made automatically` : ''}{r.changed.length ? ` · ${r.changed.length} changed` : ''}{r.notifications ? ` · ${r.notifications} new ${r.notifications === 1 ? 'message' : 'messages'}` : ''}
                </p>
                {r.error && <p className="small danger-text">Problem: {r.error}</p>}
                {r.changed.length > 0 && r.status !== 'undone' && <div><Button size="sm" icon="restore" onClick={() => void undo(r)}>Undo this run</Button></div>}
              </li>
            );
          })}
        </ol>
      )}
      {runs.length > shown.length && <p className="small muted">Showing the latest 100 of {runs.length}.</p>}
    </div>
  );
}
