import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/Button';
import { EmptyState, Notice, StatusBadge, type StatusTone } from '../../components/display';
import { undoAction, type UndoInfo } from '../../finance/actions';
import { FIGURE_KIND_LABELS, type GuideResult } from '../../finance/automation/decisions';
import { priorityView, reorderRanks, type SmartPriority } from '../../finance/automation/priorityEngine';
import { dismissPriority, setPriorityRanks, snoozePriority } from '../../finance/automation/supportActions';
import { addDays, today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { usePriorityHandlers } from '../dashboard/widgets';

/** Runs an action that can be undone and shows the result with an Undo button. */
export function useUndoable() {
  const { notify } = useToast();
  return async (work: () => Promise<UndoInfo>, message?: string): Promise<boolean> => {
    try {
      const undo = await work();
      notify(message ?? undo.label, { action: { label: 'Undo', onClick: () => undoAction(undo) } });
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'That did not work.', { tone: 'danger' });
      return false;
    }
  };
}

/** A small "Snooze" menu with fixed choices (no date picker needed). */
export function SnoozeMenu({ label, onPick, choices }: { label: string; onPick: (days: number) => void; choices?: Array<{ days: number; text: string }> }) {
  const [open, setOpen] = useState(false);
  const list = choices ?? [{ days: 1, text: 'Until tomorrow' }, { days: 3, text: 'For 3 days' }, { days: 7, text: 'For a week' }];
  return (
    <div className="snooze-menu">
      <Button size="sm" variant="ghost" icon="clock" aria-expanded={open} onClick={() => setOpen(!open)} aria-label={`Snooze: ${label}`}>Snooze</Button>
      {open && (
        <ul className="snooze-choices" aria-label={`Snooze ${label}`}>
          {list.map((c) => (
            <li key={c.days}>
              <Button size="sm" variant="secondary" onClick={() => { setOpen(false); onPick(c.days); }}>{c.text}</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Today's priorities: one main priority and up to three more, each with why it matters. Each can
 * be done, set aside for today, snoozed, dismissed or moved. Choices are kept.
 */
export function SmartPriorityPanel({ list }: { list: SmartPriority[] }) {
  const { settings } = useSettings();
  const { skip, complete, label } = usePriorityHandlers();
  const run = useUndoable();
  const today = todayISO();
  const view = priorityView(list, settings.priorities.secondaryCount);
  const shown = [view.primary, ...view.secondary].filter((p): p is SmartPriority => Boolean(p));
  const detailed = settings.interfaceMode !== 'simple';
  if (!view.primary) {
    return <EmptyState icon="check" title="Nothing urgent today">Bills, paydays and reminders that need you will show up here: one main thing, and a few more after it.</EmptyState>;
  }
  const move = (p: SmartPriority, dir: -1 | 1) => run(() => setPriorityRanks(reorderRanks(shown, p.id, dir).map((r) => {
    const item = shown.find((s) => s.id === r.id)!;
    return { ...r, title: item.title, rule: item.rule };
  }), today));
  const item = (p: SmartPriority, index: number) => (
    <li key={p.id} className={`priority${index === 0 ? ' is-primary' : ''}`}>
      <span className="priority-number" aria-hidden="true">{index + 1}</span>
      <div className="priority-body">
        {index === 0 && <p className="eyebrow">Main priority</p>}
        <p className="priority-title">{p.title}</p>
        <p className="muted small">{p.detail}</p>
        {detailed && (
          <details className="priority-why">
            <summary>Why this matters</summary>
            <p className="small">{p.why}{settings.focus.showEstimates ? ` About ${p.minutes} ${p.minutes === 1 ? 'minute' : 'minutes'}.` : ''}</p>
          </details>
        )}
        <div className="row">
          <Button size="sm" variant={index === 0 ? 'primary' : 'secondary'} onClick={() => void complete(p)}>{label(p)}</Button>
          <Button size="sm" variant="ghost" onClick={() => skip(p)} aria-label={`Not now: ${p.title}`}>Not now</Button>
          {detailed && <SnoozeMenu label={p.title} onPick={(days) => void run(() => snoozePriority(p, addDays(today, days), today))} />}
          {detailed && <Button size="sm" variant="ghost" icon="x" onClick={() => void run(() => dismissPriority(p, today))} aria-label={`Dismiss: ${p.title}`}>Dismiss</Button>}
          {detailed && shown.length > 1 && (
            <span className="priority-move">
              <Button size="sm" variant="ghost" icon="chevronUp" label={`Move up: ${p.title}`} disabled={index === 0} onClick={() => void move(p, -1)} />
              <Button size="sm" variant="ghost" icon="chevronDown" label={`Move down: ${p.title}`} disabled={index === shown.length - 1} onClick={() => void move(p, 1)} />
            </span>
          )}
        </div>
      </div>
    </li>
  );
  return (
    <div className="stack-sm">
      <ol className="priority-list">{shown.map(item)}</ol>
      <div className="row-between">
        <p className="muted small">{view.more > 0 ? `${view.more} more after these. They appear as you finish these.` : 'That is everything for now.'}</p>
        <Link className="btn btn-secondary btn-sm" to="/focus">Work through them in focus mode</Link>
      </div>
    </div>
  );
}

const TONE: Record<GuideResult['tone'], StatusTone> = { ok: 'success', caution: 'warning', unknown: 'info' };
const TONE_TEXT: Record<GuideResult['tone'], string> = { ok: 'Looks manageable', caution: 'Worth a closer look', unknown: 'Not enough information' };

/** The answer to a guided question: the figures, what each is based on, what is missing. */
export function GuideAnswer({ result, extra }: { result: GuideResult; extra?: ReactNode }) {
  const { money } = useSettings();
  return (
    <div className="guide-answer stack-sm" aria-live="polite">
      <div className="row"><StatusBadge tone={TONE[result.tone]} icon={result.tone === 'ok' ? 'check' : result.tone === 'caution' ? 'alert' : 'info'}>{TONE_TEXT[result.tone]}</StatusBadge></div>
      <p className="guide-answer-text">{result.answer}</p>
      {result.lines.length > 0 && (
        <div className="chart-table-wrap" role="region" aria-label="The figures used" tabIndex={0}>
          <table className="report-table guide-table">
            <thead><tr><th scope="col">Figure</th><th scope="col" className="num">Amount</th><th scope="col">Based on</th></tr></thead>
            <tbody>
              {result.lines.map((l) => (
                <tr key={l.label} className={`guide-${l.kind}`}>
                  <th scope="row">{l.label}{l.note && <span className="small muted block">{l.note}</span>}</th>
                  <td className="num">{l.cents === null ? '—' : money(l.cents)}</td>
                  <td><span className={`figure-kind kind-${l.kind}`}>{FIGURE_KIND_LABELS[l.kind]}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {result.items && result.items.length > 0 && (
        <ol className="guide-items">
          {result.items.map((i, n) => (
            <li key={`${i.title}-${n}`}><strong>{i.title}</strong>{i.cents !== undefined && i.cents !== null ? ` · ${money(i.cents)}` : ''}<span className="small muted block">{i.detail}</span></li>
          ))}
        </ol>
      )}
      {result.missing.length > 0 && (
        <Notice tone="info" title="Information that would make this more accurate">
          <ul className="plain-list">{result.missing.map((m) => <li key={m}>{m}</li>)}</ul>
        </Notice>
      )}
      {result.assumptions.length > 0 && (
        <details>
          <summary className="small">Assumptions used</summary>
          <ul className="small">{result.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
        </details>
      )}
      {extra}
      <p className="small muted">This is information to help you decide. Steady does not decide for you, and nothing here changes a record or moves money.</p>
      {result.next && <div><Link className="btn btn-secondary btn-sm" to={result.next.href}>{result.next.label}</Link></div>}
    </div>
  );
}
