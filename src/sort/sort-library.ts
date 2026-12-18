import { invoke } from '@tauri-apps/api/core';
import { join } from '@tauri-apps/api/path';
import { errorText } from '../core/app';
import { encodeText } from '../documents/text-codec';
import { saveFile } from '../documents/files';
import { t } from '../core/i18n';
import { builtInSortOrders, mergeSortOrders, parseSortOrder, sortOrderText, type SortOrder } from './sort-orders';

/** The built-in formats and the user's own ones from the config folder. */
export interface SortLibrary {
  /** Own formats first, then the built-in ones they do not replace. */
  readonly orders: readonly SortOrder[];
  readonly builtIn: ReadonlyArray<{ readonly order: SortOrder; readonly text: string }>;
  readonly own: readonly SortOrder[];
  /** Files that could not be read, with the reason. */
  readonly problems: readonly string[];
  readonly folder: string;
  /** The file text of every format, as a template for a new one. */
  readonly texts: ReadonlyMap<SortOrder, string>;
}

interface Formats {
  folder: string;
  files: Array<{ name: string; path: string; text: string }>;
  problems: string[];
}

export async function loadSortLibrary(): Promise<SortLibrary> {
  const builtIn = await builtInSortOrders();
  // The built-in formats work without the folder.
  const formats = await invoke<Formats>('sort_formats').catch(
    (error: unknown): Formats => ({ folder: '', files: [], problems: [t(`Eigene Formate nicht lesbar: ${errorText(error)}`, `Own formats cannot be read: ${errorText(error)}`)] }),
  );
  const problems = [...formats.problems];
  const own: SortOrder[] = [];
  const texts = new Map(builtIn.map(({ order, text }) => [order, text]));
  for (const { name, text } of formats.files) {
    try {
      const order = await parseSortOrder(text, name);
      own.push(order);
      texts.set(order, text);
    } catch (error) {
      problems.push(`${name}: ${errorText(error)}`);
    }
  }
  return { orders: mergeSortOrders(builtIn.map(({ order }) => order), own), builtIn, own, problems, folder: formats.folder, texts };
}

export function openSortFolder(): Promise<void> {
  return invoke('open_sort_formats');
}

/** A file name from the name of a format. */
export function formatFileName(name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${base || 'sort-order'}.yaml`;
}

/** How a format file is built, as comments at the top of a new one. */
function help(): string {
  return t(
    `# Eigenes Sortierformat für NabuEdit. Ein Format mit dem Namen eines mitgelieferten ersetzt dieses.
#
# files: nur für diese Dateinamen, * steht für beliebige Zeichen (optional). Hat Vorrang vor match.
# match: Schlüssel der ersten Ebene, an denen ein passendes Dokument zu erkennen ist (optional). Ohne sie
#   zählen die Schlüssel unter "/". Das Format, von dessen Schlüsseln die meisten vorkommen, mindestens zwei,
#   gewinnt. Bei mehreren YAML-Dokumenten in einer Datei zählt jedes für sich.
# order: eine Liste pro Stelle. "/" ist die erste Ebene, "/metadata" die Map darunter. Ohne "/" am Anfang
#   gilt eine Stelle in jeder Tiefe, "containers" also für jede Map in einer Liste namens containers.
#   "*" steht für einen Schlüssel, "**" für beliebig viele. Die genaueste Stelle gewinnt.
#   In einer Liste steht "*" für alle übrigen Schlüssel, sonst kommen sie ans Ende, jeweils alphabetisch.
#   "keep" statt einer Liste lässt die Reihenfolge, wie sie ist. Stellen ohne Liste werden alphabetisch sortiert.
#
# Nach dem Sichern in diesem Ordner gilt das Format sofort.
`,
    `# Own sort format for NabuEdit. A format with the name of a built-in one replaces it.
#
# files: only for these file names, * stands for any characters (optional). Comes before match.
# match: keys of the first level that tell a fitting document (optional). Without them, the keys under "/"
#   count. The format that shares the most keys with the document, at least two, wins. Several YAML
#   documents in one file count one by one.
# order: one list per place. "/" is the first level, "/metadata" the map below it. Without a leading "/", a
#   place counts at any depth, so "containers" stands for every map in a list called containers.
#   "*" stands for one key, "**" for any number of them. The most specific place wins.
#   In a list, "*" stands for all other keys, otherwise they come last, alphabetically in both cases.
#   "keep" instead of a list leaves the order as it is. Places without a list are sorted alphabetically.
#
# Saved in this folder, the format applies at once.
`,
  );
}

/** The text a new format starts with: the help, then the template without its own head comment. */
export function templateText(template?: string): string {
  const body = template?.replace(/^(#.*\n)+/, '') ?? `name: ${t('Mein Format', 'My format')}\nfiles: []\nmatch: []\norder:\n  /: [name, '*']\n`;
  return `${help()}\n${body}`;
}

/** Settings of version 0.2 kept the orders themselves. Moves the changed ones into files; returns their names. */
export async function moveOldSortOrders(raw: unknown, library: SortLibrary): Promise<string[]> {
  if (!Array.isArray(raw)) return [];
  const moved: string[] = [];
  const taken = new Set(library.own.map(({ name }) => name.toLowerCase()));
  for (const entry of raw as unknown[]) {
    if (!isOldOrder(entry) || isOldDefault(entry) || taken.has(entry.name.toLowerCase())) continue;
    taken.add(entry.name.toLowerCase());
    const path = await join(library.folder, formatFileName(entry.name));
    await saveFile(path, encodeText([sortOrderText(entry)], 'utf-8'));
    moved.push(entry.name);
  }
  return moved;
}

interface OldOrder {
  name: string;
  files: string[];
  order: string[];
}

function isOldOrder(value: unknown): value is OldOrder {
  if (typeof value !== 'object' || value === null) return false;
  const { name, files, order } = value as Record<string, unknown>;
  const isList = (list: unknown) => Array.isArray(list) && list.every((entry) => typeof entry === 'string');
  return typeof name === 'string' && name.trim() !== '' && isList(files) && isList(order);
}

/** The order that came with version 0.2. The built-in format covers it. */
function isOldDefault({ name, files, order }: OldOrder): boolean {
  return name === 'Kubernetes' && files.length === 0 && order.join() === 'apiVersion,kind,metadata,*,status';
}
