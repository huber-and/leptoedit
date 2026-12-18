import { call, Channel, type Backend, type BackendArgs, type BackendResult, type KubeLogEvent, type KubeLogRequest, type KubeTools } from '../platform/backend';
import { t } from '../core/i18n';
import { entryText, entries, isBinary, objectText, type KubeObject, type DeploymentLogRef, type KubeLogRef, type KubeRef, type KubeSource, type PodLogRef, isLogRef } from './kube-text';
import { GroupLogReader, PodLogReader, sinceOf, type LogPosition, type LogReader } from '../logs/pod-log';
import type { Settings } from '../settings/settings';
import { encodeBase64 } from '../format/transform';

export type { DeploymentLogRef, KubeLogRef, KubeRef, KubeSource, PodLogRef };

/** What a tab shows, and for a log how far it goes. */
export interface KubeContent {
  readonly text: string;
  readonly position?: LogPosition;
}

export interface KubePod {
  readonly name: string;
  readonly state: string;
  readonly containers: ReadonlyArray<{ readonly name: string; readonly init: boolean; readonly restarts: number; readonly previous: boolean; /** When the current run began. */ readonly started: string | null }>;
}

export interface KubeDeployment {
  readonly name: string;
  readonly ready: number;
  readonly wanted: number;
  readonly selector: string;
  /** Per pod. */
  readonly containers: number;
}

/** The numbers must not repeat after the page was loaded again. */
let nextFollow = Math.floor(Math.random() * 2 ** 31);

export interface KubeContexts {
  readonly current: string | null;
  readonly contexts: ReadonlyArray<{ readonly name: string; readonly namespace: string }>;
}

/** The state of an object before a change. */
export interface KubeBackup {
  readonly id: string;
  readonly time: number | null;
  /** The object and the entry that was changed. */
  readonly place: KubeRef | null;
}

export interface KubeEntry {
  /** Undefined when there is no such entry. */
  readonly text: string | undefined;
  /** Why the entry cannot be changed. */
  readonly locked?: string;
}

/** The commands that need kubectl. */
type KubeCommand = { [K in keyof Backend]: BackendArgs<K> extends KubeTools ? K : never }[keyof Backend];

/** A followed log drops its oldest lines beyond this. */
export const MAX_LOG_LINES = 200_000;

/** Access to the clusters of the kubeconfig. The only thing the backend changes is a single entry. */
export class Kube {
  constructor(private readonly settings: () => Pick<Settings, 'kubectl' | 'kubeconfig' | 'podLogLines'>) {}

  contexts(): Promise<KubeContexts> {
    return this.call('kube_contexts');
  }

  namespaces(context: string): Promise<string[]> {
    return this.call('kube_namespaces', { context });
  }

  names(place: Omit<KubeRef, 'name' | 'key'>): Promise<string[]> {
    return this.call('kube_names', { ...place });
  }

  pods(context: string, namespace: string, selector?: string): Promise<KubePod[]> {
    return this.call('kube_pods', { context, namespace, selector: selector ?? null });
  }

  deployments(context: string, namespace: string): Promise<KubeDeployment[]> {
    return this.call('kube_deployments', { context, namespace });
  }

  logReader(ref: KubeLogRef, position?: LogPosition): LogReader {
    return ref.kind === 'Pod' ? new PodLogReader(position) : new GroupLogReader(ref.name, ref.severalContainers, position);
  }

  async read(source: KubeSource): Promise<KubeContent> {
    if (!isLogRef(source)) return { text: await this.text(source) };
    const reader = this.logReader(source);
    const text = reader.read(await this.call('kube_log', { request: this.logRequest(source, this.settings().podLogLines) }));
    return { text, position: reader.position };
  }

  /** Reports new lines, with times, until the returned function is called. After `onEnd` it has to be called as well. */
  followLog(ref: KubeLogRef, position: LogPosition | undefined, handlers: {
    onText: (text: string) => void;
    onEnd: (problem: string | null) => void;
    onFailed: (error: unknown) => void;
  }): () => void {
    const id = nextFollow++;
    const channel = new Channel<KubeLogEvent>((event) => {
      if ('text' in event) handlers.onText(event.text);
      else handlers.onEnd(event.end);
    });
    const tail = position ? MAX_LOG_LINES : this.settings().podLogLines;
    const started = this.call('kube_follow', { request: this.logRequest(ref, tail, position), id, channel });
    started.catch(handlers.onFailed);
    // Stopping has to wait for the start, or it would find nothing to stop.
    return () => void started.then(() => call('kube_unfollow', { id })).catch(() => undefined);
  }

  private logRequest(ref: KubeLogRef, tail: number, position?: LogPosition): KubeLogRequest {
    const { context, namespace, name } = ref;
    const target = ref.kind === 'Pod' ? { pod: { name, container: ref.container, previous: ref.previous } } : { selector: ref.selector };
    return { context, namespace, target, tail, since: position ? sinceOf(position) : null };
  }

  /** The keys of the entries of an object. */
  async keys(ref: KubeRef): Promise<string[]> {
    return [...entries(await this.object(ref)).keys()];
  }

  /** The content of an object, see `objectText`, or of one entry. */
  async text(ref: KubeRef): Promise<string> {
    const object = await this.object(ref);
    if (ref.key === undefined) return objectText(object);
    const text = entryText(object, ref.key);
    if (text === undefined) throw new Error(t(`${ref.kind} ${ref.name} hat keinen Eintrag „${ref.key}“.`, `${ref.kind} ${ref.name} has no entry “${ref.key}”.`));
    return text;
  }

  async entry(ref: KubeRef): Promise<KubeEntry> {
    const object = await this.object(ref);
    return {
      text: entryText(object, ref.key!),
      locked: object.immutable
        ? t(`${ref.kind} ${ref.name} ist als unveränderlich markiert (immutable).`, `${ref.kind} ${ref.name} is marked as immutable.`)
        : isBinary(object, ref.key!)
          ? t('Binäre Einträge lassen sich nicht bearbeiten.', 'Binary entries cannot be edited.')
          : undefined,
    };
  }

  /** Writes an entry if it still has the expected text. Otherwise returns what it has now. */
  async write(ref: KubeRef, expected: string | undefined, text: string): Promise<{ text: string | undefined } | undefined> {
    const stored = (value: string) => (ref.kind === 'Secret' ? encodeBase64(value) : value);
    const { context, namespace, kind, name, key } = ref;
    const change = { context, namespace, kind, name, key: key!, expected: expected === undefined ? null : stored(expected), value: stored(text) };
    const current = await this.call('kube_write', { change });
    return current ? { text: entryText(current, key!) } : undefined;
  }

  backups(): Promise<KubeBackup[]> {
    return call('kube_backups');
  }

  /** The changed entry as it was. */
  async backupText({ id, place }: KubeBackup): Promise<string | undefined> {
    return entryText(await call('kube_backup', { id }), place!.key!);
  }

  deleteBackups(): Promise<void> {
    return call('delete_kube_backups');
  }

  private async object({ context, namespace, kind, name }: KubeRef): Promise<KubeObject> {
    return JSON.parse(await this.call('kube_object', { context, namespace, kind, name })) as KubeObject;
  }

  /** Adds the tools from the settings. */
  private call<K extends KubeCommand>(command: K, ...args: {} extends Omit<BackendArgs<K>, keyof KubeTools> ? [] : [Omit<BackendArgs<K>, keyof KubeTools>]): Promise<BackendResult<K>> {
    const { kubectl, kubeconfig } = this.settings();
    const tools: KubeTools = { kubectl, kubeconfig };
    return (call as (command: K, args: unknown) => Promise<BackendResult<K>>)(command, { ...args[0], ...tools });
  }
}
