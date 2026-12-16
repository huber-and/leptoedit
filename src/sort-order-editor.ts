import { t } from './i18n';
import type { SortOrder } from './sort-orders';
import { element, labelled } from './statusbar';

const split = (text: string, separator: string) => text.split(separator).map((part) => part.trim()).filter(Boolean);

/** The list of all orders on the left, the selected one on the right. */
export function createSortOrderEditor(): { node: HTMLElement; read(): SortOrder[]; write(orders: readonly SortOrder[]): void } {
  let orders: SortOrder[] = [];
  const node = element('div', 'sort-orders');

  const list = element('select');
  list.size = 9;
  list.setAttribute('aria-label', t('Sortierungen', 'Sort orders'));
  const button = (text: string, title: string, action: () => void) => {
    const result = element('button', '', text);
    result.type = 'button';
    result.title = title;
    result.setAttribute('aria-label', title);
    result.addEventListener('click', action);
    return result;
  };
  const add = button('+', t('Sortierung hinzufügen', 'Add a sort order'), () => {
    orders.push({ name: t('Neue Sortierung', 'New sort order'), files: [], order: [] });
    show(orders.length - 1);
    name.focus();
    name.select();
  });
  const remove = button('−', t('Sortierung entfernen', 'Remove the sort order'), () => {
    orders.splice(list.selectedIndex, 1);
    show(Math.min(list.selectedIndex, orders.length - 1));
  });
  const move = (step: number) => {
    const from = list.selectedIndex;
    orders.splice(from + step, 0, ...orders.splice(from, 1));
    show(from + step);
  };
  const up = button('↑', t('Nach oben', 'Move up'), () => move(-1));
  const down = button('↓', t('Nach unten', 'Move down'), () => move(1));
  const buttons = element('div', 'sort-orders-buttons');
  buttons.append(add, remove, up, down);
  const left = element('div');
  left.append(list, buttons);

  const input = (placeholder: string) => {
    const result = element('input');
    result.type = 'text';
    result.spellcheck = false;
    result.placeholder = placeholder;
    return result;
  };
  const name = input('');
  const files = input('compose*.yaml, compose*.yml');
  const order = element('textarea');
  order.rows = 6;
  order.spellcheck = false;
  order.placeholder = t('Alphabetisch', 'Alphabetical');
  const fields = element('div', 'sort-orders-fields');
  fields.append(
    labelled(t('Name', 'Name'), name),
    labelled(t('Nur für Dateien (optional)', 'Only for files (optional)'), files),
    labelled(t('Reihenfolge', 'Order'), order),
  );
  fields.addEventListener('input', () => {
    const index = list.selectedIndex;
    orders[index] = { name: name.value.trim(), files: split(files.value, ','), order: split(order.value, '\n') };
    list.options[index]!.text = name.value;
  });

  function show(index: number): void {
    list.replaceChildren(...orders.map((item) => new Option(item.name)));
    list.selectedIndex = index;
    showSelected();
  }
  function showSelected(): void {
    const index = list.selectedIndex;
    const selected = orders[index];
    name.value = selected?.name ?? '';
    files.value = selected?.files.join(', ') ?? '';
    order.value = selected?.order.join('\n') ?? '';
    for (const field of [name, files, order, remove]) field.disabled = !selected;
    up.disabled = index <= 0;
    down.disabled = !selected || index === orders.length - 1;
  }
  list.addEventListener('change', showSelected);

  const hint = element(
    'p',
    'hint',
    t(
      'Die Reihenfolge gilt für die erste Ebene: ein Schlüssel pro Zeile, * steht für alle übrigen. Beim Sortieren wird die Sortierung genommen, von deren Schlüsseln die meisten im Dokument vorkommen, mindestens zwei. Eine Sortierung mit Dateinamen gilt nur für diese Dateien und hat dort Vorrang.',
      'The order applies to the first level: one key per line, * stands for all others. Sorting takes the order that shares the most keys with the document, at least two. An order with file names is only for these files and comes first there.',
    ),
  );
  node.append(left, fields, hint);
  return {
    node,
    read: () => orders,
    write: (value) => {
      orders = [...value];
      show(orders.length ? 0 : -1);
    },
  };
}
