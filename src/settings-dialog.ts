import { LIMITS, type Settings } from './settings';
import { element, labelled } from './statusbar';

/** Resolves to the new settings, or to undefined when cancelled. */
export function editSettings(current: Settings): Promise<Settings | undefined> {
  const dialog = element('dialog', 'settings-dialog');
  const form = element('form');
  form.method = 'dialog';

  const tabSize = numberInput(current.tabSize, LIMITS.tabSize);
  const fontSize = numberInput(current.fontSize, LIMITS.fontSize);
  const wordWrap = element('input');
  wordWrap.type = 'checkbox';
  wordWrap.checked = current.wordWrap;

  const cancel = element('button', '', 'Abbrechen');
  cancel.type = 'button';
  cancel.addEventListener('click', () => dialog.close());
  const submit = element('button', 'primary', 'Sichern');
  submit.value = 'ok';
  const actions = element('div', 'actions');
  actions.append(cancel, submit);

  form.append(
    element('h2', '', 'Einstellungen'),
    labelled('Einrückung (Leerzeichen)', tabSize),
    labelled('Schriftgröße (px)', fontSize),
    labelled('Lange Zeilen umbrechen', wordWrap),
    actions,
  );
  dialog.append(form);
  document.body.append(dialog);

  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(
        dialog.returnValue === 'ok'
          ? { tabSize: tabSize.valueAsNumber, fontSize: fontSize.valueAsNumber, wordWrap: wordWrap.checked }
          : undefined,
      );
    });
    dialog.showModal();
    tabSize.select();
  });
}

function numberInput(value: number, [min, max]: readonly [number, number]): HTMLInputElement {
  const input = element('input');
  input.type = 'number';
  input.required = true;
  input.min = String(min);
  input.max = String(max);
  input.value = String(value);
  return input;
}
