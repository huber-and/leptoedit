import { message } from '@tauri-apps/plugin-dialog';
import { t } from '../core/i18n';

export type CloseChoice = 'save' | 'discard' | 'cancel';

const SAVE = t('Sichern', 'Save');
const DISCARD = t('Verwerfen', 'Discard');
const CANCEL = t('Abbrechen', 'Cancel');

export async function confirmCloseTab(title: string): Promise<CloseChoice> {
  const result = await message(
    t(`„${title}“ enthält nicht gesicherten Text. Verwerfen?`, `“${title}” contains unsaved text. Discard it?`),
    {
      title: t('Tab schließen', 'Close Tab'),
      kind: 'warning',
      buttons: { yes: SAVE, no: DISCARD, cancel: CANCEL },
    },
  );
  // Custom labels come back verbatim on some platforms and as Yes/No/Cancel on others.
  if (result === SAVE || result === 'Yes') return 'save';
  if (result === DISCARD || result === 'No') return 'discard';
  return 'cancel';
}

/** Another program changed the file since it was opened or saved here. */
export async function confirmOverwrite(title: string): Promise<'overwrite' | 'reload' | 'cancel'> {
  const overwrite = t('Überschreiben', 'Overwrite');
  const reload = t('Neu laden', 'Reload');
  const result = await message(
    t(
      `„${title}“ wurde von einem anderen Programm geändert. Überschreiben verwirft dessen Änderungen, Neu laden verwirft deine.`,
      `“${title}” was changed by another program. Overwrite discards its changes, Reload discards yours.`,
    ),
    {
      title: t('Datei geändert', 'File Changed'),
      kind: 'warning',
      buttons: { yes: overwrite, no: reload, cancel: CANCEL },
    },
  );
  if (result === overwrite || result === 'Yes') return 'overwrite';
  if (result === reload || result === 'No') return 'reload';
  return 'cancel';
}

/** A file can be read again in another encoding, or its text can be written in it. */
export async function askEncodingUse(
  title: string,
  encoding: string,
  unsaved: boolean,
): Promise<'reread' | 'convert' | 'cancel'> {
  const reread = t('Neu einlesen', 'Read Again');
  const convert = t('Umwandeln', 'Convert');
  const loss = unsaved ? t(' Deine Änderungen gehen dabei verloren.', ' Your changes will be lost.') : '';
  const result = await message(
    t(
      `Neu einlesen liest „${title}“ als ${encoding}. Das hilft bei falsch angezeigten Zeichen.${loss}\n\nUmwandeln behält den Text und schreibt ihn beim nächsten Sichern als ${encoding}.`,
      `Read Again reads “${title}” as ${encoding}. This helps when characters look wrong.${loss}\n\nConvert keeps the text and writes it as ${encoding} the next time you save.`,
    ),
    {
      title: t('Kodierung ändern', 'Change Encoding'),
      kind: 'info',
      buttons: { yes: reread, no: convert, cancel: CANCEL },
    },
  );
  if (result === reread || result === 'Yes') return 'reread';
  if (result === convert || result === 'No') return 'convert';
  return 'cancel';
}

export async function confirmDiscard(title: string, text: string): Promise<boolean> {
  const result = await message(text, {
    title,
    kind: 'warning',
    buttons: { ok: DISCARD, cancel: CANCEL },
  });
  return result === DISCARD || result === 'Ok';
}

/** The states of cluster objects from before they were changed. */
export async function askBackups(count: number): Promise<'delete' | 'keep' | 'cancel'> {
  const remove = t('Löschen', 'Delete');
  const keep = t('Behalten', 'Keep');
  const result = await message(
    t(
      `${count === 1 ? 'Es gibt ein Backup' : `Es gibt ${count} Backups`} von geänderten Cluster-Objekten. Secrets sind darin nicht verschlüsselt. Löschen?\n\nNach dem Löschen lässt sich der alte Stand nicht mehr wiederherstellen.`,
      `There ${count === 1 ? 'is one backup' : `are ${count} backups`} of changed cluster objects. Secrets are not encrypted in them. Delete?\n\nAfter that, the old state cannot be restored.`,
    ),
    { title: t('Cluster-Backups', 'Cluster Backups'), kind: 'warning', buttons: { yes: remove, no: keep, cancel: CANCEL } },
  );
  if (result === remove || result === 'Yes') return 'delete';
  if (result === keep || result === 'No') return 'keep';
  return 'cancel';
}

export async function askUpdateCheck(): Promise<boolean> {
  const yes = t('Ja', 'Yes');
  const result = await message(
    t(
      'Soll NabuEdit bei jedem Start nach einer neuen Version suchen? Dafür fragt die App bei GitHub nach. Installiert wird nur, was du bestätigst.\n\nDas lässt sich in den Einstellungen ändern.',
      'Should NabuEdit look for a new version at every start? The app asks GitHub for that. Nothing is installed without your consent.\n\nYou can change this in the settings.',
    ),
    { title: 'Updates', kind: 'info', buttons: { ok: yes, cancel: t('Nein', 'No') } },
  );
  return result === yes || result === 'Ok';
}

export async function confirmUpdate(version: string, current: string): Promise<boolean> {
  const install = t('Installieren', 'Install');
  const result = await message(
    t(
      `NabuEdit ${version} ist verfügbar, installiert ist ${current}. Die App startet nach dem Installieren neu. Geöffnete Tabs werden dabei geschlossen.`,
      `NabuEdit ${version} is available, ${current} is installed. The app restarts after installing. Open tabs are closed.`,
    ),
    { title: 'Update', kind: 'info', buttons: { ok: install, cancel: t('Später', 'Later') } },
  );
  return result === install || result === 'Ok';
}
