import { t } from './i18n';
import { parseTree, type Node as JsonNode } from 'jsonc-parser';
import type { Document, Node, ParsedNode, YAMLMap } from 'yaml';
import type { LanguageId } from './detect';
import { assertJson, FormatError, formatText, type FormatOptions } from './format';

export interface SortOptions {
  /** Keys of the first level in the wanted order, see `keyOrder`. */
  readonly order?: readonly string[];
  /** Sorts only the level that this place belongs to, counted from 1. */
  readonly at?: { readonly line: number; readonly column: number };
}

type Compare = (a: string, b: string) => number;

/** Sorts the keys of every object, so that two documents compare regardless of their order. */
export async function sortKeys(language: LanguageId, text: string, options: FormatOptions, { order = [], at }: SortOptions = {}): Promise<string> {
  if (text.trim() === '') return text;
  const offset = at && offsetOf(text, at);
  const compareFirst = keyOrder(order);
  if (language === 'json') {
    assertJson(text);
    const root = parseTree(text)!;
    return formatText('json', sortedJson(text, root, compareFirst, offset === undefined ? undefined : objectAt(root, offset)), options);
  }
  if (language === 'yaml') {
    // The failsafe schema reads every scalar as text, so values keep their exact spelling.
    const documents = await parseYaml(text, 'failsafe');
    const { isPair, visit } = await import('yaml');
    const found: Array<{ map: YAMLMap; root: boolean; document: Document; value: boolean }> = [];
    for (const document of documents) {
      visit(document, {
        Alias: () => {
          // Sorting could move an alias in front of its anchor, which breaks the document.
          throw new FormatError(t('Sortieren geht nicht bei YAML mit Ankern und Verweisen (& und *)', 'YAML with anchors and aliases (& and *) cannot be sorted'));
        },
        Map: (_key, map, path) => {
          found.push({ map, root: map === document.contents, document, value: isPair(path.at(-1)) });
        },
      });
    }
    const only = offset === undefined ? undefined : mapAt(found.map(({ map }) => map), offset);
    if (offset !== undefined && !only) return text;
    for (const { map, root, document, value } of found) {
      if (only && map !== only) continue;
      sortMap(map, root ? compareFirst : compareKeys, root ? document : undefined, value);
    }
    return formatText('yaml', documents.map(String).join(''), options);
  }
  throw new FormatError(t('Sortieren ist nur für JSON und YAML verfügbar', 'Sorting is only available for JSON and YAML'));
}

/** Comments and blank lines belong to a key and must not end up at another one. */
function sortMap(map: YAMLMap, compare: Compare, document: Document | undefined, isValue: boolean): void {
  const first = map.items[0]?.key as Node | undefined;
  if (!first || typeof first !== 'object') return;
  if (isValue && map.commentBefore) {
    // The parser gives the comment of the first key to the map.
    first.commentBefore = map.commentBefore;
    map.commentBefore = undefined;
  }
  // What a blank line separates from the first key is the head of the document.
  const head = document ? (first.commentBefore?.lastIndexOf('\n\n') ?? -1) : -1;
  if (head >= 0) {
    document!.commentBefore = [document!.commentBefore, first.commentBefore!.slice(0, head)].filter(Boolean).join('\n\n');
    first.commentBefore = first.commentBefore!.slice(head + 2);
  }
  map.items.sort((a, b) => compare(keyText(a.key), keyText(b.key)));
  const newFirst = map.items[0]!.key as Node | null;
  if (newFirst !== first && newFirst?.spaceBefore) {
    newFirst.spaceBefore = false;
    first.spaceBefore = true;
  }
}

/** A place in the indentation or after a dash counts as the key behind it. */
function offsetOf(text: string, { line, column }: NonNullable<SortOptions['at']>): number {
  const lines = text.split('\n');
  const before = lines.slice(0, line - 1).reduce((sum, { length }) => sum + length + 1, 0);
  const indent = /^[ \t]*(?:- +)*/.exec(lines[line - 1] ?? '')![0].length;
  return before + Math.max(indent, column - 1);
}

/** The map of the last key that starts at or before the offset. */
function mapAt(maps: readonly YAMLMap[], offset: number): YAMLMap | undefined {
  let result = maps[0];
  let last = -1;
  for (const map of maps) {
    for (const { key } of map.items) {
      const start = (key as Node | null)?.range?.[0];
      if (start === undefined || start > offset || start < last) continue;
      last = start;
      result = map;
    }
  }
  return result;
}

/** The innermost object around the offset. */
function objectAt(root: JsonNode, offset: number): JsonNode {
  let result = root;
  const search = (node: JsonNode) => {
    if (offset <= node.offset || offset >= node.offset + node.length) return;
    if (node.type === 'object') result = node;
    node.children?.forEach(search);
  };
  search(root);
  return result;
}

/**
 * Works on the source text of the values, so numbers and escapes keep their exact spelling.
 * With `only`, all other objects keep their order.
 */
function sortedJson(text: string, node: JsonNode, compare: Compare, only?: JsonNode): string {
  if (node.type === 'array') return `[${(node.children ?? []).map((child) => sortedJson(text, child, compareKeys, only)).join(',')}]`;
  if (node.type !== 'object') return text.slice(node.offset, node.offset + node.length);
  const properties = (node.children ?? []).map(({ children }) => ({ key: children![0]!, value: children![1]! }));
  if (!only || node === only) properties.sort((a, b) => compare(a.key.value as string, b.key.value as string));
  return `{${properties
    .map(({ key, value }) => `${text.slice(key.offset, key.offset + key.length)}:${sortedJson(text, value, compareKeys, only)}`)
    .join(',')}}`;
}

/**
 * Sorts by a list of keys, like the import order of a Java IDE. `*` stands for any characters, the longest
 * entry that fits a key wins, and keys without an entry come where `*` is, otherwise at the end.
 */
export function keyOrder(order: readonly string[]): Compare {
  const entries = order.map((entry, rank) => ({
    rank,
    exact: !entry.includes('*'),
    length: entry.length,
    pattern: new RegExp(`^${entry.split('*').map((part) => part.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('.*')}$`, 's'),
  }));
  entries.sort((a, b) => Number(b.exact) - Number(a.exact) || b.length - a.length);
  const rank = (key: string) => entries.find(({ pattern }) => pattern.test(key))?.rank ?? order.length;
  return (a, b) => rank(a) - rank(b) || compareKeys(a, b);
}

/** By code unit, so the result does not depend on the system language. */
function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function keyText(key: unknown): string {
  return String((key as { value?: unknown } | null)?.value ?? key);
}

async function parseYaml(text: string, schema: 'core' | 'failsafe' = 'core'): Promise<Document.Parsed<ParsedNode>[]> {
  const { parseAllDocuments } = await import('yaml');
  // Integers beyond 2^53 stay exact.
  const documents = parseAllDocuments(text, { intAsBigInt: true, schema }) as Document.Parsed<ParsedNode>[];
  for (const { errors } of documents) {
    const first = errors[0];
    if (first) throw new FormatError(first.message.split('\n')[0]!.replace(/ at line \d+, column \d+:?$/, ''), first.linePos?.[0].line, first.linePos?.[0].col);
  }
  return documents;
}

export async function jsonToYaml(text: string, options: FormatOptions): Promise<string> {
  assertJson(text);
  const [document] = await parseYaml(text);
  const { visit } = await import('yaml');
  visit(document!, {
    Collection: (_key, node) => {
      // An empty collection has no block form.
      node.flow = node.items.length === 0;
    },
    Scalar: (_key, node) => {
      if (typeof node.value === 'string') node.type = node.value.includes('\n') ? 'BLOCK_LITERAL' : undefined;
    },
  });
  // `compat` also quotes yes, no, on and off, which Kubernetes tools read as booleans.
  const { Document } = await import('yaml');
  const output = new Document(document!.contents, { compat: 'yaml-1.1' });
  return formatText('yaml', output.toString({ lineWidth: 0 }), options);
}

/** Several YAML documents become one array. Comments have no place in JSON and are dropped. */
export async function yamlToJson(text: string, options: FormatOptions): Promise<string> {
  const values = (await parseYaml(text)).map((document) => document.toJS() as unknown);
  return formatText('json', toJson(values.length === 1 ? values[0] : values), options);
}

function toJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new FormatError(t(`JSON kennt den Wert ${value} nicht`, `JSON has no value ${value}`));
  }
  if (value instanceof Date || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(toJson).join(',')}]`;
  return `{${Object.entries(value).map(([key, entry]) => `${JSON.stringify(key)}:${toJson(entry)}`).join(',')}}`;
}

export function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Accepts the standard and the URL alphabet, with or without padding and line breaks. */
export function decodeBase64(text: string): Uint8Array {
  const compact = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (compact === '' || !/^[A-Za-z0-9+/]+$/.test(compact) || compact.length % 4 === 1) {
    throw new FormatError(t('Das ist kein gültiges Base64', 'This is not valid Base64'));
  }
  return Uint8Array.from(atob(compact), (char) => char.charCodeAt(0));
}

export function decodeUrl(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    throw new FormatError(t('Ungültige URL-Kodierung', 'Invalid URL encoding'));
  }
}

/** Header and payload as JSON, with readable times. The signature is not checked. */
export async function decodeJwt(text: string, options: FormatOptions): Promise<string> {
  const parts = text.trim().replace(/^Bearer\s+/i, '').split('.');
  if (parts.length !== 3) throw new FormatError(t('Das ist kein JWT: Es müssen drei durch Punkte getrennte Teile sein', 'This is not a JWT: it needs three parts separated by dots'));
  let header: string;
  let payload: string;
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    [header, payload] = [decoder.decode(decodeBase64(parts[0]!)), decoder.decode(decodeBase64(parts[1]!))];
    assertJson(header);
    assertJson(payload);
  } catch {
    throw new FormatError(t('Das ist kein JWT: Kopf oder Inhalt lässt sich nicht lesen', 'This is not a JWT: its header or payload cannot be read'));
  }
  const claims = JSON.parse(payload) as Record<string, unknown>;
  const times = Object.fromEntries(
    ['iat', 'nbf', 'exp']
      .filter((name) => typeof claims[name] === 'number')
      .map((name) => [name, new Date((claims[name] as number) * 1000)] as const)
      .filter(([, date]) => !Number.isNaN(date.getTime()))
      .map(([name, date]) => [name, date.toISOString()]),
  );
  return formatText('json', `{"header":${header},"payload":${payload},"times":${JSON.stringify(times)}}`, options);
}
