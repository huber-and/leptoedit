import { t } from './i18n';
import type { SortOrder } from './sort-orders';
import { element, labelled } from './statusbar';

/** The dialog starts with the order that was chosen last. */
let lastName: string | undefined;

/** Asks for an order. Resolves to undefined when cancelled. */
export function pickSortOrder(orders: readonly SortOrder[]): Promise<SortOrder | undefined> {
  const choices = [...orders, { name: t('Alphabetisch', 'Alphabetical'), files: [], order: [] }];
  const dialog = element('dialog', 'sort-picker');
  const form = element('form');
  form.method = 'dialog';
  const select = element('select');
  for (const { name } of choices) select.add(new Option(name));
  select.selectedIndex = Math.max(0, choices.findIndex(({ name }) => name === lastName));

  const submit = element('button', 'primary', t('Sortieren', 'Sort'));
  submit.value = 'ok';
  const cancel = element('button', '', t('Abbrechen', 'Cancel'));
  cancel.type = 'button';
  cancel.addEventListener('click', () => dialog.close());
  const actions = element('div', 'actions');
  actions.append(cancel, submit);
  form.append(element('h2', '', t('Schlüssel sortieren', 'Sort Keys')), labelled(t('Sortierung', 'Sort order'), select), actions);
  dialog.append(form);
  document.body.append(dialog);

  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (dialog.returnValue !== 'ok') return resolve(undefined);
      const chosen = choices[select.selectedIndex]!;
      lastName = chosen.name;
      resolve(chosen);
    });
    dialog.showModal();
    select.focus();
  });
}
