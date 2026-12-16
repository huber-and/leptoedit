import { invoke } from '@tauri-apps/api/core';
import { objectText, type KubeRef } from './kube-text';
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

  names(place: Omit<KubeRef, 'name'>): Promise<string[]> {
    return this.call('kube_names', { ...place });
  }

  /** The content of an object, see `objectText`. */
  async text(ref: KubeRef): Promise<string> {
    return objectText(JSON.parse(await this.call<string>('kube_object', { ...ref })));
  }

  private call<T>(command: string, args: Record<string, string> = {}): Promise<T> {
    const { kubectl, kubeconfig } = this.settings();
    return invoke<T>(command, { ...args, kubectl, kubeconfig });
  }
}
