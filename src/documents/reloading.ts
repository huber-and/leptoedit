import type { App } from '../core/app';
import { t } from '../core/i18n';
import { modelText, type monaco } from '../core/monaco-setup';
import { currentVersion, hasUnsavedText, type DocumentTab, type FileTab } from '../core/tabs';
import type { HexView } from '../hex/hex-view';
import type { Kube, KubeContent } from '../kube/kube';
import type { Logs } from '../logs/logs';
import { confirmDiscard } from '../ui/dialogs';
import { loadFile, readStamp, sameStamp } from './files';
import { decodeText } from './text-codec';

/** Noticing changes by other programs and reading files and cluster objects again. */
export function createReloading(app: App, { logs, hexView, kube }: { logs: Logs; hexView: HexView; kube: Kube }) {
  const { statusBar, tabs, updateStatus } = app;
  let checkingFiles = false;

  /** A file that cannot be read any more, for example because it was deleted, counts as unchanged. */
  async function changedOnDisk(tab: FileTab): Promise<boolean> {
    if (!tab.path || !tab.stamp) return false;
    const current = await readStamp(tab.path).catch(() => undefined);
    return current !== undefined && !sameStamp(current, tab.stamp);
  }

  /** Replaces the tab's content with the file's. Throws when the file does not fit the view any more. */
  async function reloadTab(tab: FileTab, encoding = tab.chosenEncoding): Promise<void> {
    if (tab.kind === 'document' && tab.origin) return showObject(tab, await kube.read(tab.origin));
    const file = await loadFile(tab.path!);
    if (tab.kind === 'hex') {
      tab.document.reset(file.bytes);
      hexView.render();
    } else {
      const decoded = decodeText(file.bytes, encoding);
      const added = tab.encoding === decoded.encoding ? appendedText(tab.model, decoded.text) : undefined;
      tab.encoding = decoded.encoding;
      if (added === undefined) logs.replaceContent(tab, decoded.text);
      else logs.appendLines(tab, added, false);
    }
    tab.stamp = file.stamp;
    tab.outdated = false;
    tabs.markSaved(tab, currentVersion(tab));
    if (tab === tabs.active) updateStatus();
  }

  /** Marks the tabs whose files other programs have changed. Reloading them is up to the user. */
  async function checkFiles(): Promise<void> {
    if (checkingFiles) return;
    checkingFiles = true;
    try {
      for (const tab of [...tabs.all]) {
        if (tab.kind === 'document' && tab.follower) continue;
        const outdated = await changedOnDisk(tab);
        // The tab may have been closed or followed while the file was looked at.
        if (outdated === (tab.outdated ?? false) || !tabs.all.includes(tab) || (tab.kind === 'document' && tab.follower)) continue;
        tab.outdated = outdated;
        tabs.render();
        if (tab !== tabs.active) continue;
        updateStatus();
        if (outdated) statusBar.info(t('Die Datei wurde von einem anderen Programm geändert. „Neu laden“ zeigt den neuen Stand.', 'Another program has changed the file. “Reload” shows the new state.'));
      }
    } finally {
      checkingFiles = false;
    }
  }

  /** For a text that comes from somewhere else than a file. */
  function replaceText(tab: DocumentTab, text: string): void {
    if (tab.model.isDisposed()) return;
    logs.replaceContent(tab, text);
    tabs.markSaved(tab, currentVersion(tab));
  }

  /** The state of the cluster, which further changes are then based on. */
  function showObject(tab: DocumentTab, { text, position }: KubeContent): void {
    tab.position = position;
    replaceText(tab, text);
    if (tab.editing) tab.editing = { text };
  }

  async function reloadActive(): Promise<void> {
    const tab = tabs.active;
    if (!tab.path && !(tab.kind === 'document' && tab.origin)) return statusBar.info(t('Dieser Tab gehört zu keiner Datei.', 'This tab does not belong to a file.'));
    if (tab.kind === 'document' && tab.follower) return;
    const text = t(`Die Änderungen in „${tab.title}“ gehen verloren.`, `The changes in “${tab.title}” will be lost.`);
    if (hasUnsavedText(tab) && !(await confirmDiscard(t('Neu laden', 'Reload'), text))) return;
    await reloadTab(tab);
    statusBar.info(t('Neu geladen', 'Reloaded'));
  }

  return { changedOnDisk, reloadTab, checkFiles, replaceText, showObject, reloadActive };
}

export type Reloading = ReturnType<typeof createReloading>;

/** What was added at the end, or undefined when anything else changed. */
function appendedText(model: monaco.editor.ITextModel, text: string): string | undefined {
  const old = modelText(model);
  const next = text.replace(/\r\n?/g, '\n');
  return next.startsWith(old) ? next.slice(old.length) : undefined;
}
