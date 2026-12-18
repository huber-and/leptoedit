import { errorText, type App } from '../core/app';
import { askBackups, confirmDiscard } from '../ui/dialogs';
import type { Documents } from '../documents/documents';
import type { DocumentView } from '../core/document-view';
import { t } from '../core/i18n';
import type { Kube, KubeBackup, KubeRef, KubeSource } from './kube';
import { pickBackup } from './kube-backups';
import { describeObject, sameObject } from './kube-text';
import { confirmWrite } from './kube-write';
import { currentVersion, hasUnsavedText, type DocumentTab } from '../core/tabs';
import { element } from '../ui/statusbar';

/** Changes single entries of objects. A tab is locked until the user asks to edit it, and writing is a step of its own. */
export function createKubeEdit(app: App, parts: { kube: Kube; documents: Documents; view: DocumentView; bar: HTMLElement }) {
  const { editor, statusBar, tabs, updateStatus } = app;
  const { kube, documents, view, bar } = parts;
  /** Quitting has to ask about them, also about those of an earlier run. */
  let backupCount = 0;
  let busy = false;

  /** The active tab if it shows a single entry, or a hint why that is needed. */
  function activeEntry(): (DocumentTab & { origin: KubeRef & { key: string } }) | undefined {
    const tab = tabs.active;
    if (tab.kind === 'document' && tab.origin?.key !== undefined) return tab as ReturnType<typeof activeEntry>;
    statusBar.info(t('Das geht nur mit einem einzelnen Eintrag aus einem Cluster.', 'This only works with a single entry from a cluster.'));
    return undefined;
  }

  /** One after the other: a second click must not start the same again. */
  async function alone(action: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      await action();
    } finally {
      busy = false;
    }
  }

  const toggleEdit = () => alone(async () => {
    const tab = activeEntry();
    if (!tab) return;
    if (tab.editing) {
      const text = t(`Die Änderungen in „${tab.title}“ gehen verloren.`, `The changes in “${tab.title}” will be lost.`);
      if (hasUnsavedText(tab)) {
        if (!(await confirmDiscard(t('Bearbeiten beenden', 'Stop Editing'), text))) return;
        documents.replaceText(tab, tab.editing.text);
      }
      tab.editing = undefined;
    } else {
      // Starts from what the cluster has now, not from what was opened some time ago.
      const entry = await kube.entry(tab.origin);
      if (!tabs.all.includes(tab) || !tab.origin) return;
      if (entry.locked) return statusBar.error(entry.locked);
      if (entry.text === undefined) return statusBar.error(t('Den Eintrag gibt es nicht mehr.', 'The entry no longer exists.'));
      documents.replaceText(tab, entry.text);
      if (tab.model.getValue() !== entry.text) {
        return statusBar.error(t('Der Eintrag hat gemischte Zeilenenden oder unsichtbare Zeichen am Anfang, die beim Bearbeiten verloren gingen.', 'The entry has mixed line endings or invisible characters at its start, which editing would lose.'));
      }
      tab.editing = { text: entry.text };
    }
    if (tab === tabs.active) view.showDocument(tab);
    updateStatus();
    tabs.render();
    editor.focus();
  });

  const writeActive = () => alone(async () => {
    const tab = activeEntry();
    if (!tab) return;
    if (!tab.editing) return statusBar.info(t('Bitte zuerst „Eintrag bearbeiten“ wählen.', 'Please choose “Edit Entry” first.'));
    const value = tab.model.getValue();
    if (value === tab.editing.text) return statusBar.info(t('Der Eintrag wurde nicht geändert.', 'The entry was not changed.'));
    const version = currentVersion(tab);
    if (!(await write(tab.origin, tab.editing.text, value, tab.model.getLanguageId()))) return;
    tab.editing = { text: value };
    tabs.markSaved(tab, version);
    await refreshOthers(tab.origin, tab);
    updateStatus();
  });

  const showBackups = () => alone(async () => {
    const backups = await listBackups();
    if (backups.length === 0) return statusBar.info(t('Es gibt keine Cluster-Backups.', 'There are no cluster backups.'));
    const choice = await pickBackup(backups);
    if (choice === 'delete') {
      if ((await askBackups(backups.length)) === 'delete') await deleteBackups();
      return;
    }
    if (choice) await restore(choice);
  });

  /** Writes the old value of the one entry that was changed back, in the same way as any other change. */
  async function restore(backup: KubeBackup): Promise<void> {
    const ref = backup.place;
    if (!ref) return statusBar.error(t('Das Backup ist nicht lesbar.', 'The backup cannot be read.'));
    const old = await kube.backupText(backup);
    if (old === undefined) return statusBar.info(t('Den Eintrag gab es damals noch nicht.', 'The entry did not exist then.'));
    const current = await kube.entry(ref);
    if (current.locked) return statusBar.error(current.locked);
    if (current.text === old) return statusBar.info(t('Der Cluster hat bereits diesen Stand.', 'The cluster already has this state.'));
    if (await write(ref, current.text, old)) await refreshOthers(ref);
  }

  async function write(ref: KubeRef, before: string | undefined, after: string, language?: string): Promise<boolean> {
    const written = await confirmWrite(kube, { ref, before, after, language, font: editor.getRawOptions() });
    await listBackups().catch((error: unknown) => console.warn('backups', error));
    if (written) statusBar.info(t(`Geschrieben: ${describeObject(ref)}`, `Written: ${describeObject(ref)}`));
    return written;
  }

  /** Other tabs of the object show the new state, unless they hold changes of their own. */
  async function refreshOthers(ref: KubeRef, except?: DocumentTab): Promise<void> {
    const object = { ...ref, key: undefined };
    for (const tab of [...tabs.all]) {
      if (tab.kind !== 'document' || tab === except || !tab.origin || hasUnsavedText(tab) || !sameObject({ ...tab.origin, key: undefined } as KubeSource, object)) continue;
      await documents.reloadTab(tab).catch((error: unknown) => statusBar.error(errorText(error)));
    }
  }

  async function listBackups(): Promise<KubeBackup[]> {
    const backups = await kube.backups();
    backupCount = backups.length;
    tabs.render();
    return backups;
  }

  async function deleteBackups(): Promise<void> {
    await kube.deleteBackups();
    await listBackups();
    statusBar.info(t('Die Cluster-Backups sind gelöscht.', 'The cluster backups are deleted.'));
  }

  /** Asks what becomes of the backups. Returns false when the app should stay open. */
  async function mayQuit(): Promise<boolean> {
    if (backupCount === 0) return true;
    const choice = await askBackups(backupCount);
    if (choice === 'delete') await deleteBackups();
    return choice !== 'cancel';
  }

  const place = element('span', 'cluster-place');
  const barButton = (action: () => Promise<void>) => {
    const button = element('button');
    button.type = 'button';
    button.addEventListener('click', () => void action().catch((error: unknown) => statusBar.error(errorText(error))));
    return button;
  };
  const writeButton = barButton(writeActive);
  writeButton.textContent = t('In den Cluster schreiben …', 'Write to Cluster …');
  const editButton = barButton(toggleEdit);
  bar.append(place, element('span', 'toolbar-space'), writeButton, editButton);

  /** The bar above the text of a single entry. */
  function updateBar(): void {
    const tab = tabs.active;
    const entry = tab.kind === 'document' && tab.origin?.key !== undefined ? tab : undefined;
    bar.hidden = !entry;
    if (!entry) return;
    bar.classList.toggle('editing', entry.editing !== undefined);
    place.textContent = `${entry.editing ? t('In Bearbeitung', 'Editing') : t('Schreibgeschützt', 'Read-only')}: ${describeObject(entry.origin!)}`;
    place.title = place.textContent;
    writeButton.hidden = !entry.editing;
    writeButton.disabled = !hasUnsavedText(entry);
    editButton.textContent = entry.editing ? t('Bearbeiten beenden', 'Stop Editing') : t('Bearbeiten', 'Edit');
  }

  return { toggleEdit, writeActive, showBackups, listBackups, mayQuit, updateBar, hasBackups: () => backupCount > 0 };
}

export type KubeEdit = ReturnType<typeof createKubeEdit>;
