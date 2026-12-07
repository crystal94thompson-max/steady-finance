import { useState } from 'react';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';
import { TextInput, Toggle } from '../../components/fields';
import { REPORT_SECTIONS, type ReportConfig, type ReportSectionId, type ReportsPrefs } from '../../db/settings';
import type { FinanceData } from '../../finance/data';
import { deleteReportView, saveReportView } from '../../finance/reports/reportActions';
import { useToast } from '../../state/ToastContext';
import { useUndoToast } from '../calendar/EventDetails';

export const SECTION_LABELS: Record<ReportSectionId, string> = {
  insights: 'Insights', income: 'Income', spending: 'Spending', budgets: 'Budgets', bills: 'Bills', subscriptions: 'Subscriptions', debt: 'Debt', savings: 'Savings', netWorth: 'Net worth', habits: 'Habits',
};

/** Figures that can be switched off, by section. */
export const METRICS: Array<{ key: string; label: string }> = [
  { key: 'overview.income', label: 'Overview: income received' },
  { key: 'overview.spending', label: 'Overview: spending' },
  { key: 'overview.cashOut', label: 'Overview: money out of cash accounts' },
  { key: 'overview.transfers', label: 'Overview: transfers between your accounts' },
  { key: 'overview.debtPrincipal', label: 'Overview: debt principal repaid' },
  { key: 'overview.savings', label: 'Overview: added to savings goals' },
  { key: 'income.expected', label: 'Income: expected' },
  { key: 'income.trend', label: 'Income: 12-month history' },
  { key: 'spending.daily', label: 'Spending: average a day' },
  { key: 'spending.frequency', label: 'Spending: how often' },
  { key: 'spending.category', label: 'Spending: by category' },
  { key: 'spending.necessity', label: 'Spending: essential and planned' },
  { key: 'spending.merchant', label: 'Spending: by merchant' },
  { key: 'spending.account', label: 'Spending: by account' },
  { key: 'spending.largest', label: 'Spending: largest purchases' },
  { key: 'spending.trend', label: 'Spending: 12-month history' },
  { key: 'budgets.history', label: 'Budgets: history and patterns' },
];

/** The parts of the preferences a saved report keeps. */
export function configOf(p: ReportsPrefs): ReportConfig {
  const { mode, period, anchor, customFrom, customTo, compare, compareFrom, compareTo, sectionOrder, hiddenSections, hiddenMetrics, hiddenCharts, accountIds, excludedAccounts, categoryIds } = p;
  return { mode, period, anchor, customFrom, customTo, compare, compareFrom, compareTo, sectionOrder, hiddenSections, hiddenMetrics, hiddenCharts, accountIds, excludedAccounts, categoryIds };
}

/** Sections in the saved order, with any new ones added at the end. */
export function orderedSections(p: Pick<ReportConfig, 'sectionOrder'>): ReportSectionId[] {
  const known = p.sectionOrder.filter((s) => REPORT_SECTIONS.includes(s));
  return [...new Set([...known, ...REPORT_SECTIONS])];
}

const toggleIn = <T,>(list: T[], item: T, on: boolean) => (on ? [...new Set([...list, item])] : list.filter((x) => x !== item));

export function CustomizeDialog({ open, onClose, prefs, setPrefs, data }: { open: boolean; onClose: () => void; prefs: ReportsPrefs; setPrefs: (p: Partial<ReportsPrefs>) => void; data: FinanceData }) {
  const order = orderedSections(prefs);
  const move = (i: number, dir: -1 | 1) => {
    const next = [...order];
    const j = i + dir;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    setPrefs({ sectionOrder: next });
  };
  return (
    <Modal open={open} onClose={onClose} title="Customize the report" description="Choose what shows and in which order. Changes save straight away." size="lg" footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
      <div className="stack">
        <fieldset className="rp-fieldset">
          <legend>Sections</legend>
          <ol className="rp-order">
            {order.map((id, i) => (
              <li key={id} className="rp-order-row">
                <span className="rp-order-name">{SECTION_LABELS[id]}</span>
                <Toggle checked={!prefs.hiddenSections.includes(id)} onChange={(on) => setPrefs({ hiddenSections: toggleIn(prefs.hiddenSections, id, !on) })} label={`Show ${SECTION_LABELS[id]}`} />
                <Toggle checked={!prefs.hiddenCharts.includes(id)} onChange={(on) => setPrefs({ hiddenCharts: toggleIn(prefs.hiddenCharts, id, !on) })} label="Charts" />
                <span className="row">
                  <Button size="sm" icon="chevronUp" label={`Move ${SECTION_LABELS[id]} up`} onClick={() => move(i, -1)} disabled={i === 0} />
                  <Button size="sm" icon="chevronDown" label={`Move ${SECTION_LABELS[id]} down`} onClick={() => move(i, 1)} disabled={i === order.length - 1} />
                </span>
              </li>
            ))}
          </ol>
          <Button size="sm" variant="ghost" onClick={() => setPrefs({ sectionOrder: [...REPORT_SECTIONS], hiddenSections: [], hiddenCharts: [], hiddenMetrics: [] })}>Reset to the usual layout</Button>
        </fieldset>
        <fieldset className="rp-fieldset">
          <legend>Figures</legend>
          <div className="rp-metric-grid">
            {METRICS.map((m) => <Toggle key={m.key} checked={!prefs.hiddenMetrics.includes(m.key)} onChange={(on) => setPrefs({ hiddenMetrics: toggleIn(prefs.hiddenMetrics, m.key, !on) })} label={m.label} />)}
          </div>
        </fieldset>
        <SavedViews prefs={prefs} setPrefs={setPrefs} data={data} />
      </div>
    </Modal>
  );
}

/** Filters: limit to accounts, leave accounts out, or limit spending to categories. */
export function FiltersPanel({ prefs, setPrefs, data }: { prefs: ReportsPrefs; setPrefs: (p: Partial<ReportsPrefs>) => void; data: FinanceData }) {
  const accounts = data.accounts.filter((a) => !a.archived);
  const cats = data.categories.filter((c) => !c.archived && c.kind === 'expense' && !c.parentId);
  return (
    <div className="rp-filters">
      <fieldset className="rp-fieldset">
        <legend>Accounts</legend>
        <p className="muted small">Leave every box clear to include all accounts. “Leave out” removes an account from every figure.</p>
        <div className="chart-table-wrap" role="region" aria-label="Accounts in the report" tabIndex={0}>
          <table className="report-table">
            <caption className="visually-hidden">Accounts in the report</caption>
            <thead><tr><th scope="col">Account</th><th scope="col">Only these</th><th scope="col">Leave out</th></tr></thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id}>
                  <th scope="row">{a.name}</th>
                  <td><input type="checkbox" aria-label={`Only ${a.name}`} checked={prefs.accountIds.includes(a.id)} onChange={(e) => setPrefs({ accountIds: toggleIn(prefs.accountIds, a.id, e.target.checked), excludedAccounts: prefs.excludedAccounts.filter((x) => x !== a.id) })} /></td>
                  <td><input type="checkbox" aria-label={`Leave out ${a.name}`} checked={prefs.excludedAccounts.includes(a.id)} onChange={(e) => setPrefs({ excludedAccounts: toggleIn(prefs.excludedAccounts, a.id, e.target.checked), accountIds: prefs.accountIds.filter((x) => x !== a.id) })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </fieldset>
      <fieldset className="rp-fieldset">
        <legend>Spending categories</legend>
        <p className="muted small">Limit spending and budget figures to these categories. Leave clear for all.</p>
        <div className="rp-check-grid">
          {cats.map((c) => (
            <label key={c.id} className="rp-check-label"><input type="checkbox" checked={prefs.categoryIds.includes(c.id)} onChange={(e) => setPrefs({ categoryIds: toggleIn(prefs.categoryIds, c.id, e.target.checked) })} /> {c.name}</label>
          ))}
        </div>
      </fieldset>
      {(prefs.accountIds.length > 0 || prefs.excludedAccounts.length > 0 || prefs.categoryIds.length > 0) && <Button size="sm" variant="ghost" onClick={() => setPrefs({ accountIds: [], excludedAccounts: [], categoryIds: [] })}>Clear filters</Button>}
    </div>
  );
}

function SavedViews({ prefs, setPrefs, data }: { prefs: ReportsPrefs; setPrefs: (p: Partial<ReportsPrefs>) => void; data: FinanceData }) {
  const [name, setName] = useState('');
  const { notify } = useToast();
  const withUndo = useUndoToast();
  const views = data.reportViews.filter((v) => !v.archived);
  const save = async () => {
    try {
      const v = await saveReportView(name, configOf(prefs));
      setPrefs({ activeViewId: v.id });
      setName('');
      notify(`Saved “${v.name}”.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'That did not save.', { tone: 'danger' });
    }
  };
  return (
    <fieldset className="rp-fieldset">
      <legend>Saved reports</legend>
      {views.length === 0 ? <p className="muted small">Save this layout, period and filters to open them again later.</p> : (
        <ul className="rp-saved">
          {views.map((v) => (
            <li key={v.id}>
              <span>{v.name}{prefs.activeViewId === v.id && <span className="muted small"> (in use)</span>}</span>
              <span className="row">
                <Button size="sm" onClick={() => setPrefs({ ...(v.config as Partial<ReportConfig>), activeViewId: v.id })}>Use {v.name}</Button>
                <Button size="sm" variant="ghost" onClick={() => void withUndo(() => deleteReportView(v.id))}>Remove {v.name}</Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="row rp-add-row">
        <TextInput label="Name for this report" value={name} onChange={setName} placeholder="For example: Quarter, cards only" />
        <Button onClick={() => void save()} disabled={!name.trim()}>Save report</Button>
      </div>
    </fieldset>
  );
}
