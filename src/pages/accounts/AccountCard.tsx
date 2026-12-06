import { useId, useState } from 'react';
import { Button } from '../../components/Button';
import { StatusBadge } from '../../components/display';
import { Icon, type IconName } from '../../components/Icon';
import type { AccountSummary } from '../../finance/accountView';
import { typeInfo } from '../../finance/accountTypes';
import { relativeDays } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';

export interface AccountCardActions {
  onDetails: () => void;
  onReconcile: () => void;
  onFinishSetup: () => void;
  onEdit: () => void;
  onArchive: () => void;
  onMove?: (delta: -1 | 1) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
}

/**
 * Every account looks the same: icon, name, what kind it is, the balance, when it was last
 * checked, then the same row of actions. Only details that apply to the type are shown.
 */
export function AccountCard({ summary, today, ...actions }: { summary: AccountSummary; today: string } & AccountCardActions) {
  const { moneyText, date } = useSettings();
  const [revealed, setRevealed] = useState(false);
  const titleId = useId();
  const { account } = summary;
  const info = typeInfo(account.type);
  const icon = (account.icon ?? info.icon) as IconName;
  const color = account.color ?? info.color;
  const hidden = Boolean(account.hideBalance) && !revealed;
  const show = (cents: number) => (hidden ? '••••' : moneyText(cents));

  return (
    <article className={`acct-card ${summary.needsSetup ? 'needs-setup' : ''}`} aria-labelledby={titleId}>
      <div className="acct-card-main">
        <span className={`acct-tile acct-${color}`} aria-hidden="true">
          <Icon name={icon} size={20} />
        </span>
        <div className="acct-card-text">
          <h3 className="acct-name" id={titleId}>
            <button type="button" className="link-button" onClick={actions.onDetails}>{account.name}</button>
          </h3>
          <p className="small muted">
            {summary.typeLabel}
            {account.institution ? ` · ${account.institution}` : ''}
          </p>
          <div className="acct-tags">
            {summary.needsSetup && <StatusBadge tone="warning" icon="sparkle">Finish setup</StatusBadge>}
            {account.isDemo ? <span className="tag tag-demo">Sample</span> : null}
            {summary.purposeLabel && <span className="tag tag-purpose">{summary.purposeLabel}</span>}
            {summary.excluded && <span className="tag tag-optional">Left out of available to spend</span>}
            {account.includeInNetWorth === false && <span className="tag tag-optional">Not in net worth</span>}
          </div>
        </div>
        <div className="acct-balance">
          <span className="small muted">{summary.liability ? 'Owed' : 'Balance'}</span>
          {summary.balanceKnown ? (
            <strong className="acct-amount num">{show(summary.balanceCents)}</strong>
          ) : (
            <strong className="acct-amount muted">Not added</strong>
          )}
          {summary.balanceKnown && summary.availableCents !== null && summary.pendingCents > 0 && (
            <span className="small muted num">{show(summary.availableCents)} available</span>
          )}
          {summary.creditAvailableCents !== null && (
            <span className="small muted num">{show(summary.creditAvailableCents)} credit left</span>
          )}
          {account.hideBalance && summary.balanceKnown && (
            <Button size="sm" variant="ghost" icon={revealed ? 'eyeOff' : 'eye'} aria-pressed={revealed} onClick={() => setRevealed((v) => !v)} aria-label={`${revealed ? 'Hide' : 'Show'} ${account.name} balance`}>
              {revealed ? 'Hide' : 'Show'}
            </Button>
          )}
        </div>
      </div>

      {summary.needsSetup && summary.missing.length > 0 && (
        <p className="small muted">Still to add: {summary.missing.join(', ')}.</p>
      )}

      <div className="acct-card-foot">
        <span className="small">
          {summary.freshness === 'unknown' ? (
            <span className="muted">No balance yet</span>
          ) : summary.freshness === 'stale' ? (
            <StatusBadge tone="warning" icon="clock">Checked {relativeDays(summary.lastConfirmed, today)} · may be out of date</StatusBadge>
          ) : (
            <span className="muted" title={date(summary.lastConfirmed)}>Checked {relativeDays(summary.lastConfirmed, today)}</span>
          )}
        </span>
        <div className="row-actions acct-actions">
          {summary.needsSetup ? (
            <Button size="sm" variant="primary" icon="sparkle" onClick={actions.onFinishSetup} aria-label={`Finish setup for ${account.name}`}>Finish setup</Button>
          ) : (
            <Button size="sm" icon="check" onClick={actions.onReconcile} aria-label={`Check balance: ${account.name}`}>Check balance</Button>
          )}
          <Button size="sm" variant="ghost" icon="edit" label={`Edit ${account.name}`} onClick={actions.onEdit} />
          {actions.onMove && (
            <>
              <Button size="sm" variant="ghost" icon="chevronUp" label={`Move ${account.name} up`} disabled={!actions.canMoveUp} onClick={() => actions.onMove!(-1)} />
              <Button size="sm" variant="ghost" icon="chevronDown" label={`Move ${account.name} down`} disabled={!actions.canMoveDown} onClick={() => actions.onMove!(1)} />
            </>
          )}
          <Button size="sm" variant="ghost" icon="archive" label={`Archive ${account.name}`} onClick={actions.onArchive} />
        </div>
      </div>
    </article>
  );
}
