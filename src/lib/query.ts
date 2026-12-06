/** Pure, reusable search / filter / sort used by every record list. */
export type SortDirection = 'asc' | 'desc';

export interface QueryOptions<T> {
  search?: string;
  searchFields?: Array<keyof T & string>;
  filters?: Partial<Record<keyof T & string, string | number | boolean | null | undefined>>;
  sort?: { field: keyof T & string; direction: SortDirection } | null;
  includeArchived?: boolean;
  onlyArchived?: boolean;
}

function normalise(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).toLowerCase();
}

export function compareValues(a: unknown, b: unknown): number {
  const aEmpty = a === null || a === undefined || a === '';
  const bEmpty = b === null || b === undefined || b === '';
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1; // empty values always sort last
  if (bEmpty) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

export function applyQuery<T extends { archived?: number }>(records: T[], options: QueryOptions<T>): T[] {
  const { search, searchFields = [], filters = {}, sort, includeArchived = false, onlyArchived = false } = options;
  const terms = normalise(search).split(/\s+/).filter(Boolean);

  const result = records.filter((record) => {
    if (onlyArchived && !record.archived) return false;
    if (!onlyArchived && !includeArchived && record.archived) return false;
    for (const [field, expected] of Object.entries(filters)) {
      if (expected === undefined || expected === '' || expected === null) continue;
      if (normalise((record as Record<string, unknown>)[field]) !== normalise(expected)) return false;
    }
    if (terms.length > 0) {
      const haystack = searchFields.map((f) => normalise(record[f])).join(' ');
      if (!terms.every((term) => haystack.includes(term))) return false;
    }
    return true;
  });

  if (sort) {
    const factor = sort.direction === 'asc' ? 1 : -1;
    result.sort((a, b) => {
      const av = a[sort.field];
      const bv = b[sort.field];
      const aEmpty = av === null || av === undefined || av === '';
      const bEmpty = bv === null || bv === undefined || bv === '';
      if (aEmpty || bEmpty) return compareValues(av, bv); // keep empties last in both directions
      return compareValues(av, bv) * factor;
    });
  }
  return result;
}
