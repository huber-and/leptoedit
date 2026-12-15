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

export async function confirmDiscard(title: string, text: string): Promise<boolean> {
  const result = await message(text, {
    title,
    kind: 'warning',
    buttons: { ok: DISCARD, cancel: CANCEL },
  });
  return result === DISCARD || result === 'Ok';
}
