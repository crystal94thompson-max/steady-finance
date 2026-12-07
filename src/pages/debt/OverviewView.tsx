import { fieldLabel } from '../../finance/dataStatus';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Amount, EmptyState, Notice, ProgressBar, StatCard } from '../../components/display';
import type { FinanceData } from '../../finance/data';
import { markCelebrated } from '../../finance/debtActions';
import { creditUtilization, type DebtView } from '../../finance/debtMath';
import { DEBT_TYPE_LABELS } from '../../finance/debtTypes';
import { useSettings } from '../../state/SettingsContext';
import { AssumptionsNote } from './PlanView';
import { durationLabel, GROUP_TITLES, METHOD_LABELS, monthLabel, pct, useDebtPrefs, type DebtModel } from './debtUi';

/** The big picture: what is owed, what is repaid, what is required, and when it could be done. */
export function OverviewView({ data, model, onPay, onAdd, onShowPlan }: {
  data: FinanceData; model: DebtModel; onPay: (debtId: string) => void; onAdd: () => void; onShowPlan: () => void;
}) {
  const { money } = useSettings();
  const [prefs, setPrefs] = useDebtPrefs();
  const { overview: o, projection: p, priority, strategy } = model;
  const credit = creditUtilization(data, model.today);
  const fresh = data.debtMilestones.filter((m) => !m.archived && m.enabled && m.achievedAt && !m.celebratedAt);

  if (model.views.length === 0) {
    return (
      <Card>
        <EmptyState icon="scale" title="No debts yet" action={<Button variant="primary" icon="plus" onClick={onAdd}>Add a debt</Button>}>
          Add what you owe: a card, a loan, a payment plan or a medical bill. The amount and the minimum payment are enough to start.
        </EmptyState>
      </Card>
    );
  }

  const celebration = prefs.celebrations && fresh.length > 0 && (
    <Notice tone="success" title={fresh.length === 1 ? `Milestone reached: ${fresh[0].label}` : `${fresh.length} milestones reached`}
      actions={<Button size="sm" variant="ghost" onClick={() => void markCelebrated(fresh.map((m) => m.id))}>Dismiss</Button>}>
      {fresh.length > 1 ? fresh.map((m) => m.label).join(', ') + '. ' : ''}Every payment counts.
    </Notice>
  );

  if (prefs.focusMode) {
    return (
      <section className="stack" aria-labelledby="debt-focus-heading">
        <div className="row wrap between">
          <h2 id="debt-focus-heading" className="section-title">One debt at a time</h2>
          <Button size="sm" variant="ghost" icon="list" onClick={() => setPrefs({ focusMode: false })}>Show everything</Button>
        </div>
        {celebration}
        {priority ? <FocusCard view={priority} model={model} onPay={onPay} /> : <Notice tone="success" title="Nothing to focus on">Every debt is paid off or paused.</Notice>}
        <p className="small muted">Every other debt still gets its required payment. Extra money goes here first, by {strategy ? `your plan (${METHOD_LABELS[strategy.method].toLowerCase()})` : 'highest rate first'}.</p>
      </section>
    );
  }

  return (
    <section className="stack" aria-labelledby="debt-overview-heading">
      <h2 id="debt-overview-heading" className="visually-hidden">Overview</h2>
      {celebration}
      <div className="stat-grid">
        <StatCard icon="scale" label="Owed now" value={<Amount cents={o.balanceCents} />} hint={`Started at ${money(o.startCents)}`} />
        <StatCard icon="check" label="Repaid so far" value={<Amount cents={o.paidCents} />} hint={o.unclassifiedCents ? `${money(o.principalPaidCents)} principal known` : `${money(o.principalPaidCents)} principal`} />
        <StatCard icon="receipt" label="Interest paid" value={<Amount cents={o.interestPaidCents} />} hint={o.unclassifiedCents ? `${money(o.unclassifiedCents)} not split yet` : 'From split payments'} />
        <StatCard icon="calendar" label="Required this month" value={<Amount cents={o.requiredCents} />} hint={o.extraMonthlyCents ? `Plus ${money(o.extraMonthlyCents)} extra in your plan` : 'No extra planned'} />
      </div>
      <Card title="Overall progress" headingLevel={3}>
        <ProgressBar value={o.progress} label={`${pct(o.progress)} of your starting debt is paid off`} />
        <p className="small">{pct(o.progress)} of what you started with is gone.</p>
        {model.gaps.length > 0 ? (
          <Notice tone="info" title="Payoff dates need a few more details">
            Fill in {model.gaps.map((g) => `${g.view.debt.name} (${g.fields.map(fieldLabel).join(', ')})`).join('; ')} and the estimate will appear. Nothing is guessed until then.
          </Notice>
        ) : (
        <p className="debt-free">
          <span className="muted small">Estimated debt-free</span>{' '}
          <strong>{p.debtFreeMonth ? monthLabel(p.debtFreeMonth) : 'Not with the current payments'}</strong>
          {p.months != null && <span className="muted small"> ({durationLabel(p.months)}, about {money(p.totalInterestCents)} more interest)</span>}
        </p>
        )}
        <p className="small muted">
          An estimate, using {strategy ? `your plan “${strategy.name}”` : 'the required payments only'}. <Button size="sm" variant="ghost" onClick={onShowPlan}>{strategy ? 'Change the plan' : 'Make a plan'}</Button>
        </p>
        {p.neverPaysOff.length > 0 && <Notice tone="warning" title="Some payments do not cover the interest">{p.neverPaysOff.map((id) => model.views.find((v) => v.debt.id === id)?.debt.name).join(', ')}: at today’s payment the balance would not go down.</Notice>}
        <AssumptionsNote />
      </Card>
      <div className="debt-groups">
        {(['revolving', 'installment', 'other'] as const).map((g) => o[g].count > 0 && (
          <Card key={g} title={GROUP_TITLES[g]} headingLevel={3}>
            <p className="report-big"><Amount cents={o[g].balanceCents} /></p>
            <p className="small muted">{o[g].count} {o[g].count === 1 ? 'debt' : 'debts'} · {money(o[g].requiredCents)} required this month</p>
            <ul className="debt-mini-list">
              {model.views.filter((v) => v.group === g && v.debt.status !== 'closed').map((v) => (
                <li key={v.debt.id}>
                  <span>{v.debt.name}</span>
                  <span className="num"><Amount cents={v.balanceCents} /></span>
                  <ProgressBar value={v.progress} label={`${v.debt.name}: ${pct(v.progress)} paid off`} />
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
      <div className="debt-groups">
        <Card title="Available credit" headingLevel={3} description="Room left on cards and credit lines. This is borrowing, not money you have.">
          <p className="report-big">{credit.limitCents ? <Amount cents={credit.availableCents} /> : '—'}</p>
          <p className="small muted">{credit.limitCents ? `${pct(credit.utilization)} of ${money(credit.limitCents)} in limits is used.` : 'Add credit limits to see this.'}</p>
        </Card>
        <Card title="Cash in your accounts" headingLevel={3} description="Checking, savings and cash you track. Kept separate from credit.">
          <p className="report-big"><Amount cents={model.cashCents} /></p>
        </Card>
      </div>
      {priority && (
        <Card title="Where extra money goes first" headingLevel={3}>
          <p>{priority.debt.name} <span className="muted small">({DEBT_TYPE_LABELS[priority.debt.debtType]}, {money(priority.balanceCents)} owed)</span></p>
          <div className="row wrap">
            <Button size="sm" icon="plus" onClick={() => onPay(priority.debt.id)}>Record a payment</Button>
            <Button size="sm" variant="ghost" icon="focus" onClick={() => setPrefs({ focusMode: true })}>Focus on this debt</Button>
          </div>
        </Card>
      )}
    </section>
  );
}

function FocusCard({ view: v, model, onPay }: { view: DebtView; model: DebtModel; onPay: (debtId: string) => void }) {
  const { money, date } = useSettings();
  const payoff = model.projection.perDebt.find((d) => d.id === v.debt.id);
  const next = v.nextInstallment?.dueDate ?? v.debt.nextDueDate;
  return (
    <Card title={v.debt.name} headingLevel={3} description={DEBT_TYPE_LABELS[v.debt.debtType]}>
      <p className="report-big"><Amount cents={v.balanceCents} /> <span className="muted small">owed</span></p>
      <ProgressBar value={v.progress} label={`${v.debt.name}: ${pct(v.progress)} paid off`} />
      <p className="small">{pct(v.progress)} paid off{payoff?.payoffMonth ? `. Estimated paid off in ${monthLabel(payoff.payoffMonth)}` : ''}.</p>
      {next && <p>Next payment: <strong>{money(v.nextInstallment?.remainingCents ?? v.requiredCents)}</strong> by {date(next)}{v.debt.autopay ? ' (paid automatically)' : ''}.</p>}
      <div className="row wrap">
        <Button variant="primary" icon="plus" onClick={() => onPay(v.debt.id)}>Record a payment</Button>
      </div>
    </Card>
  );
}
