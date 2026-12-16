import type { App } from './app';
import type { Documents } from './documents';
import { t } from './i18n';
import type { Kube, KubeRef } from './kube';
import { pickKubeObjects } from './kube-picker';
import { sameObject } from './kube-text';
import { hasUnsavedText } from './tabs';

/** Opens objects of a cluster, or single entries of them, as tabs. */
export function createKubeTabs(app: App, kube: Kube, documents: Documents) {
  const { statusBar, tabs } = app;
  let reading = false;

  async function openKube(): Promise<void> {
    if (reading) return;
    reading = true;
    const config = await kube.contexts().finally(() => (reading = false));
    if (config.contexts.length === 0) return statusBar.error(t('Die kubeconfig enthält keinen Kontext.', 'The kubeconfig contains no context.'));
    // Another dialog or a comparison may have been opened meanwhile.
    if (document.querySelector('dialog[open]')) return;
    const load = (refs: KubeRef[]) => Promise.all(refs.map(async (ref) => ({ ref, text: await kube.text(ref) })));
    const loaded = await pickKubeObjects(kube, config, load);
    if (!loaded) return;
    const replaced = tabs.active;
    const opened = loaded.map(({ ref, text }) => {
      const existing = tabs.all.find((tab) => tab.kind === 'document' && tab.origin && sameObject(tab.origin, ref));
      if (existing?.kind !== 'document') return tabs.addObject(ref, text);
      // Changes that are not written yet stay.
      if (!hasUnsavedText(existing)) documents.showObject(existing, text);
      return existing;
    });
    // Of several, the first: comparing then suggests it and the one beside it.
    tabs.activate(opened[0]!);
    documents.removeBlank(replaced);
  }

  return { openKube };
}
