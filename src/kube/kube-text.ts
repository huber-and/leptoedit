import { t } from '../core/i18n';
import { encodeBytes } from '../format/transform';

/** The kinds that can be compared. */
export const KUBE_KINDS = ['ConfigMap', 'Secret'] as const;
export type KubeKind = (typeof KUBE_KINDS)[number];

/** Names an object of a cluster, or with `key` a single entry of it. */
export interface KubeRef {
  readonly context: string;
  readonly namespace: string;
  readonly kind: KubeKind;
  readonly name: string;
  readonly key?: string;
}

/** Names the log of a container. */
export interface PodLogRef {
  readonly context: string;
  readonly namespace: string;
  readonly kind: 'Pod';
  readonly name: string;
  readonly container: string;
  /** The run before the last restart. */
  readonly previous: boolean;
  readonly key?: undefined;
}

/** Names the common log of all pods of a deployment. */
export interface DeploymentLogRef {
  readonly context: string;
  readonly namespace: string;
  readonly kind: 'Deployment';
  readonly name: string;
  readonly selector: string;
  /** Its pods have more than one container. */
  readonly severalContainers: boolean;
  readonly key?: undefined;
}

export type KubeLogRef = PodLogRef | DeploymentLogRef;

/** Everything a tab can show from a cluster. */
export type KubeSource = KubeRef | KubeLogRef;

export const isLogRef = (source: KubeSource | undefined): source is KubeLogRef => source?.kind === 'Pod' || source?.kind === 'Deployment';

export function describeObject(source: KubeSource): string {
  const { kind, name, context, namespace } = source;
  const part = source.kind === 'Pod' ? source.container : source.key;
  return `${kind} ${name}${part === undefined ? '' : ` › ${part}`}${previousRun(source)} (${context} / ${namespace})`;
}
/** The title of a tab, with the part that tells most in front. */
export function titleOf(source: KubeSource): string {
  const { name, context, namespace } = source;
  const part = source.kind === 'Pod' ? source.container : source.key;
  return `${part === undefined ? '' : `${part} · `}${name}${previousRun(source)} (${context} / ${namespace})`;
}
const previousRun = (source: KubeSource) => (source.kind === 'Pod' && source.previous ? `, ${t('vorheriger Lauf', 'previous run')}` : '');
export const sameObject = (a: KubeSource, b: KubeSource) => describeObject(a) === describeObject(b);

export interface KubeObject {
  kind: KubeKind;
  type?: string;
  immutable?: boolean;
  data?: Record<string, string> | null;
  binaryData?: Record<string, string> | null;
  stringData?: Record<string, string> | null;
}

/** The entries by key. Secrets are decoded, values that are no text come as bytes. */
export function entries(object: KubeObject): Map<string, string | Uint8Array> {
  const data = new Map<string, string | Uint8Array>();
  for (const [key, value] of Object.entries(object.data ?? {})) data.set(key, object.kind === 'Secret' ? decode(value) : value);
  for (const [key, value] of Object.entries(object.binaryData ?? {})) data.set(key, decode(value));
  for (const [key, value] of Object.entries(object.stringData ?? {})) data.set(key, value);
  return new Map([...data].sort(([a], [b]) => (a < b ? -1 : 1)));
}

export const isBinary = (object: KubeObject, key: string) => entries(object).get(key) instanceof Uint8Array;

/** The value of one entry as it is. Bytes that are no text stay Base64. Undefined when there is no such entry. */
export function entryText(object: KubeObject, key: string): string | undefined {
  const value = entries(object).get(key);
  return value instanceof Uint8Array ? encodeBytes(value) : value;
}

/**
 * What an object holds, in an order and form that differ only where the content does. The metadata is left out:
 * names, ids and times always differ between two objects. Secrets are decoded, bytes that are no text stay Base64.
 */
export async function objectText(object: KubeObject): Promise<string> {
  const { stringify } = await import('yaml');
  const content = {
    kind: object.kind,
    ...(object.kind === 'Secret' && { type: object.type ?? 'Opaque' }),
    ...(object.immutable && { immutable: true }),
    data: entries(object),
  };
  return stringify(content, { lineWidth: 0, blockQuote: 'literal', customTags: ['binary'] });
}

/** The same form for a manifest, or undefined when the text is not exactly one ConfigMap or Secret. */
export async function manifestText(text: string): Promise<string | undefined> {
  const { parseAllDocuments } = await import('yaml');
  try {
    const documents = [...parseAllDocuments(text)];
    if (documents.some(({ errors }) => errors.length > 0)) return undefined;
    const objects = documents.map((document) => document.toJS() as unknown).filter((value) => value !== null);
    return objects.length === 1 && isKubeObject(objects[0]) ? await objectText(objects[0]) : undefined;
  } catch {
    // For example a placeholder where Base64 belongs. The text is then compared as it is.
    return undefined;
  }
}

function isKubeObject(value: unknown): value is KubeObject {
  if (typeof value !== 'object' || value === null) return false;
  const { kind, data, binaryData, stringData } = value as Record<string, unknown>;
  return (
    KUBE_KINDS.includes(kind as KubeKind) &&
    [data, binaryData, stringData].every((map) => map == null || (typeof map === 'object' && Object.values(map).every((entry) => typeof entry === 'string')))
  );
}

function decode(base64: string): string | Uint8Array {
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return bytes;
  }
}
