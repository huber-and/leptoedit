import { message } from '@tauri-apps/plugin-dialog';

export type CloseChoice = 'save' | 'discard' | 'cancel';

const SAVE = 'Sichern';
const DISCARD = 'Verwerfen';
const CANCEL = 'Abbrechen';

export async function confirmCloseTab(title: string): Promise<CloseChoice> {
  const result = await message(`„${title}“ enthält nicht gesicherten Text. Verwerfen?`, {
    title: 'Tab schließen',
    kind: 'warning',
    buttons: { yes: SAVE, no: DISCARD, cancel: CANCEL },
  });
  // Custom labels come back verbatim on some platforms and as Yes/No/Cancel on others.
  if (result === SAVE || result === 'Yes') return 'save';
  if (result === DISCARD || result === 'No') return 'discard';
  return 'cancel';
}

/** Another program changed the file since it was opened or saved here. */
export async function confirmOverwrite(title: string): Promise<'overwrite' | 'reload' | 'cancel'> {
  const overwrite = 'Überschreiben';
  const reload = 'Neu laden';
  const result = await message(
    `„${title}“ wurde von einem anderen Programm geändert. Überschreiben verwirft dessen Änderungen, Neu laden verwirft deine.`,
    { title: 'Datei geändert', kind: 'warning', buttons: { yes: overwrite, no: reload, cancel: CANCEL } },
  );
  if (result === overwrite || result === 'Yes') return 'overwrite';
  if (result === reload || result === 'No') return 'reload';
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
