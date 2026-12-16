/** A named order for the keys of the first level. */
export interface SortOrder {
  readonly name: string;
  /** File names with `*` for any characters. With an entry, the order is only for these files. */
  readonly files: readonly string[];
  /** See `keyOrder`. The keys in it also tell which documents it is for. */
  readonly order: readonly string[];
}

export const DEFAULT_SORT_ORDERS: readonly SortOrder[] = [
  { name: 'Kubernetes', files: [], order: ['apiVersion', 'kind', 'metadata', '*', 'status'] },
];

/**
 * An order for the name of the file comes first. Otherwise the one that shares the most keys with the document
 * wins, the earlier one if several do. One common key, like `name`, says too little unless the order has no other.
 */
export function findSortOrder(orders: readonly SortOrder[], keys: readonly string[], fileName: string): SortOrder | undefined {
  const byName = orders.find(({ files }) => files.some((pattern) => wildcard(pattern, 'i').test(fileName)));
  if (byName) return byName;
  let best: SortOrder | undefined;
  let most = 0;
  for (const candidate of orders) {
    if (candidate.files.length) continue;
    const own = new Set(candidate.order.filter((entry) => !entry.includes('*')));
    const common = [...own].filter((key) => keys.includes(key)).length;
    if (common < Math.min(2, own.size) || common <= most) continue;
    best = candidate;
    most = common;
  }
  return best;
}

/**
 * Compares by a list of keys, like the import order of a Java IDE. `*` stands for any characters, the longest
 * entry that fits a key wins, and keys without an entry come where `*` is, otherwise at the end.
 */
export function keyOrder(order: readonly string[]): (a: string, b: string) => number {
  const entries = order.map((entry, rank) => ({ rank, exact: !entry.includes('*'), length: entry.length, pattern: wildcard(entry) }));
  entries.sort((a, b) => Number(b.exact) - Number(a.exact) || b.length - a.length);
  const rank = (key: string) => entries.find(({ pattern }) => pattern.test(key))?.rank ?? order.length;
  return (a, b) => rank(a) - rank(b) || compareKeys(a, b);
}

/** By code unit, so the result does not depend on the system language. */
export function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function wildcard(text: string, flags = ''): RegExp {
  return new RegExp(`^${text.split('*').map((part) => part.replace(/[\\^$.+?()[\]{}|]/g, '\\$&')).join('.*')}$`, `s${flags}`);
}

export function isSortOrder(value: unknown): value is SortOrder {
  if (typeof value !== 'object' || value === null) return false;
  const { name, files, order } = value as Record<string, unknown>;
  const isList = (list: unknown) => Array.isArray(list) && list.every((entry) => typeof entry === 'string');
  return typeof name === 'string' && isList(files) && isList(order);
}
