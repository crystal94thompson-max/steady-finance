import { Link } from 'react-router-dom';
import { MODULES } from '../../app/modules';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { SegmentedControl, Select, Toggle } from '../../components/fields';
import { PRIORITY_RULES, type InterfaceMode, type PriorityRuleKey } from '../../db/settings';
import { PRIORITY_RULE_LABELS } from '../../finance/automation/priorityEngine';
import { resetPriorities } from '../../finance/automation/supportActions';
import { useSettings } from '../../state/SettingsContext';
import { useUndoable } from '../automation/shared';

const MODE_OPTIONS: Array<{ value: InterfaceMode; label: string }> = [
  { value: 'simple', label: 'Simple' },
  { value: 'standard', label: 'Standard' },
  { value: 'detailed', label: 'Detailed' },
];

const MODE_HELP: Record<InterfaceMode, string> = {
  simple: 'Fewer choices on screen: the Dashboard shows only what needs doing, and priorities show just the main buttons.',
  standard: 'The usual amount of detail.',
  detailed: 'Everything shown, including why each priority matters.',
};

/** Personalization: how much is shown, where Steady opens, colours and contrast. */
export function PersonalizationSettings() {
  const { settings, update } = useSettings();
  return (
    <div className="stack">
      <Card title="How much to show" headingLevel={3} description={MODE_HELP[settings.interfaceMode]}>
        <div className="stack">
          <SegmentedControl label="Interface" value={settings.interfaceMode} options={MODE_OPTIONS} onChange={(interfaceMode) => void update({ interfaceMode, dashboardComplexity: interfaceMode })} />
          <SegmentedControl label="Dashboard" value={settings.dashboardComplexity} options={MODE_OPTIONS} onChange={(dashboardComplexity) => void update({ dashboardComplexity })} />
          <Select label="Open Steady on" showOptional={false} value={settings.landingPage} onChange={(landingPage) => void update({ landingPage })}
            options={MODULES.filter((m) => m.id !== 'settings').map((m) => ({ value: m.path, label: m.label }))} help="Used when Steady starts on its home address." />
        </div>
      </Card>
      <Card title="Colour and contrast" headingLevel={3} description="Colour is never the only way something is shown: every status also has a word or an icon.">
        <div className="stack">
          <SegmentedControl label="Contrast" value={settings.contrast} onChange={(contrast) => void update({ contrast })} options={[{ value: 'standard', label: 'Standard' }, { value: 'high', label: 'Higher' }]} />
          <SegmentedControl label="Button colour" value={settings.accent} onChange={(accent) => void update({ accent })} options={[
            { value: 'burgundy', label: 'Hot pink' }, { value: 'rose', label: 'Bubblegum' }, { value: 'mauve', label: 'Lilac' }, { value: 'sage', label: 'Matcha' }, { value: 'plum', label: 'Cherry' },
          ]} />
          <p className="small muted">Text size, spacing and motion are under Display and comfort. Notification frequency and quiet hours are in <Link to="/automation?view=reminders">Automation, reminder settings</Link>.</p>
        </div>
      </Card>
    </div>
  );
}

/** Which priorities count and in what order; focus mode behaviour. */
export function PrioritySettings() {
  const { settings, update } = useSettings();
  const run = useUndoable();
  const p = settings.priorities;
  const order: PriorityRuleKey[] = [...p.order.filter((r) => PRIORITY_RULES.includes(r)), ...PRIORITY_RULES.filter((r) => !p.order.includes(r))];
  const move = (rule: PriorityRuleKey, dir: -1 | 1) => {
    const i = order.indexOf(rule);
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j], next[i]];
    void update({ priorities: { order: next } });
  };
  const f = settings.focus;
  return (
    <div className="stack">
      <Card title="Today’s priorities" headingLevel={3} description="Steady picks one main priority and a few more, in this order. Turn off what you do not want counted.">
        <div className="stack">
          <ol className="rule-order">
            {order.map((rule, i) => (
              <li key={rule} className="rule-order-item">
                <Toggle label={PRIORITY_RULE_LABELS[rule]} checked={!p.disabled.includes(rule)} onChange={(on) => void update({ priorities: { disabled: on ? p.disabled.filter((d) => d !== rule) : [...p.disabled, rule] } })} />
                <span className="row">
                  <Button size="sm" variant="ghost" icon="chevronUp" label={`Move ${PRIORITY_RULE_LABELS[rule]} up`} disabled={i === 0} onClick={() => move(rule, -1)} />
                  <Button size="sm" variant="ghost" icon="chevronDown" label={`Move ${PRIORITY_RULE_LABELS[rule]} down`} disabled={i === order.length - 1} onClick={() => move(rule, 1)} />
                </span>
              </li>
            ))}
          </ol>
          <div className="form-grid">
            <Select label="More priorities shown after the main one" showOptional={false} value={String(p.secondaryCount)} onChange={(v) => void update({ priorities: { secondaryCount: Number(v) } })}
              options={[0, 1, 2, 3].map((n) => ({ value: String(n), label: n === 0 ? 'None, just the main one' : String(n) }))} />
            <Select label="Count payments as coming up within" showOptional={false} value={String(p.upcomingDays)} onChange={(v) => void update({ priorities: { upcomingDays: Number(v) } })}
              options={[3, 5, 7, 10, 14].map((n) => ({ value: String(n), label: `${n} days` }))} />
          </div>
          <div><Button size="sm" variant="ghost" icon="restore" onClick={() => void run(() => resetPriorities())}>Show dismissed and snoozed priorities again</Button></div>
        </div>
      </Card>
      <Card title="Focus mode" headingLevel={3} description="Focus mode shows one task at a time, without navigation or charts.">
        <div className="stack">
          <Toggle label="Show about how long each task takes" checked={f.showEstimates} onChange={(showEstimates) => void update({ focus: { showEstimates } })} />
          <Toggle label="Show progress (task 2 of 5)" checked={f.showProgress} onChange={(showProgress) => void update({ focus: { showProgress } })} />
          <Toggle label="Show details and why each task matters" checked={f.showDetails} onChange={(showDetails) => void update({ focus: { showDetails } })} />
          <Toggle label="Bring back tasks saved for later at the end" checked={f.laterAtEnd} onChange={(laterAtEnd) => void update({ focus: { laterAtEnd } })} />
        </div>
      </Card>
    </div>
  );
}

/** Consistency tracking: each part can be turned off. */
export function ConsistencySettings() {
  const { settings, update } = useSettings();
  const c = settings.consistency;
  return (
    <Card title="Progress and consistency" headingLevel={3} description="Counts of what you have done, from your records. Missing a routine never takes anything away.">
      <div className="stack">
        <Toggle label="Count what I have done" checked={c.enabled} onChange={(enabled) => void update({ consistency: { enabled } })} />
        <Toggle label="Celebrate progress" help="A short, quiet line of encouragement." checked={c.celebrations} disabled={!c.enabled} onChange={(celebrations) => void update({ consistency: { celebrations } })} />
        <Toggle label="Show weeks in a row" help="Off by default. The best run is kept even after a gap." checked={c.streaks} disabled={!c.enabled} onChange={(streaks) => void update({ consistency: { streaks } })} />
        <Toggle label="Progress notes in the inbox" help="A note when a total passes a round number (10, 25, 50 and so on)." checked={c.progressNotes} disabled={!c.enabled} onChange={(progressNotes) => void update({ consistency: { progressNotes } })} />
      </div>
    </Card>
  );
}
