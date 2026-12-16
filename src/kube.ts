import { invoke } from '@tauri-apps/api/core';
import { t } from './i18n';
import { entries, entryText, objectText, type KubeObject, type KubeRef } from './kube-text';
import type { Settings } from './settings';

export type { KubeRef };

export interface KubeContexts {
  readonly current: string | null;
  readonly contexts: ReadonlyArray<{ readonly name: string; readonly namespace: string }>;
}

/** Read access to the clusters of the kubeconfig. The backend offers nothing that writes. */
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

  private async object({ context, namespace, kind, name }: KubeRef): Promise<KubeObject> {
    return JSON.parse(await this.call<string>('kube_object', { context, namespace, kind, name })) as KubeObject;
  }

  private call<T>(command: string, args: Record<string, string> = {}): Promise<T> {
    const { kubectl, kubeconfig } = this.settings();
    return invoke<T>(command, { ...args, kubectl, kubeconfig });
  }
}
