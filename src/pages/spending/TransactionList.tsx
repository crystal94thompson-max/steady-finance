import { useMemo, useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, EmptyState, StatusBadge } from '../../components/display';
import { SegmentedControl, Select, TextInput, Toggle } from '../../components/fields';
import { NECESSITY_OPTIONS, PLANNED_OPTIONS } from '../../db/entities';
import type { SpendingFilters } from '../../db/settings';
import type { Transaction } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { categoryOf, mapById, RANGE_LABELS, rangeFor, refundableCents, spendingRows, totalsOf, type RangeKey } from '../../finance/spending';
import { duplicateTransaction } from '../../finance/spendingActions';
import { DuplicateError } from '../../finance/actions';
import { today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { accountOptions, CategoryDot, displaySign, KIND_LABELS, mainCategoryOptions, useSpendingPrefs } from './spendingUi';
import { useUndoToast } from './TransactionDialogs';

export interface RowHandlers {
  onEdit: (tx: Transaction) => void;
  onSplit: (tx: Transaction) => void;
  onRefund: (tx: Transaction) => void;
  onDelete: (tx: Transaction) => void;
}

const EMPTY: SpendingFilters = { search: '', categoryId: '', accountId: '', status: '', necessity: '', planned: '', tag: '', range: 'this-month', showAll: false };

function activeCount(f: SpendingFilters): number {
  return [f.categoryId, f.accountId, f.status, f.necessity, f.planned, f.tag].filter(Boolean).length + (f.showAll ? 1 : 0);
}

export function filterTransactions(data: FinanceData, f: SpendingFilters, today: string, weekStartsOn: 0 | 1): Transaction[] {
  const range = rangeFor(f.range || 'this-month', today, weekStartsOn);
  const cats = mapById(data.categories);
  const txById = mapById(data.transactions);
  const search = f.search.trim().toLowerCase();
  return data.transactions
    .filter((t) => {
      if (t.archived || t.date < range.start || t.date > range.end) return false;
      if (!f.showAll && t.kind !== 'expense' && t.kind !== 'refund') return false;
      const { categoryId } = categoryOf(t, cats, txById);
      if (f.categoryId && (f.categoryId === 'none' ? categoryId : categoryId !== f.categoryId)) return false;
      if (f.accountId && t.accountId !== f.accountId && t.transferAccountId !== f.accountId) return false;
      if (f.status && t.status !== f.status) return false;
      if (f.necessity && t.necessity !== f.necessity) return false;
      if (f.planned && t.planned !== f.planned) return false;
      if (f.tag && !(t.tags ?? []).some((x) => x.toLowerCase() === f.tag.toLowerCase())) return false;
      if (search) {
        const hay = [t.description, t.notes ?? '', ...(t.tags ?? []), cats.get(t.categoryId ?? '')?.name ?? ''].join(' ').toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

export function TransactionList({ data, handlers }: { data: FinanceData; handlers: RowHandlers }) {
  const { settings } = useSettings();
  const [prefs, setPrefs] = useSpendingPrefs();
  const f = { ...EMPTY, ...prefs.filters };
  const setFilters = (c: Partial<SpendingFilters>) => setPrefs({ filters: { ...f, ...c } });
  const today = todayISO();
  const [showFilters, setShowFilters] = useState(activeCount(f) > 0);
  const [limit, setLimit] = useState(100);
  const list = useMemo(() => filterTransactions(data, f, today, settings.weekStartsOn), [data, f, today, settings.weekStartsOn]);
  const range = rangeFor(f.range || 'this-month', today, settings.weekStartsOn);
  const totals = totalsOf(spendingRows(list, data.categories, range.start, range.end));
  const tags = [...new Set(data.transactions.flatMap((t) => t.tags ?? []))].sort();
  const count = activeCount(f);

  return (
    <section className="stack" aria-labelledby="tx-list-heading">
      <h2 id="tx-list-heading" className="section-title">Transactions</h2>
      <div className="bills-controls">
        <TextInput label="Search" type="search" value={f.search} onChange={(v) => setFilters({ search: v })} placeholder="Merchant, note, tag or category" />
        <Select label="Dates" value={f.range || 'this-month'} onChange={(v) => setFilters({ range: v })} options={(Object.keys(RANGE_LABELS) as RangeKey[]).map((k) => ({ value: k, label: RANGE_LABELS[k] }))} />
        <SegmentedControl label="Show" value={prefs.groupBy} onChange={(v) => setPrefs({ groupBy: v })} options={[{ value: 'date', label: 'By date' }, { value: 'category', label: 'By category' }]} />
        <Button variant="ghost" icon="filter" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters} aria-controls="spending-filters">Filters{count ? ` (${count})` : ''}</Button>
      </div>
      {showFilters && (
        <Card id="spending-filters" title="Filters" headingLevel={3}>
          <div className="form-grid">
            <Select label="Category" value={f.categoryId} onChange={(v) => setFilters({ categoryId: v })} placeholder="Any category" options={[...mainCategoryOptions(data.categories), { value: 'none', label: 'No category' }]} />
            <Select label="Account" value={f.accountId} onChange={(v) => setFilters({ accountId: v })} placeholder="Any account" options={accountOptions(data.accounts)} />
            <Select label="Status" value={f.status} onChange={(v) => setFilters({ status: v })} placeholder="Pending and cleared" options={[{ value: 'pending', label: 'Pending' }, { value: 'cleared', label: 'Cleared' }]} />
            <Select label="Essential or discretionary" value={f.necessity} onChange={(v) => setFilters({ necessity: v })} placeholder="Any" options={NECESSITY_OPTIONS} />
            <Select label="Planned or unplanned" value={f.planned} onChange={(v) => setFilters({ planned: v })} placeholder="Any" options={PLANNED_OPTIONS} />
            {tags.length > 0 && <Select label="Tag" value={f.tag} onChange={(v) => setFilters({ tag: v })} placeholder="Any tag" options={tags.map((t) => ({ value: t, label: t }))} />}
          </div>
          <Toggle label="Also show transfers, income and corrections" checked={f.showAll} onChange={(v) => setFilters({ showAll: v })} help="These never count as spending." />
          <div className="form-actions"><Button variant="ghost" onClick={() => setFilters({ ...EMPTY, range: f.range, search: f.search })}>Clear filters</Button></div>
        </Card>
      )}
      <p className="small muted" aria-live="polite">
        {list.length} {list.length === 1 ? 'entry' : 'entries'} · spent <Amount cents={totals.total} />
        {totals.pending !== 0 && <> (<Amount cents={totals.pending} /> of it pending)</>}
      </p>
      {list.length === 0 ? (
        <Card>
          <EmptyState icon="cart" title={data.transactions.length ? 'Nothing matches' : 'No spending yet'}>
            {data.transactions.length ? 'Try another date range, or clear the search and filters.' : 'Use quick entry above. Only the amount, merchant, account and category are needed.'}
          </EmptyState>
        </Card>
      ) : prefs.groupBy === 'category' ? (
        <CategoryGroups list={list} data={data} handlers={handlers} />
      ) : (
        <>
          <ul className="bill-list tx-list">{list.slice(0, limit).map((t) => <TransactionRow key={t.id} tx={t} data={data} handlers={handlers} />)}</ul>
          {list.length > limit && <Button variant="ghost" onClick={() => setLimit((l) => l + 100)}>Show more ({list.length - limit} left)</Button>}
        </>
      )}
    </section>
  );
}

function CategoryGroups({ list, data, handlers }: { list: Transaction[]; data: FinanceData; handlers: RowHandlers }) {
  const [prefs, setPrefs] = useSpendingPrefs();
  const cats = mapById(data.categories);
  const txById = mapById(data.transactions);
  const groups = new Map<string, Transaction[]>();
  for (const t of list) {
    const key = t.kind === 'expense' || t.kind === 'refund' ? categoryOf(t, cats, txById).categoryId ?? 'none' : 'other';
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const order = (key: string) => (key === 'none' ? 1e6 : key === 'other' ? 1e6 + 1 : cats.get(key)?.sortOrder ?? 0);
  return (
    <>
      {[...groups.entries()].sort((a, b) => order(a[0]) - order(b[0])).map(([key, items]) => {
        const cat = cats.get(key);
        const label = key === 'none' ? 'No category' : key === 'other' ? 'Transfers, income and corrections' : cat?.name ?? 'No category';
        const rows = spendingRows(items, data.categories, '0000-01-01', '9999-12-31');
        const groupKey = `tx:${key}`;
        return (
          <CollapsibleSection key={key} id={`tx-group-${key}`} headingLevel={3} title={<span className="row-inline"><CategoryDot category={cat} />{label}</span>}
            meta={<>{items.length} · <Amount cents={totalsOf(rows).total} /></>}
            open={!prefs.collapsed.includes(groupKey)}
            onOpenChange={(open) => setPrefs({ collapsed: open ? prefs.collapsed.filter((k) => k !== groupKey) : [...prefs.collapsed, groupKey] })}>
            <ul className="bill-list tx-list">{items.map((t) => <TransactionRow key={t.id} tx={t} data={data} handlers={handlers} />)}</ul>
          </CollapsibleSection>
        );
      })}
    </>
  );
}

export function TransactionRow({ tx, data, handlers, compact, leading }: { tx: Transaction; data: FinanceData; handlers: RowHandlers; compact?: boolean; leading?: ReactNode }) {
  const { date } = useSettings();
  const { notify } = useToast();
  const undoToast = useUndoToast();
  const [menu, setMenu] = useState(false);
  const cats = mapById(data.categories);
  const { categoryId, subcategoryId } = categoryOf(tx, cats, mapById(data.transactions));
  const cat = categoryId ? cats.get(categoryId) : undefined;
  const sub = subcategoryId ? cats.get(subcategoryId) : undefined;
  const account = data.accounts.find((a) => a.id === tx.accountId)?.name;
  const sign = displaySign(tx);
  const purchase = tx.kind === 'expense';
  const linked = tx.linkedTable && tx.linkedId ? (tx.linkedTable === 'bills' ? data.bills : tx.linkedTable === 'subscriptions' ? data.subscriptions : tx.linkedTable === 'debts' ? data.debts : []).find((r) => r.id === tx.linkedId) : undefined;
  const menuId = `tx-menu-${tx.id}`;

  const duplicate = async (allow = false) => {
    setMenu(false);
    try {
      const { transaction, undo } = await duplicateTransaction(tx.id, { allowDuplicate: allow });
      undoToast(`Copied ${transaction.description} to today.`, undo);
    } catch (e) {
      if (e instanceof DuplicateError) notify(`${e.message}`, { tone: 'warning', action: { label: 'Copy anyway', onClick: () => void duplicate(true) } });
      else notify(e instanceof Error ? e.message : 'That could not be copied.', { tone: 'danger' });
    }
  };

  return (
    <li className={`bill-row tx-row${tx.status === 'pending' ? ' is-pending' : ''}${leading ? ' has-leading' : ''}`}>
      <div className="sub-row-main">
        {leading}
        <CategoryDot category={cat} />
        <div className="bill-row-main">
          <button type="button" className="link-button bill-name" onClick={() => handlers.onEdit(tx)}>{tx.description}</button>
          <span className="muted small">
            {date(tx.date)}{account ? ` · ${account}` : ''}
            {tx.kind === 'expense' || tx.kind === 'refund' ? ` · ${cat ? cat.name : 'No category'}${sub ? ` › ${sub.name}` : ''}` : ` · ${KIND_LABELS[tx.kind]}`}
            {linked ? ` · ${'name' in linked ? linked.name : ''}` : ''}
          </span>
          {!compact && (
            <span className="tx-badges">
              {tx.status === 'pending' && <StatusBadge tone="warning" icon="clock">Pending</StatusBadge>}
              {tx.kind === 'refund' && <StatusBadge tone="success">Refund</StatusBadge>}
              {tx.splitGroupId && <StatusBadge tone="info">Split</StatusBadge>}
              {tx.needsReview && <StatusBadge tone="info">To review</StatusBadge>}
              {tx.necessity === 'essential' && <StatusBadge tone="neutral">Essential</StatusBadge>}
              {tx.planned === 'unplanned' && <StatusBadge tone="neutral">Unplanned</StatusBadge>}
              {(tx.attachments ?? []).length > 0 && <StatusBadge tone="neutral">Receipt</StatusBadge>}
              {(tx.tags ?? []).map((t) => <span key={t} className="tag">#{t}</span>)}
            </span>
          )}
        </div>
      </div>
      <div className={`bill-row-amount tx-amount${sign > 0 ? ' is-in' : ''}`}>
        <Amount cents={sign === 0 ? tx.amountCents : sign * Math.abs(tx.amountCents)} signDisplay={sign === 0 ? 'auto' : 'exceptZero'} />
      </div>
      <div className="bill-row-actions tx-actions">
        <Button size="sm" variant="ghost" onClick={() => handlers.onEdit(tx)} aria-label={`Edit ${tx.description}`}>Edit</Button>
        <Button size="sm" variant="ghost" icon="more" aria-expanded={menu} aria-controls={menuId} onClick={() => setMenu((m) => !m)} label={`More for ${tx.description}`} />
        {menu && (
          <div id={menuId} className="tx-menu" role="group" aria-label={`Actions for ${tx.description}`}>
            {purchase && <Button size="sm" variant="ghost" onClick={() => { setMenu(false); handlers.onSplit(tx); }}>Split</Button>}
            <Button size="sm" variant="ghost" onClick={() => void duplicate()}>Copy to today</Button>
            {purchase && refundableCents(tx, data.transactions) > 0 && <Button size="sm" variant="ghost" onClick={() => { setMenu(false); handlers.onRefund(tx); }}>Record refund</Button>}
            <Button size="sm" variant="ghost" onClick={() => { setMenu(false); handlers.onDelete(tx); }}>Delete</Button>
          </div>
        )}
      </div>
    </li>
  );
}
