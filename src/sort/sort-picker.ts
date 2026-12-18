import { t } from '../core/i18n';
import { ALPHABETICAL, type SortOrder } from './sort-orders';
import { element, labelled } from '../ui/dom';
import { Modal } from '../ui/modal';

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
  const modal = new Modal('sort-picker');
  const select = element('select');
  for (const { name } of choices) select.add(new Option(name));
  select.selectedIndex = Math.max(0, choices.findIndex(({ name }) => name === lastName));
  return modal.show(title, [labelled(label, select), modal.actions(modal.cancel(), modal.submit(action))], {
    focus: () => select.focus(),
    result: (value) => {
      if (value !== 'ok') return undefined;
      const chosen = choices[select.selectedIndex]!;
      lastNames.set(title, chosen.name);
      return chosen;
    },
  });
}
