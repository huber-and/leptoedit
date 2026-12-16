import { invoke } from '@tauri-apps/api/core';
import { t } from './i18n';
import { entryText, entries, isBinary, objectText, type KubeObject, type KubeRef } from './kube-text';
import type { Settings } from './settings';
import { encodeBase64 } from './transform';

export type { KubeRef };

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

/** Access to the clusters of the kubeconfig. The only thing the backend changes is a single entry. */
export class Kube {
  constructor(private readonly settings: () => Pick<Settings, 'kubectl' | 'kubeconfig'>) {}

  contexts(): Promise<KubeContexts> {
    return this.call('kube_contexts');
  }

  namespaces(context: string): Promise<string[]> {
    return this.call('kube_namespaces', { context });
  }

  names(place: Omit<KubeRef, 'name' | 'key'>): Promise<string[]> {
    return this.call('kube_names', { ...place });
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
    const change = { context, namespace, kind, name, key, expected: expected === undefined ? null : stored(expected), value: stored(text) };
    const current = await this.call<KubeObject | null>('kube_write', { change });
    return current ? { text: entryText(current, key!) } : undefined;
  }

  backups(): Promise<KubeBackup[]> {
    return invoke('kube_backups');
  }

  /** The changed entry as it was. */
  async backupText({ id, place }: KubeBackup): Promise<string | undefined> {
    return entryText(await invoke<KubeObject>('kube_backup', { id }), place!.key!);
  }

  deleteBackups(): Promise<void> {
    return invoke('delete_kube_backups');
  }

  private async object({ context, namespace, kind, name }: KubeRef): Promise<KubeObject> {
    return JSON.parse(await this.call<string>('kube_object', { context, namespace, kind, name })) as KubeObject;
  }

  private call<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
    const { kubectl, kubeconfig } = this.settings();
    return invoke<T>(command, { ...args, kubectl, kubeconfig });
  }
}
