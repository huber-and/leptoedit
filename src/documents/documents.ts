import { invoke } from '@tauri-apps/api/core';
import { errorText, type App } from '../core/app';
import type { Comparing } from '../compare/comparing';
import type { LanguageId } from '../languages/detect';
import { askEncodingUse, confirmCloseTab, confirmDiscard, confirmOverwrite } from '../ui/dialogs';
import { loadFile, pickSavePath, readStamp, sameStamp, saveFile } from './files';
import type { DocumentView } from '../core/document-view';
import { HexDocument } from '../hex/hex-document';
import type { HexView } from '../hex/hex-view';
import { t } from '../core/i18n';
import type { Kube, KubeContent } from '../kube/kube';
import type { Logs } from '../logs/logs';
import { modelText, monaco, textChunks } from '../core/monaco-setup';
import type { RecentFiles } from './recent';
import { currentVersion, hasUnsavedText, type DocumentTab, type FileTab, type HexTab } from '../core/tabs';
import type { TextActions } from '../format/text-actions';
import { decodeText, encodeText, ENCODINGS, type DecodedText, type Encoding } from './text-codec';

/** Opening, saving, reloading and closing. */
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
  const { editor, statusBar, tabs, updateStatus } = app;
  const { logs, textActions, hexView, view, kube } = parts;
  let checkingFiles = false;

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
    await openPaths(await invoke<string[]>('take_open_requests'));
  }

  function contentBytes(tab: FileTab): Uint8Array {
    return tab.kind === 'hex' ? tab.document.bytes : encodeText(textChunks(tab.model), tab.encoding);
  }

  /** The clean-ups the user may have switched on. Each is one undoable edit. */
  function tidyBeforeSave({ model }: DocumentTab): void {
    const edits: monaco.editor.IIdentifiedSingleEditOperation[] = [];
    if (app.settings.trimOnSave) {
      const matches = model.findMatches('[ \\t]+$', false, true, false, null, false, Number.MAX_SAFE_INTEGER);
      edits.push(...matches.map(({ range }) => ({ range, text: '' })));
    }
    const last = model.getLineCount();
    const end = model.getLineMaxColumn(last);
    const endsBlank = model.getLineContent(last).trim() === '';
    if (app.settings.finalNewline && end > 1 && !(app.settings.trimOnSave && endsBlank)) {
      edits.push({ range: new monaco.Range(last, end, last, end), text: model.getEOL() });
    }
    if (edits.length === 0) return;
    model.pushStackElement();
    model.pushEditOperations(editor.getSelections(), edits, () => null);
    model.pushStackElement();
  }

  /** Returns false when the user cancelled or writing failed. */
  async function saveTab(tab: FileTab, askForPath: boolean): Promise<boolean> {
    const origin = tab.kind === 'document' ? tab.origin : undefined;
    if (origin && !askForPath) {
      statusBar.info(
        tab.kind === 'document' && tab.editing
          ? t('Sichern schreibt nicht in den Cluster. Dafür gibt es „In den Cluster schreiben“, für eine Datei „Sichern unter“.', 'Save does not write to the cluster. Use “Write to Cluster” for that, or “Save As” for a file.')
          : t('Objekte aus dem Cluster lassen sich nur mit „Sichern unter“ als Datei ablegen.', 'Objects from the cluster can only be written to a file with “Save As”.'),
      );
      return false;
    }
    const language = tab.kind === 'document' ? (tab.model.getLanguageId() as LanguageId) : undefined;
    const path = (!askForPath && tab.path) || (await pickSavePath(origin?.key ?? origin?.name ?? tab.title, language, tab.path ?? tab.suggestedPath));
    if (!path) return false;
    // The log of a pod goes on in the cluster. The file gets what there is.
    if (tab.kind === 'document' && tab.follower && origin) logs.stopFollowing(tab);
    if (tab.kind === 'document' && tab.follower) {
      statusBar.info(t('Während des Mitlesens wird nicht gesichert.', 'Saving is off while the file is being followed.'));
      return false;
    }
    if (path === tab.path && (await changedOnDisk(tab))) {
      const choice = await confirmOverwrite(tab.title);
      if (choice === 'reload') await reloadTab(tab);
      if (choice !== 'overwrite') return false;
    }
    if (tab.kind === 'document') tidyBeforeSave(tab);
    const version = currentVersion(tab);
    try {
      tab.title = await saveFile(path, contentBytes(tab));
    } catch (error) {
      statusBar.error(t(`Sichern fehlgeschlagen: ${errorText(error)}`, `Saving failed: ${errorText(error)}`));
      return false;
    }
    if (path !== tab.path) rememberFile(path);
    tab.path = path;
    tab.stamp = await readStamp(path).catch(() => undefined);
    tab.outdated = false;
    tab.untitledNumber = undefined;
    tab.suggestedPath = undefined;
    if (tab.kind === 'document' && origin) {
      // From now on the tab belongs to the file.
      tab.origin = undefined;
      tab.editing = undefined;
      tab.position = undefined;
      logs.refreshView(tab);
      if (tab === tabs.active) view.showDocument(tab);
    }
    tabs.markSaved(tab, version);
    updateStatus();
    statusBar.info(t('Gesichert', 'Saved'));
    parts.saved?.(path);
    return true;
  }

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

  function mustConfirm(tab: FileTab): boolean {
    if (tab.path === undefined && app.settings.confirmClose === 'files' && !(tab.kind === 'document' && tab.editing)) return false;
    return hasUnsavedText(tab);
  }

  /** Switches the active tab between text and bytes. */
  function toggleHex(): void {
    const tab = tabs.active;
    if (tab.kind === 'document' && tab.editing) return statusBar.info(t('Einträge aus dem Cluster lassen sich nur als Text bearbeiten.', 'Entries from the cluster can only be edited as text.'));
    if (tab.kind === 'document' && !textActions.editableDocument()) return;
    if (tab.kind === 'document') return tabs.convertToHex(tab, new HexDocument(contentBytes(tab)));
    showAsText(tab, tab.chosenEncoding);
  }

  function showAsText(tab: HexTab, wanted: Encoding | undefined): void {
    try {
      const { text, encoding, mixedEol } = decodeText(tab.document.bytes, wanted);
      tabs.convertToText(tab, text, encoding);
      if (mixedEol) statusBar.info(t('Gemischte Zeilenenden werden beim Sichern vereinheitlicht.', 'Mixed line endings will be unified on save.'));
    } catch (error) {
      statusBar.error(t(`Keine Textansicht möglich. ${errorText(error)}`, `No text view possible. ${errorText(error)}`));
    }
  }

  async function changeEncoding(encoding: Encoding): Promise<void> {
    const tab = tabs.active;
    if (tab.kind === 'hex') {
      tab.chosenEncoding = encoding;
      return showAsText(tab, encoding);
    }
    if (tab.origin) return statusBar.info(t('Die Kodierung von Objekten aus dem Cluster steht fest.', 'The encoding of objects from the cluster is fixed.'));
    if (tab.follower) return statusBar.info(t('Bitte zuerst das Mitlesen beenden.', 'Please stop following first.'));
    const use = tab.path ? await askEncodingUse(tab.title, ENCODINGS[encoding].label, hasUnsavedText(tab)) : 'convert';
    if (use === 'cancel' || !tabs.all.includes(tab)) return;
    if (use === 'reread') await reloadTab(tab, encoding);
    else {
      // Fails right here, and not only on saving, when the encoding lacks a character.
      encodeText(textChunks(tab.model), encoding);
      tab.encoding = encoding;
      tabs.render();
    }
    tab.chosenEncoding = tab.encoding;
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

  return { removeBlank, replaceText, showObject, openPath, rememberFile, openRecent, openPaths, openRequests, contentBytes, tidyBeforeSave, saveTab, changedOnDisk, reloadTab, checkFiles, reloadActive, mustConfirm, toggleHex, showAsText, changeEncoding, closeTab, closeTabs };
}

/** What was added at the end, or undefined when anything else changed. */
function appendedText(model: monaco.editor.ITextModel, text: string): string | undefined {
  const old = modelText(model);
  const next = text.replace(/\r\n?/g, '\n');
  return next.startsWith(old) ? next.slice(old.length) : undefined;
}

export type Documents = ReturnType<typeof createDocuments>;
