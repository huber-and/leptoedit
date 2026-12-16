import { invoke } from '@tauri-apps/api/core';
import type { KubeKind } from './kube-text';
import type { Settings } from './settings';

export interface KubeContexts {
  readonly current: string | null;
  readonly contexts: ReadonlyArray<{ readonly name: string; readonly namespace: string }>;
}

export interface KubeRef {
  readonly context: string;
  readonly namespace: string;
  readonly kind: KubeKind;
  readonly name: string;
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

  async object(ref: KubeRef): Promise<Parameters<typeof import('./kube-text').objectText>[0]> {
    return JSON.parse(await this.call<string>('kube_object', { ...ref }));
  }

  private call<T>(command: string, args: Record<string, string> = {}): Promise<T> {
    const { kubectl, kubeconfig } = this.settings();
    return invoke<T>(command, { ...args, kubectl, kubeconfig });
  }
}
