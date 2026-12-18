import { t } from '../core/i18n';
import { parseTree, type Node as JsonNode } from 'jsonc-parser';
import type { Document, Node, ParsedNode, YAMLMap } from 'yaml';
import type { LanguageId } from '../languages/detect';
import { assertJson, FormatError, formatText, type FormatOptions } from './format';
import { keyOrder, type LevelOrder } from '../sort/sort-orders';

export interface SortOptions {
  /**
   * Gets the keys of the first level and returns where to find the order of each map, by the keys that lead to it.
   * Asked once per document.
   */
  readonly order?: (keys: readonly string[]) => (path: readonly string[]) => LevelOrder;
  /** Sorts only the level that this place belongs to, counted from 1. */
  readonly at?: { readonly line: number; readonly column: number };
}

type Compare = (a: string, b: string) => number;
type Orders = (path: readonly string[]) => LevelOrder;

const ALPHABETICAL: Orders = () => [];

/** Sorts the keys of every object, so that two documents compare regardless of their order. */
export async function sortKeys(language: LanguageId, text: string, options: FormatOptions, { order = () => ALPHABETICAL, at }: SortOptions = {}): Promise<string> {
  if (text.trim() === '') return text;
  const offset = at && offsetOf(text, at);
  if (language === 'json' || language === 'jsonc') {
    const comments = language === 'jsonc';
    assertJson(text, comments);
    const root = parseTree(text, [], { allowTrailingComma: comments })!;
    const only = offset === undefined ? undefined : objectAt(root, offset);
    const orders = root.type === 'object' ? order((root.children ?? []).map(({ children }) => children![0]!.value as string)) : ALPHABETICAL;
    // After a line comment the formatter keeps the indentation of the next line, so it is written right away.
    const indent = options.useTabs ? '\t' : ' '.repeat(options.tabSize);
    return formatText(language, sortedJson(text, root, orders, [], only, comments ? indent : undefined), options);
  }
  if (language === 'yaml') {
    // The failsafe schema reads every scalar as text, so values keep their exact spelling.
    const documents = await parseYaml(text, 'failsafe');
    const { isPair, visit } = await import('yaml');
    const found: Array<{ map: YAMLMap; root: boolean; document: Document; value: boolean; path: string[] }> = [];
    for (const document of documents) {
      visit(document, {
        Alias: () => {
          // Sorting could move an alias in front of its anchor, which breaks the document.
          throw new FormatError(t('Sortieren geht nicht bei YAML mit Ankern und Verweisen (& und *)', 'YAML with anchors and aliases (& and *) cannot be sorted'));
        },
        Map: (_key, map, path) => {
          const keys = path.filter(isPair).map(({ key }) => keyText(key));
          found.push({ map, root: map === document.contents, document, value: isPair(path.at(-1)), path: keys });
        },
      });
    }
    const only = offset === undefined ? undefined : mapAt(found.map(({ map }) => map), offset);
    if (offset !== undefined && !only) return text;
    const orders = new Map<Document, Orders>();
    for (const document of documents) {
      const contents = document.contents as YAMLMap | null;
      const keys = found.some(({ map }) => map === contents) ? contents!.items.map(({ key }) => keyText(key)) : [];
      orders.set(document, order(keys));
    }
    for (const { map, root, document, value, path } of found) {
      if (only && map !== only) continue;
      const levelOrder = orders.get(document)!(path);
      if (levelOrder !== 'keep') sortMap(map, keyOrder(levelOrder), root ? document : undefined, value);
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
/** With `comments`, the indentation of one level, comments are kept. */
function sortedJson(text: string, node: JsonNode, orders: Orders, path: readonly string[], only: JsonNode | undefined, comments?: string, depth = 1): string {
  if (node.type === 'array') {
    const { members, tail } = membersOf(text, node, comments !== undefined);
    return `[${joinMembers(members.map((member) => ({ ...member, text: sortedJson(text, member.node, orders, path, only, comments, depth + 1) })), tail, comments?.repeat(depth))}]`;
  }
  if (node.type !== 'object') return text.slice(node.offset, node.offset + node.length);
  const { members, tail } = membersOf(text, node, comments !== undefined);
  const properties = members.map((member) => ({ ...member, key: member.node.children![0]!, value: member.node.children![1]! }));
  const levelOrder = orders(path);
  if ((!only || node === only) && levelOrder !== 'keep') {
    const compare = keyOrder(levelOrder);
    properties.sort((a, b) => compare(a.key.value as string, b.key.value as string));
  }
  const parts = properties.map((property) => ({
    ...property,
    text: `${text.slice(property.key.offset, property.key.offset + property.key.length)}:${sortedJson(text, property.value, orders, [...path, property.key.value as string], only, comments, depth + 1)}`,
  }));
  return `{${joinMembers(parts, tail, comments?.repeat(depth))}}`;
}

interface Member {
  readonly node: JsonNode;
  /** Comments on the lines before it, and on its own line after it. */
  readonly lead: string[];
  readonly trail: string[];
}

const COMMENT = /\/\/[^\n]*|\/\*[\s\S]*?\*\//g;

/** The members of an object or array with the comments that belong to them, which move with them. */
function membersOf(text: string, container: JsonNode, comments: boolean): { members: Member[]; tail: string[] } {
  const children = container.children ?? [];
  const members = children.map((node) => ({ node, lead: [] as string[], trail: [] as string[] }));
  const tail: string[] = [];
  if (!comments) return { members, tail };
  let from = container.offset + 1;
  for (let index = 0; index <= children.length; index++) {
    const next = children[index];
    const gap = text.slice(from, next ? next.offset : container.offset + container.length - 1);
    for (const match of gap.matchAll(COMMENT)) {
      if (index > 0 && !gap.slice(0, match.index).includes('\n')) members[index - 1]!.trail.push(match[0]);
      else if (next) members[index]!.lead.push(match[0]);
      else tail.push(match[0]);
    }
    if (next) from = next.offset + next.length;
  }
  return { members, tail };
}

/** A line comment ends at the end of its line, so each comment gets one. Comments before a member start a line too. */
function joinMembers(parts: ReadonlyArray<{ lead: string[]; trail: string[]; text: string }>, tail: readonly string[], indent = ''): string {
  let result = '';
  const own = (comments: readonly string[]) => {
    for (const comment of comments) result += `${result.endsWith('\n') ? '' : '\n'}${indent}${comment}\n`;
  };
  parts.forEach(({ lead, trail, text }, index) => {
    own(lead);
    result += `${text}${index < parts.length - 1 ? ',' : ''}`;
    for (const comment of trail) result += ` ${comment}\n`;
  });
  own(tail);
  return result;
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
  return encodeBytes(new TextEncoder().encode(text));
}

export function encodeBytes(bytes: Uint8Array): string {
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
