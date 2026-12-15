import { DEFAULT_SETTINGS, SETTING_GROUPS, type Field, type Settings } from './settings';
import { element, labelled } from './statusbar';

interface Control {
  readonly node: HTMLInputElement | HTMLSelectElement;
  read(): unknown;
  write(value: unknown): void;
}

/** Resolves to the new settings, or to undefined when cancelled. */
export function editSettings(current: Settings, fonts: readonly string[]): Promise<Settings | undefined> {
  const dialog = element('dialog', 'settings-dialog');
  const form = element('form');
  form.method = 'dialog';
  const controls = new Map<keyof Settings, Control>();

  const groups = element('div', 'settings-groups');
  for (const [name, fields] of Object.entries(SETTING_GROUPS)) {
    const group = element('fieldset');
    group.append(element('legend', '', name));
    for (const [key, field] of Object.entries(fields) as [keyof Settings, Field][]) {
      const control = createControl(field, fonts);
      control.write(current[key]);
      controls.set(key, control);
      group.append(labelled(field.label, control.node));
    }
    groups.append(group);
  }

  const wrap = controls.get('wordWrap')!;
  const updateWrapColumn = () => {
    const ruler = (controls.get('ruler')!.node as HTMLInputElement).checked;
    controls.get('wrapColumn')!.node.disabled = !ruler && !['column', 'bounded'].includes(String(wrap.read()));
  };
  form.addEventListener('change', updateWrapColumn);
  updateWrapColumn();

  const reset = element('button', '', 'Standard');
  reset.type = 'button';
  reset.title = 'Alle Einstellungen auf den Standard setzen';
  reset.addEventListener('click', () => {
    for (const [key, control] of controls) control.write(DEFAULT_SETTINGS[key]);
    updateWrapColumn();
  });
  const cancel = element('button', '', 'Abbrechen');
  cancel.type = 'button';
  cancel.addEventListener('click', () => dialog.close());
  const submit = element('button', 'primary', 'Sichern');
  submit.value = 'ok';
  const actions = element('div', 'actions');
  actions.append(reset, element('span', 'toolbar-space'), cancel, submit);

  form.append(element('h2', '', 'Einstellungen'), groups, actions);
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
  });
}

function createControl(field: Field, fonts: readonly string[]): Control {
  if (field.type === 'choice') {
    const node = element('select');
    for (const [value, label] of Object.entries(field.choices)) node.add(new Option(label, value));
    return { node, read: () => node.value, write: (value) => (node.value = String(value)) };
  }
  if (field.type === 'font') {
    const node = element('select');
    node.add(new Option('Standard', ''));
    for (const name of fonts) node.add(new Option(name));
    const write = (value: unknown) => {
      const name = String(value);
      // Keeps a font that was set in the file or has been uninstalled since.
      if (![...node.options].some((option) => option.value === name)) node.add(new Option(name));
      node.value = name;
    };
    return { node, read: () => node.value, write };
  }
  const node = element('input');
  if (field.type === 'boolean') {
    node.type = 'checkbox';
    return { node, read: () => node.checked, write: (value) => (node.checked = Boolean(value)) };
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
