import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { EmptyState, Notice } from '../../components/display';
import { DateInput, SegmentedControl, Select } from '../../components/fields';
import { PERIOD_LABELS, shiftPeriod } from '../../finance/reports/periods';
import type { ReportCompare, ReportPeriodKind, ReportSectionId } from '../../db/settings';
import type { FinanceData } from '../../finance/data';
import { buildReports, changeText, type ReportBundle } from '../../finance/reports/bundle';
import { reportCsv, reportDocument, reportPdfLines } from '../../finance/reports/exports';
import { refreshSnapshots } from '../../finance/reports/reportActions';
import { useFinanceData } from '../../hooks/useFinanceData';
import { today as todayISO } from '../../lib/dates';
import { downloadBytes, downloadText } from '../../lib/download';
import { buildPdf } from '../../lib/pdf';
import { useSettings } from '../../state/SettingsContext';
import { ModulePage } from '../ModulePlaceholder';
import { CustomizeDialog, FiltersPanel, SECTION_LABELS, orderedSections } from './CustomizeDialog';
import { HabitsPanel } from './HabitsPanel';
import { DrillDown, useReportPrefs, type DrillRequest } from './reportUi';
import { ReviewPanel } from './ReviewPanel';
import {
  BillsSection, BudgetsSection, DebtSection, IncomeSection, InsightsSection, NetWorthSection, OverviewSection, SavingsSection, SpendingSection, SubscriptionsSection, type SectionProps,
} from './sections';
import { SimpleView } from './SimpleView';

type Tab = 'report' | 'review' | 'habits';

const COMPARE_OPTIONS: Array<{ value: ReportCompare; label: string }> = [
  { value: 'previous', label: 'The period before' },
  { value: 'year_ago', label: 'The same period a year earlier' },
  { value: 'custom', label: 'Dates I choose' },
  { value: 'none', label: 'No comparison' },
];

const SECTIONS: Record<Exclude<ReportSectionId, 'habits'>, (p: SectionProps) => ReactNode> = {
  insights: InsightsSection, income: IncomeSection, spending: SpendingSection, budgets: BudgetsSection, bills: BillsSection,
  subscriptions: SubscriptionsSection, debt: DebtSection, savings: SavingsSection, netWorth: NetWorthSection,
};

/** Reports: a short summary or the full report, the monthly review, and optional habits. */
export function ReportsPage() {
  const data = useFinanceData();
  const { settings } = useSettings();
  const [params, setParams] = useSearchParams();
  const tab = (['report', 'review', 'habits'].includes(params.get('view') ?? '') ? params.get('view') : 'report') as Tab;
  const setTab = (t: Tab) => setParams(t === 'report' ? {} : { view: t }, { replace: true });

  // Keep month-end figures (this month's so far; last month's once).
  useEffect(() => {
    void refreshSnapshots({ today: todayISO(), weekStartsOn: settings.weekStartsOn, warnAtBps: settings.spending.warnAtBps }).catch(() => undefined);
  }, [settings.weekStartsOn, settings.spending.warnAtBps]);

  if (!data) return <ModulePage moduleId="reports"><p className="muted">Loading…</p></ModulePage>;
  const hasAnything = data.accounts.some((a) => !a.archived) || data.transactions.some((t) => !t.archived) || data.bills.some((b) => !b.archived) || data.incomeSources.some((s) => !s.archived) || data.debts.some((d) => !d.archived) || data.goals.some((g) => !g.archived) || data.subscriptions.some((s) => !s.archived);
  if (!hasAnything) {
    return (
      <ModulePage moduleId="reports">
        <Card><EmptyState icon="chart" title="Nothing to report yet">Add accounts, income, bills or a few transactions and this page will sum them up in plain language.</EmptyState></Card>
      </ModulePage>
    );
  }
  return (
    <ModulePage moduleId="reports">
      <nav className="view-tabs no-print" aria-label="Report views">
        <button type="button" className="view-tab" aria-current={tab === 'report' ? 'page' : undefined} onClick={() => setTab('report')}>Report</button>
        <button type="button" className="view-tab" aria-current={tab === 'review' ? 'page' : undefined} onClick={() => setTab('review')}>Monthly review</button>
        {settings.reports.habitsEnabled && <button type="button" className="view-tab" aria-current={tab === 'habits' ? 'page' : undefined} onClick={() => setTab('habits')}>Habits</button>}
      </nav>
      {tab === 'review' && <ReviewPanel data={data} />}
      {tab === 'habits' && settings.reports.habitsEnabled && <HabitsPanel data={data} />}
      {(tab === 'report' || (tab === 'habits' && !settings.reports.habitsEnabled)) && <ReportView data={data} />}
    </ModulePage>
  );
}

function ReportView({ data }: { data: FinanceData }) {
  const { settings, moneyText } = useSettings();
  const [prefs, setPrefs] = useReportPrefs();
  const [drill, setDrill] = useState<DrillRequest | null>(null);
  const [customizing, setCustomizing] = useState(false);
  const location = useLocation();
  const today = todayISO();
  const ctx = { today, weekStartsOn: settings.weekStartsOn, warnAtBps: settings.spending.warnAtBps, money: moneyText, locale: settings.locale };
  const b = useMemo(() => buildReports(data, prefs, ctx), [data, prefs, today, settings.weekStartsOn, settings.spending.warnAtBps, moneyText, settings.locale]); // eslint-disable-line react-hooks/exhaustive-deps

  // A link to a section ("/reports#budgets") opens the detailed report there.
  const hash = location.hash.replace('#', '');
  useEffect(() => {
    if (!hash) return;
    if (prefs.mode !== 'detailed') setPrefs({ mode: 'detailed' });
    const t = window.setTimeout(() => document.getElementById(`rp-${hash}`)?.scrollIntoView({ block: 'start' }), 50);
    return () => window.clearTimeout(t);
  }, [hash]); // eslint-disable-line react-hooks/exhaustive-deps

  const pctx = { weekStartsOn: settings.weekStartsOn, incomeSources: data.incomeSources, locale: settings.locale };
  const step = (dir: -1 | 1) => {
    const next = shiftPeriod(b.range, dir, today, pctx);
    if (prefs.period === 'custom') setPrefs({ customFrom: next.from, customTo: next.to, activeViewId: '' });
    else setPrefs({ anchor: next.from, activeViewId: '' });
  };
  const isCurrent = b.range.from <= today && b.range.to >= today;
  const sections = orderedSections(prefs).filter((id) => !prefs.hiddenSections.includes(id) && (id !== 'habits' || prefs.habitsEnabled));
  const accountNames = prefs.accountIds.map((id) => data.accounts.find((a) => a.id === id)?.name).filter((n): n is string => Boolean(n));
  const doc = () => reportDocument(b, { sections: prefs.mode === 'simple' ? [] : sections, hidden: prefs.hiddenSections, money: moneyText, accountNames });
  const fileBase = `steady-report-${b.range.from}-to-${b.range.to}`;
  const filterCount = prefs.accountIds.length + prefs.excludedAccounts.length + prefs.categoryIds.length;

  const sectionProps = (id: ReportSectionId): SectionProps => ({ data, b, chart: !prefs.hiddenCharts.includes(id), hidden: new Set(prefs.hiddenMetrics), onDrill: setDrill, comparing: Boolean(b.compare) });
  const collapsed = new Set(prefs.collapsed);
  const setOpen = (id: string, open: boolean) => setPrefs({ collapsed: open ? prefs.collapsed.filter((c) => c !== id) : [...new Set([...prefs.collapsed, id])] });

  return (
    <div className="stack rp-report">
      <div className="rp-toolbar no-print">
        <div className="row rp-period">
          <Select label="Period" showOptional={false} value={prefs.period} onChange={(v) => setPrefs({ period: v as ReportPeriodKind, anchor: '', activeViewId: '' })} options={(Object.keys(PERIOD_LABELS) as ReportPeriodKind[]).map((k) => ({ value: k, label: PERIOD_LABELS[k] }))} />
          {prefs.period === 'custom' && (
            <>
              <DateInput label="From" showOptional={false} value={b.range.from} onChange={(v) => setPrefs({ customFrom: v, activeViewId: '' })} />
              <DateInput label="To" showOptional={false} value={b.range.to} onChange={(v) => setPrefs({ customTo: v, activeViewId: '' })} />
            </>
          )}
          <Select label="Compare with" showOptional={false} value={prefs.compare} onChange={(v) => setPrefs({ compare: v as ReportCompare, activeViewId: '' })} options={COMPARE_OPTIONS} />
          {prefs.compare === 'custom' && (
            <>
              <DateInput label="Compare from" showOptional={false} value={prefs.compareFrom || null} onChange={(v) => setPrefs({ compareFrom: v })} />
              <DateInput label="Compare to" showOptional={false} value={prefs.compareTo || null} onChange={(v) => setPrefs({ compareTo: v })} />
            </>
          )}
          <SegmentedControl label="Show" value={prefs.mode} onChange={(v) => setPrefs({ mode: v })} options={[{ value: 'simple', label: 'Summary' }, { value: 'detailed', label: 'Detailed' }]} />
        </div>
        <div className="row-between rp-nav">
          <div className="row">
            <Button size="sm" icon="chevronLeft" label="Previous period" onClick={() => step(-1)} />
            <h2 className="rp-period-label" aria-live="polite">{b.range.label}</h2>
            <Button size="sm" icon="chevronRight" label="Next period" onClick={() => step(1)} />
            {!isCurrent && prefs.period !== 'custom' && <Button size="sm" variant="ghost" onClick={() => setPrefs({ anchor: '' })}>This period</Button>}
          </div>
          <div className="row">
            {prefs.mode === 'detailed' && <Button size="sm" icon="sliders" onClick={() => setCustomizing(true)}>Customize</Button>}
            <Button size="sm" icon="download" onClick={() => downloadText(`${fileBase}.csv`, reportCsv(doc()), 'text/csv')}>Export CSV</Button>
            <Button size="sm" icon="download" onClick={() => { const d = doc(); downloadBytes(`${fileBase}.pdf`, buildPdf(reportPdfLines(d, moneyText), { title: d.title }), 'application/pdf'); }}>Export PDF</Button>
            <Button size="sm" icon="receipt" onClick={() => window.print()}>Print</Button>
          </div>
        </div>
      </div>
      <h2 className="print-only">{`Steady report: ${b.range.label}`}</h2>
      {(b.range.partial || b.range.fallback || b.filtered) && (
        <p className="small muted rp-notes">
          {b.range.partial && 'This period is not over yet: figures are so far. '}
          {b.range.fallback && `${b.range.fallback} `}
          {b.filtered && `Filtered (${filterCount} ${filterCount === 1 ? 'choice' : 'choices'}). `}
          <span className="visually-hidden">{b.range.from} to {b.range.to}</span>
        </p>
      )}
      <CollapsibleSection title="Filters" storageId="reports-filters" defaultOpen={false} headingLevel={3} meta={filterCount ? `${filterCount} active` : 'All accounts and categories'}>
        <FiltersPanel prefs={prefs} setPrefs={setPrefs} data={data} />
      </CollapsibleSection>

      {prefs.mode === 'simple' ? <SimpleView data={data} b={b} onDetailed={() => setPrefs({ mode: 'detailed' })} /> : (
        <>
          <Card title="Overview" headingLevel={2} description={b.compare ? `Compared with ${b.compare.range.label}.` : undefined}>
            <OverviewSection {...sectionProps('insights')} />
            {b.compare && <ComparisonTable b={b} />}
          </Card>
          {sections.map((id) => (
            <div key={id} id={`rp-${id}`} className="rp-section">
              <CollapsibleSection title={SECTION_LABELS[id]} headingLevel={2} open={!collapsed.has(id)} onOpenChange={(o) => setOpen(id, o)}>
                {id === 'habits' ? <HabitsPanel data={data} /> : <SectionBody id={id} props={sectionProps(id)} />}
              </CollapsibleSection>
            </div>
          ))}
          {sections.length === 0 && <Notice tone="info">Every section is hidden. Use Customize to show some.</Notice>}
        </>
      )}
      <DrillDown data={data} request={drill} onClose={() => setDrill(null)} />
      <CustomizeDialog open={customizing} onClose={() => setCustomizing(false)} prefs={prefs} setPrefs={setPrefs} data={data} />
    </div>
  );
}

function SectionBody({ id, props }: { id: Exclude<ReportSectionId, 'habits'>; props: SectionProps }) {
  const Section = SECTIONS[id];
  return <Section {...props} />;
}

function ComparisonTable({ b }: { b: ReportBundle }) {
  const { moneyText } = useSettings();
  if (!b.compare) return null;
  const a = b.current.flows;
  const c = b.compare.flows;
  const rows: Array<[string, number, number]> = [
    ['Income received', b.current.incomeCents, b.compare.incomeCents],
    ['Spending', a.spendingCents, c.spendingCents],
    ['Money out of cash accounts', a.cashOutflowsCents, c.cashOutflowsCents],
    ['Transfers between your accounts', a.internalTransfersCents, c.internalTransfersCents],
    ['Debt principal repaid', a.debtPrincipalCents, c.debtPrincipalCents],
    ['Added to savings goals', a.savingsContributionsCents, c.savingsContributionsCents],
  ];
  return (
    <details className="rp-evidence">
      <summary>Side by side with {b.compare.range.label}</summary>
      <div className="chart-table-wrap" role="region" aria-label="Comparison of two periods" tabIndex={0}>
      <table className="report-table">
        <caption className="visually-hidden">Comparison of two periods</caption>
        <thead><tr><th scope="col">Figure</th><th scope="col" className="num">{b.range.label}</th><th scope="col" className="num">{b.compare.range.label}</th><th scope="col">Difference</th></tr></thead>
        <tbody>{rows.map(([label, now, before]) => <tr key={label}><th scope="row">{label}</th><td className="num">{moneyText(now)}</td><td className="num">{moneyText(before)}</td><td className="small">{changeText(now, before, moneyText)}</td></tr>)}</tbody>
      </table>
      </div>
    </details>
  );
}
