import type { App } from '../core/app';
import type { Documents } from '../documents/documents';
import { t } from '../core/i18n';
import type { Kube, KubeContent, KubeSource } from './kube';
import { pickKubeObjects } from './kube-picker';
import { isLogRef, sameObject, titleOf } from './kube-text';
import { detectLanguage, languageFromFileName } from '../languages/detect';
import { hasUnsavedText, type DocumentTab } from '../core/tabs';

/** Opens objects of a cluster, single entries of them, and logs of pods as tabs. */
export function createKubeTabs(app: App, kube: Kube, documents: Documents) {
  const { statusBar, tabs } = app;
  let reading = false;

  /** Read from a cluster, so it counts as saved. Log, entry by its name, otherwise the YAML of the object. */
  function openObject(origin: KubeSource, { text, position }: KubeContent): DocumentTab {
    const { key } = origin;
    const language = isLogRef(origin) ? 'log' : key === undefined ? 'yaml' : (languageFromFileName(key) ?? detectLanguage(text));
    const tab = tabs.addSaved(text, titleOf(origin), language);
    tab.origin = origin;
    tab.position = position;
    return tab;
  }

  async function openKube(): Promise<void> {
    if (reading) return;
    reading = true;
    const config = await kube.contexts().finally(() => (reading = false));
    if (config.contexts.length === 0) return statusBar.error(t('Die kubeconfig enthält keinen Kontext.', 'The kubeconfig contains no context.'));
    // Another dialog or a comparison may have been opened meanwhile.
    if (document.querySelector('dialog[open]')) return;
    const load = (refs: KubeSource[]) => Promise.all(refs.map(async (ref) => ({ ref, content: await kube.read(ref) })));
    const loaded = await pickKubeObjects(kube, config, load);
    if (!loaded) return;
    const replaced = tabs.active;
    const opened = loaded.map(({ ref, content }) => {
      const existing = tabs.all.find((tab) => tab.kind === 'document' && tab.origin && sameObject(tab.origin, ref));
      if (existing?.kind !== 'document') return openObject(ref, content);
      // Changes that are not written yet stay.
      // A followed log is up to date, and goes on from where it is.
      if (!hasUnsavedText(existing) && !existing.follower) documents.showObject(existing, content);
      return existing;
    });
    // Of several, the first: comparing then suggests it and the one beside it.
    tabs.activate(opened[0]!);
    documents.removeBlank(replaced);
  }

  return { openKube };
}

export type KubeTabs = ReturnType<typeof createKubeTabs>;
