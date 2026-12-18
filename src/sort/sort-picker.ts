import { t } from '../core/i18n';
import { ALPHABETICAL, type SortOrder } from './sort-orders';
import { element, labelled } from '../ui/statusbar';

/** The dialog starts with the choice that was made last, per purpose. */
const lastNames = new Map<string, string>();

/** Asks for an order. Resolves to undefined when cancelled. */
export function pickSortOrder(orders: readonly SortOrder[]): Promise<SortOrder | undefined> {
  return pick([...orders, ALPHABETICAL], t('Schlüssel sortieren', 'Sort Keys'), t('Sortieren', 'Sort'));
}

/** Asks which format a new one starts from. Undefined stands for the empty template, null for cancelled. */
export async function pickTemplate(orders: readonly SortOrder[]): Promise<SortOrder | undefined | null> {
  const empty: SortOrder = { ...ALPHABETICAL, name: t('Leere Vorlage', 'Empty template') };
  const chosen = await pick([empty, ...orders], t('Neues Sortierformat', 'New Sort Format'), t('Anlegen', 'Create'), t('Vorlage', 'Template'));
  return chosen === undefined ? null : chosen === empty ? undefined : chosen;
}

function pick(choices: readonly SortOrder[], title: string, action: string, label = t('Sortierung', 'Sort order')): Promise<SortOrder | undefined> {
  const lastName = lastNames.get(title);
  const dialog = element('dialog', 'sort-picker');
  const form = element('form');
  form.method = 'dialog';
  const select = element('select');
  for (const { name } of choices) select.add(new Option(name));
  select.selectedIndex = Math.max(0, choices.findIndex(({ name }) => name === lastName));

  const submit = element('button', 'primary', action);
  submit.value = 'ok';
  const cancel = element('button', '', t('Abbrechen', 'Cancel'));
  cancel.type = 'button';
  cancel.addEventListener('click', () => dialog.close());
  const actions = element('div', 'actions');
  actions.append(cancel, submit);
  form.append(element('h2', '', title), labelled(label, select), actions);
  dialog.append(form);
  document.body.append(dialog);

  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (dialog.returnValue !== 'ok') return resolve(undefined);
      const chosen = choices[select.selectedIndex]!;
      lastNames.set(title, chosen.name);
      resolve(chosen);
    });
    dialog.showModal();
    select.focus();
  });
}
