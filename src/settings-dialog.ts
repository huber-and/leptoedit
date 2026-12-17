import { pickPath } from './files';
import { t } from './i18n';
import { DEFAULT_SETTINGS, GROUP_LABELS, SETTING_GROUPS, type Field, type Settings } from './settings';
import { createLogPreview } from './log-preview';
import { createSortOrderEditor } from './sort-order-editor';
import type { SortOrder } from './sort-orders';
import { element, labelled } from './statusbar';

interface Control {
  readonly node: HTMLElement;
  /** Belongs behind the field. */
  readonly button?: HTMLButtonElement;
  read(): unknown;
  write(value: unknown): void;
}

/** The dialog opens where it was left. */
let lastTab = 0;

/** Resolves to the new settings, or to undefined when cancelled. */
export function editSettings(current: Settings, fonts: readonly string[]): Promise<Settings | undefined> {
  const dialog = element('dialog', 'settings-dialog');
  const form = element('form');
  form.method = 'dialog';
  const controls = new Map<keyof Settings, Control>();

  const tabs = element('div', 'settings-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-orientation', 'vertical');
  tabs.setAttribute('aria-label', t('Bereiche', 'Sections'));
  const groups = element('div', 'settings-groups');
  const select = (index: number) => {
    lastTab = index;
    groups.scrollTop = 0;
    [...tabs.children].forEach((tab, at) => {
      tab.setAttribute('aria-selected', String(at === index));
      (tab as HTMLButtonElement).tabIndex = at === index ? 0 : -1;
      groups.children[at]!.classList.toggle('inactive', at !== index);
    });
  };
  for (const [id, fields] of Object.entries(SETTING_GROUPS)) {
    const index = groups.childElementCount;
    const tab = element('button', '', GROUP_LABELS[id as keyof typeof SETTING_GROUPS]);
    tab.type = 'button';
    tab.id = `settings-tab-${index}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `settings-panel-${index}`);
    tab.addEventListener('click', () => select(index));
    tabs.append(tab);
    const group = element('div');
    group.id = `settings-panel-${index}`;
    group.setAttribute('role', 'tabpanel');
    group.setAttribute('aria-labelledby', tab.id);
    for (const [key, field] of Object.entries(fields) as [keyof Settings, Field][]) {
      const control = createControl(field, fonts);
      control.write(current[key]);
      controls.set(key, control);
      if (field.type === 'sortOrders') {
        // Fills its tab and brings its own labels.
        group.append(control.node);
        continue;
      }
      const label = labelled(field.label, control.node);
      if (control.button) label.append(control.button);
      group.append(label);
    }
    if (id === 'log') group.append(createLogPreview(form, () => ({
      pattern: String(controls.get('logPattern')!.read()),
      hidden: String(controls.get('logHidden')!.read()),
      names: String(controls.get('logNames')!.read()),
    })));
    groups.append(group);
  }

  select(lastTab);
  tabs.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    select((lastTab + step + tabs.childElementCount) % tabs.childElementCount);
    (tabs.children[lastTab] as HTMLButtonElement).focus();
  });
  // The browser can only point at an invalid value when its tab is open.
  form.addEventListener(
    'invalid',
    (event) => {
      if (event.target !== groups.querySelector('input:invalid')) return;
      select([...groups.children].findIndex((group) => group.contains(event.target as Node)));
    },
    true,
  );

  const wrap = controls.get('wordWrap')!;
  const updateWrapColumn = () => {
    const ruler = (controls.get('ruler')!.node as HTMLInputElement).checked;
    (controls.get('wrapColumn')!.node as HTMLInputElement).disabled = !ruler && !['column', 'bounded'].includes(String(wrap.read()));
  };
  form.addEventListener('change', updateWrapColumn);
  updateWrapColumn();

  const reset = element('button', '', t('Standard', 'Default'));
  reset.type = 'button';
  reset.title = t('Alle Einstellungen auf den Standard setzen', 'Set all settings to their defaults');
  reset.addEventListener('click', () => {
    for (const [key, control] of controls) control.write(DEFAULT_SETTINGS[key]);
    updateWrapColumn();
    form.dispatchEvent(new Event('input'));
  });
  const cancel = element('button', '', t('Abbrechen', 'Cancel'));
  cancel.type = 'button';
  cancel.addEventListener('click', () => dialog.close());
  const submit = element('button', 'primary', t('Sichern', 'Save'));
  submit.value = 'ok';
  const actions = element('div', 'actions');
  actions.append(reset, element('span', 'toolbar-space'), cancel, submit);

  const body = element('div', 'settings-body');
  body.append(tabs, groups);
  form.append(element('h2', '', t('Einstellungen', 'Settings')), body, actions);
  dialog.append(form);
  document.body.append(dialog);

  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(
        dialog.returnValue === 'ok'
          ? (Object.fromEntries([...controls].map(([key, control]) => [key, control.read()])) as Settings)
          : undefined,
      );
    });
    dialog.showModal();
    tabs.children[lastTab]!.scrollIntoView({ block: 'nearest' });
  });
}

function createControl(field: Field, fonts: readonly string[]): Control {
  if (field.type === 'choice') {
    const node = element('select');
    for (const [value, label] of Object.entries(field.choices)) node.add(new Option(label, value));
    return { node, read: () => node.value, write: (value) => (node.value = String(value)) };
  }
  if (field.type === 'sortOrders') {
    const orders = createSortOrderEditor();
    return { node: orders.node, read: orders.read, write: (value) => orders.write(value as readonly SortOrder[]) };
  }
  if (field.type === 'font') {
    const node = element('select');
    node.add(new Option(t('Standard', 'Default'), ''));
    for (const name of fonts) node.add(new Option(name));
    const write = (value: unknown) => {
      const name = String(value);
      // Keeps a font that was set in the file or has been uninstalled since.
      if (![...node.options].some((option) => option.value === name)) node.add(new Option(name));
      node.value = name;
    };
    return { node, read: () => node.value, write };
  }
  if (field.type === 'text') {
    const node = field.rows ? element('textarea') : element('input');
    if (node instanceof HTMLTextAreaElement) node.rows = field.rows!;
    else node.type = 'text';
    node.className = 'wide';
    node.spellcheck = false;
    node.placeholder = field.placeholder;
    return { node, read: () => node.value.trim(), write: (value) => (node.value = String(value)) };
  }
  const node = element('input');
  if (field.type === 'boolean') {
    node.type = 'checkbox';
    return { node, read: () => node.checked, write: (value) => (node.checked = Boolean(value)) };
  }
  if (field.type === 'path') {
    node.type = 'text';
    node.spellcheck = false;
    node.placeholder = field.placeholder;
    const button = element('button', '', '…');
    button.type = 'button';
    button.title = t('Datei auswählen', 'Choose a file');
    button.setAttribute('aria-label', `${field.label}: ${button.title}`);
    button.addEventListener('click', () => void pickPath(field.label).then((path) => path && (node.value = path), () => undefined));
    return { node, button, read: () => node.value.trim(), write: (value) => (node.value = String(value)) };
  }
  node.type = 'number';
  node.required = true;
  node.min = String(field.min);
  node.max = String(field.max);
  // A disabled field skips validation, so an emptied one must not turn into NaN.
  return {
    node,
    read: () => (node.validity.valid && node.value ? node.valueAsNumber : field.default),
    write: (value) => (node.value = String(value)),
  };
}
