import { call } from '../platform/backend';
import { errorText, type App } from '../core/app';
import type { Comparing } from '../compare/comparing';
import { confirmCloseTab, confirmDiscard } from '../ui/dialogs';
import { loadFile } from './files';
import type { DocumentView } from '../core/document-view';
import { HexDocument } from '../hex/hex-document';
import type { HexView } from '../hex/hex-view';
import { t } from '../core/i18n';
import type { Kube } from '../kube/kube';
import type { Logs } from '../logs/logs';
import type { RecentFiles } from './recent';
import { hasUnsavedText, type FileTab } from '../core/tabs';
import type { TextActions } from '../format/text-actions';
import { createConversions } from './conversions';
import { createReloading } from './reloading';
import { createSaving } from './saving';
import { decodeText, type DecodedText } from './text-codec';

/** Opening and closing; saving, reloading and conversions come from their own modules. */
export function createDocuments(app: App, parts: {
  logs: Logs;
  textActions: TextActions;
  hexView: HexView;
  view: DocumentView;
  kube: Kube;
  recentFiles: () => RecentFiles;
  comparing: () => Comparing;
  /** Learns of every file written. */
  saved?: (path: string) => void;
}) {
  const { statusBar, tabs } = app;
  const reloading = createReloading(app, parts);
  const saving = createSaving(app, { ...parts, reloading, rememberFile });
  const conversions = createConversions(app, { textActions: parts.textActions, saving, reloading });
  const { saveTab } = saving;

  async function openPath(path: string): Promise<void> {
    const existing = tabs.all.find((tab) => tab.path === path);
    if (existing) {
      tabs.activate(existing);
      return rememberFile(path);
    }
    const file = await loadFile(path);
    const replaced = tabs.active;
    let decoded: DecodedText | undefined;
    let notText = '';
    try {
      decoded = decodeText(file.bytes);
    } catch (error) {
      notText = errorText(error);
    }
    const opened = decoded
      ? tabs.addFile(path, file.name, decoded.text, decoded.encoding, file.stamp)
      : tabs.addHexFile(path, file.name, new HexDocument(file.bytes), file.stamp);
    tabs.activate(opened);
    rememberFile(path);
    removeBlank(replaced);
    if (notText) statusBar.info(t(`${notText} Sie wird als Hex angezeigt.`, `${notText} It is shown as hex.`));
    if (decoded?.encoding === 'windows-1252') {
      statusBar.info(t('Die Datei ist nicht UTF-8 und wird als Windows-1252 gelesen. Die Kodierung lässt sich hier unten ändern.', 'The file is not UTF-8 and is read as Windows-1252. You can change the encoding down here.'));
    }
    if (decoded?.mixedEol) statusBar.info(t('Gemischte Zeilenenden werden beim Sichern vereinheitlicht.', 'Mixed line endings will be unified on save.'));
  }

  /** The empty tab of the start makes room for what was opened. */
  function removeBlank(tab: FileTab): void {
    if (tab.path !== undefined || hasUnsavedText(tab)) return;
    if (tab.kind === 'document' && (tab.origin || parts.comparing().current?.uses(tab.model))) return;
    tabs.remove(tab);
  }

  /** Runs on the side: a problem with the list must not get in the way of the file itself. */
  function rememberFile(path: string): void {
    parts.recentFiles().remember(path).catch((error: unknown) => console.warn('recent files', error));
  }

  async function openRecent(path: string): Promise<void> {
    if (document.querySelector('dialog[open]')) return;
    if (await parts.recentFiles().allow(path)) return openPath(path);
    statusBar.error(t(`Die Datei gibt es nicht mehr: ${path}`, `The file no longer exists: ${path}`));
  }

  async function openPaths(paths: string[]): Promise<void> {
    // A file from the Finder or Explorer would open unseen behind the comparison.
    if (paths.length) await parts.comparing().closeComparison();
    const problems: string[] = [];
    for (const path of paths) {
      try {
        await openPath(path);
      } catch (error) {
        problems.push(`${path}: ${errorText(error)}`);
      }
    }
    if (problems.length) statusBar.error(`${t('Öffnen fehlgeschlagen.', 'Opening failed.')} ${problems.join(' ')}`);
  }

  /** Files handed over by the Finder, the Dock or the terminal command. */
  async function openRequests(): Promise<void> {
    await openPaths(await call('take_open_requests'));
  }










  function mustConfirm(tab: FileTab): boolean {
    if (tab.path === undefined && app.settings.confirmClose === 'files' && !(tab.kind === 'document' && tab.editing)) return false;
    return hasUnsavedText(tab);
  }




  /** Returns false when the user wants to keep the tab. */
  async function closeTab(tab: FileTab): Promise<boolean> {
    if (mustConfirm(tab) && tab.kind === 'document' && tab.origin) {
      // There is no file to save to, and a cluster is not changed in passing.
      const text = t(`„${tab.title}“ enthält Änderungen, die nicht in den Cluster geschrieben sind. Verwerfen?`, `“${tab.title}” contains changes that are not written to the cluster. Discard them?`);
      if (!(await confirmDiscard(t('Tab schließen', 'Close Tab'), text))) return false;
    } else if (mustConfirm(tab)) {
      const choice = await confirmCloseTab(tab.title);
      if (choice === 'cancel') return false;
      if (choice === 'save' && !(await saveTab(tab, false))) return false;
    }
    tabs.remove(tab);
    return true;
  }

  /** Asks for each tab with unsaved text. Cancelling one keeps it and all that come after it. */
  async function closeTabs(closing: FileTab[]): Promise<void> {
    // Otherwise every closed tab would show its neighbour for a moment.
    const kept = tabs.all.find((tab) => !closing.includes(tab));
    if (kept && closing.includes(tabs.active)) tabs.activate(kept);
    for (const tab of closing) if (!(await closeTab(tab))) return;
  }

  return { ...reloading, ...saving, ...conversions, removeBlank, openPath, rememberFile, openRecent, openPaths, openRequests, mustConfirm, closeTab, closeTabs };
}

export type Documents = ReturnType<typeof createDocuments>;
