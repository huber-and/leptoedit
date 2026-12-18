import { t } from '../core/i18n';
import type { SortLibrary } from './sort-library';
import { element } from '../ui/statusbar';

/** What the settings show about the sort formats. They are changed as files, not here. */
export function createSortPanel(library: SortLibrary, actions: { openFolder(): void; newFormat(): void }): HTMLElement {
  const node = element('div', 'sort-panel');
  const replaced = new Set(library.own.map(({ name }) => name.toLowerCase()));
  const list = element('ul', 'sort-formats');
  list.setAttribute('aria-label', t('Sortierformate', 'Sort formats'));
  for (const order of library.orders) {
    const item = element('li');
    const where = order.file
      ? replaced.has(order.name.toLowerCase()) && library.builtIn.some((entry) => entry.order.name.toLowerCase() === order.name.toLowerCase())
        ? t(`${order.file}, ersetzt das mitgelieferte`, `${order.file}, replaces the built-in one`)
        : order.file
      : t('mitgeliefert', 'built-in');
    const scope = order.files.length ? order.files.join(', ') : order.match.length ? order.match.join(', ') : '';
    item.append(element('strong', '', order.name), element('span', 'hint', ` · ${where}${scope && ` · ${scope}`}`));
    list.append(item);
  }
  node.append(list);
  for (const problem of library.problems) node.append(element('p', 'error', problem));

  const button = (text: string, action: () => void) => {
    const result = element('button', '', text);
    result.type = 'button';
    result.addEventListener('click', action);
    return result;
  };
  const buttons = element('div', 'sort-panel-buttons');
  // The new format opens in a tab, so the dialog closes first and keeps what was changed in it.
  const newFormat = () => {
    node.closest('dialog')?.close('ok');
    actions.newFormat();
  };
  buttons.append(button(t('Neues Format …', 'New Format …'), newFormat), button(t('Ordner öffnen', 'Open Folder'), actions.openFolder));
  node.append(
    buttons,
    element(
      'p',
      'hint',
      t(
        `Eigene Formate sind YAML-Dateien in ${library.folder}. Sie werden beim Sichern und beim Start gelesen. Ein neues Format beginnt mit einer Vorlage, die erklärt, wie es aufgebaut ist.`,
        `Own formats are YAML files in ${library.folder}. They are read when saved and at the start. A new format begins with a template that explains how it is built.`,
      ),
    ),
  );
  return node;
}
