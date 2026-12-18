import { t } from '../core/i18n';

/** The order for the maps at one place. `keep` leaves them as they are. */
export type LevelOrder = readonly string[] | 'keep';

/** A named set of orders for one kind of document, read from a file. */
export interface SortOrder {
  readonly name: string;
  /** File names with `*` for any characters. With an entry, the order is only for these files. */
  readonly files: readonly string[];
  /** Keys of the first level that tell which documents it is for. */
  readonly match: readonly string[];
  /** Places, see `orderAt`, with the order of the keys there. */
  readonly rules: ReadonlyArray<{ readonly place: string; readonly order: LevelOrder }>;
  /** File name of an own format. Built-in ones have none. */
  readonly file?: string;
}

/** Sorts every level alphabetically. */
export const ALPHABETICAL: SortOrder = { name: t('Alphabetisch', 'Alphabetical'), files: [], match: [], rules: [] };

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
    const own = new Set(matchKeys(candidate));
    const common = [...own].filter((key) => keys.includes(key)).length;
    if (common < Math.min(2, own.size) || common <= most) continue;
    best = candidate;
    most = common;
  }
  return best;
}

/** Without a list of its own, the keys named for the first level tell. */
function matchKeys({ match, rules }: SortOrder): readonly string[] {
  if (match.length) return match;
  const first = rules.find(({ place }) => place === '/')?.order;
  return Array.isArray(first) ? first.filter((entry) => !entry.includes('*')) : [];
}

/**
 * The order for a map, found by the keys that lead to it; entries of a list count as their list. `/` is the first
 * level and `/metadata` the map below it. A place without a leading `/` is found at any depth, so `containers`
 * stands for every map in a list called containers. `*` stands for one key and `**` for any number of them. The
 * place with the most named keys wins, then one that begins with `/`.
 */
export function orderAt(order: SortOrder, path: readonly string[]): LevelOrder {
  let best: { order: LevelOrder; score: number[] } | undefined;
  for (const rule of order.rules) {
    const pattern = placePattern(rule.place);
    if (!matches(pattern.parts, path)) continue;
    const score = [pattern.named, Number(pattern.anchored), -pattern.parts.filter((part) => part === '**').length, pattern.parts.length];
    if (!best || isGreater(score, best.score)) best = { order: rule.order, score };
  }
  return best?.order ?? [];
}

function placePattern(place: string): { parts: string[]; anchored: boolean; named: number } {
  const anchored = place.startsWith('/');
  const parts = place.split('/').filter(Boolean);
  if (!anchored) parts.unshift('**');
  return { parts, anchored, named: parts.filter((part) => !part.includes('*')).length };
}

function matches(parts: readonly string[], path: readonly string[]): boolean {
  if (parts.length === 0) return path.length === 0;
  const [first, ...rest] = parts;
  if (first === '**') return path.some((_, skip) => matches(rest, path.slice(skip))) || matches(rest, []);
  return path.length > 0 && wildcard(first!).test(path[0]!) && matches(rest, path.slice(1));
}

function isGreater(a: readonly number[], b: readonly number[]): boolean {
  const index = a.findIndex((value, i) => value !== b[i]);
  return index >= 0 && a[index]! > b[index]!;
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

/**
 * Reads a format file. `order` is either a list for the first level or a map from places to lists; the word `keep`
 * instead of a list leaves the maps there as they are. Throws with a message for the user.
 */
export async function parseSortOrder(text: string, file?: string): Promise<SortOrder> {
  const { parse } = await import('yaml');
  // Every scalar as text, so keys like `on` and `y` stay what they say.
  const raw = parse(text, { schema: 'failsafe' }) as unknown;
  if (!isRecord(raw)) throw new Error(t('Die Datei ist keine YAML-Map.', 'The file is not a YAML map.'));
  const { name, files = [], match = [], order } = raw;
  if (typeof name !== 'string' || name.trim() === '') throw new Error(t('„name“ fehlt.', '“name” is missing.'));
  const list = (value: unknown, key: string): string[] => {
    if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) return value;
    throw new Error(t(`„${key}“ muss eine Liste von Texten sein.`, `“${key}” must be a list of texts.`));
  };
  const levelOrder = (value: unknown, key: string): LevelOrder => (value === 'keep' ? 'keep' : list(value, key));
  let rules: SortOrder['rules'];
  if (order === undefined) rules = [];
  else if (Array.isArray(order)) rules = [{ place: '/', order: list(order, 'order') }];
  else if (isRecord(order)) rules = Object.entries(order).map(([place, value]) => ({ place, order: levelOrder(value, `order: ${place}`) }));
  else throw new Error(t('„order“ muss eine Liste oder eine Map sein.', '“order” must be a list or a map.'));
  return { name: name.trim(), files: list(files, 'files'), match: list(match, 'match'), rules, ...(file && { file }) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Own formats replace built-in ones of the same name and come first. */
export function mergeSortOrders(builtIn: readonly SortOrder[], own: readonly SortOrder[]): SortOrder[] {
  const names = new Set(own.map(({ name }) => name.toLowerCase()));
  return [...own, ...builtIn.filter(({ name }) => !names.has(name.toLowerCase()))];
}

const BUILT_IN_FILES = import.meta.glob<string>('./formats/*.yaml', { query: '?raw', import: 'default', eager: true });

/** The text of each built-in format by its name, also used as a template. */
export async function builtInSortOrders(): Promise<Array<{ order: SortOrder; text: string }>> {
  return Promise.all(Object.values(BUILT_IN_FILES).map(async (text) => ({ order: await parseSortOrder(text), text })));
}

/** Writes an order of the settings of version 0.2 as a format file. */
export function sortOrderText({ name, files, order }: { name: string; files: readonly string[]; order: readonly string[] }): string {
  const quoted = (entries: readonly string[]) => `[${entries.map((entry) => JSON.stringify(entry)).join(', ')}]`;
  return `name: ${JSON.stringify(name)}\nfiles: ${quoted(files)}\norder:\n  /: ${quoted(order)}\n`;
}
