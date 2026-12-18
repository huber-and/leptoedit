import { errorText, type App } from '../core/app';
import type { DocumentView } from '../core/document-view';
import { t } from '../core/i18n';
import { monaco, textChunks } from '../core/monaco-setup';
import { currentVersion, type DocumentTab, type FileTab } from '../core/tabs';
import type { LanguageId } from '../languages/detect';
import type { Logs } from '../logs/logs';
import { confirmOverwrite } from '../ui/dialogs';
import { pickSavePath, readStamp, saveFile } from './files';
import type { Reloading } from './reloading';
import { encodeText } from './text-codec';

/** Writing tabs to files, after the clean-ups the user switched on. */
export function createSaving(app: App, parts: {
  logs: Logs;
  view: DocumentView;
  reloading: Reloading;
  rememberFile: (path: string) => void;
  /** Learns of every file written. */
  saved?: (path: string) => void;
}) {
  const { editor, statusBar, tabs, updateStatus } = app;
  const { logs, view, rememberFile } = parts;
  const { changedOnDisk, reloadTab } = parts.reloading;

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

  return { contentBytes, tidyBeforeSave, saveTab };
}

export type Saving = ReturnType<typeof createSaving>;
