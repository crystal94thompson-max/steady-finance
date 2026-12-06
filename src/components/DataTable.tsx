import { useMemo, useState, type ReactNode } from 'react';
import { applyQuery, compareValues, type SortDirection } from '../lib/query';
import { Button } from './Button';
import { EmptyState } from './display';
import { Select } from './fields';
import { Icon } from './Icon';

export interface Column<T> {
  key: string;
  label: string;
  render?: (row: T) => ReactNode;
  /** Value used for sorting (defaults to row[key]). Return null to sort blanks last. */
  sortValue?: (row: T) => unknown;
  sortable?: boolean;
  align?: 'start' | 'end';
  /** Hide on small screens to keep cards short. */
  hideOnMobile?: boolean;
}

export interface FilterDef {
  key: string;
  label: string;
  options: Array<{ value: string; label: string }>;
}

interface DataTableProps<T extends { id: string; archived?: number }> {
  caption: string;
  rows: T[];
  columns: Column<T>[];
  searchFields?: string[];
  /** Extra text to search per row (e.g. names of linked records). */
  searchText?: (row: T) => string;
  filters?: FilterDef[];
  defaultSort?: { key: string; direction: SortDirection };
  rowActions?: (row: T) => ReactNode;
  emptyState?: ReactNode;
  toolbarExtra?: ReactNode;
  showArchiveToggle?: boolean;
  itemNoun?: string;
}

/** Searchable, filterable, sortable list. Becomes stacked cards on narrow screens. */
export function DataTable<T extends { id: string; archived?: number }>({
  caption,
  rows,
  columns,
  searchFields = [],
  searchText,
  filters = [],
  defaultSort,
  rowActions,
  emptyState,
  toolbarExtra,
  showArchiveToggle = true,
  itemNoun = 'items',
}: DataTableProps<T>) {
  const [search, setSearch] = useState('');
  const [filterValues, setFilterValues] = useState<Record<string, string>>({});
  const [sort, setSort] = useState(defaultSort ?? null);
  const [view, setView] = useState<'active' | 'archived'>('active');
  const [showFilters, setShowFilters] = useState(false);

  const archivedCount = rows.filter((r) => r.archived).length;
  const activeFilterCount = Object.values(filterValues).filter(Boolean).length;

  const visible = useMemo(() => {
    const withSearch = rows.map((row) => ({ ...row, __search: searchFields.map((f) => (row as Record<string, unknown>)[f] ?? '').join(' ') + ' ' + (searchText?.(row) ?? '') }));
    const filtered = applyQuery(withSearch, {
      search,
      searchFields: ['__search'] as never,
      filters: filterValues as never,
      onlyArchived: view === 'archived',
    });
    if (sort) {
      const column = columns.find((c) => c.key === sort.key);
      const getValue = (row: T) => (column?.sortValue ? column.sortValue(row) : (row as Record<string, unknown>)[sort.key]);
      const factor = sort.direction === 'asc' ? 1 : -1;
      filtered.sort((a, b) => {
        const av = getValue(a);
        const bv = getValue(b);
        const blank = (v: unknown) => v === null || v === undefined || v === '';
        if (blank(av) || blank(bv)) return compareValues(av, bv);
        return compareValues(av, bv) * factor;
      });
    }
    return filtered as unknown as T[];
  }, [rows, search, filterValues, view, sort, columns, searchFields, searchText]);

  const toggleSort = (key: string) => {
    setSort((current) => (current?.key === key ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' } : { key, direction: 'asc' }));
  };

  const clearAll = () => {
    setSearch('');
    setFilterValues({});
  };

  if (rows.length === 0 && emptyState) return <>{emptyState}</>;

  const totalInView = view === 'archived' ? archivedCount : rows.length - archivedCount;

  return (
    <div className="data-table">
      <div className="table-toolbar">
        <div className="search-box">
          <Icon name="search" size={18} />
          <input
            type="search"
            className="input"
            placeholder={`Search ${itemNoun}`}
            aria-label={`Search ${itemNoun}`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="row">
          {filters.length > 0 && (
            <Button icon="filter" variant={activeFilterCount ? 'primary' : 'secondary'} aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)}>
              {activeFilterCount ? `Filters (${activeFilterCount})` : 'Filters'}
            </Button>
          )}
          {showArchiveToggle && (archivedCount > 0 || view === 'archived') && (
            <Button icon="archive" variant="ghost" aria-pressed={view === 'archived'} onClick={() => setView((v) => (v === 'active' ? 'archived' : 'active'))}>
              {view === 'archived' ? 'Back to active' : `Archived (${archivedCount})`}
            </Button>
          )}
          {toolbarExtra}
        </div>
      </div>

      {showFilters && filters.length > 0 && (
        <div className="filter-panel">
          {filters.map((filter) => (
            <Select
              key={filter.key}
              label={filter.label}
              showOptional={false}
              value={filterValues[filter.key] ?? ''}
              placeholder="Any"
              options={filter.options}
              onChange={(value) => setFilterValues((all) => ({ ...all, [filter.key]: value }))}
            />
          ))}
        </div>
      )}

      <div className="row-between table-summary">
        <p className="muted small" aria-live="polite">
          {view === 'archived' ? 'Archived: ' : ''}Showing {visible.length} of {totalInView} {itemNoun}
        </p>
        {(search || activeFilterCount > 0) && (
          <Button size="sm" variant="ghost" icon="x" onClick={clearAll}>
            Clear search and filters
          </Button>
        )}
      </div>

      {visible.length === 0 ? (
        <EmptyState icon="search" title={view === 'archived' ? 'Nothing archived' : 'No matches'}>
          {view === 'archived' ? 'Archived items will appear here.' : 'Try a different search or clear the filters.'}
        </EmptyState>
      ) : (
        <div className="table-scroll">
          <table className="table">
            <caption className="visually-hidden">{caption}</caption>
            <thead>
              <tr>
                {columns.map((column) => {
                  const sorted = sort?.key === column.key;
                  const ariaSort = sorted ? (sort!.direction === 'asc' ? 'ascending' : 'descending') : 'none';
                  return (
                    <th key={column.key} scope="col" aria-sort={column.sortable === false ? undefined : ariaSort} className={`${column.align === 'end' ? 'align-end' : ''} ${column.hideOnMobile ? 'hide-mobile' : ''}`}>
                      {column.sortable === false ? (
                        column.label
                      ) : (
                        <button type="button" className="sort-button" onClick={() => toggleSort(column.key)}>
                          {column.label}
                          <Icon name={sorted && sort!.direction === 'desc' ? 'chevronDown' : 'chevronUp'} size={14} className={sorted ? 'sort-icon is-active' : 'sort-icon'} />
                        </button>
                      )}
                    </th>
                  );
                })}
                {rowActions && (
                  <th scope="col" className="align-end">
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.id} className={row.archived ? 'is-archived' : undefined}>
                  {columns.map((column, index) => (
                    <td key={column.key} data-label={column.label} className={`${column.align === 'end' ? 'align-end' : ''} ${column.hideOnMobile ? 'hide-mobile' : ''} ${index === 0 ? 'cell-primary' : ''}`}>
                      {column.render ? column.render(row) : String((row as Record<string, unknown>)[column.key] ?? '—')}
                    </td>
                  ))}
                  {rowActions && (
                    <td className="align-end cell-actions">
                      <div className="row-actions">{rowActions(row)}</div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
