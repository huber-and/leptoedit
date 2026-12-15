import { element } from './statusbar';
import type { DocumentTab } from './tabs';

/** Asks for the two tabs to compare. Resolves to undefined when cancelled. */
export function pickTabs(
  documents: DocumentTab[],
  preferred: DocumentTab | undefined,
): Promise<[DocumentTab, DocumentTab] | undefined> {
  const dialog = element('dialog', 'compare-picker');
  const form = element('form');
  form.method = 'dialog';

  const left = select(documents);
  const right = select(documents);
  const start = preferred ? documents.indexOf(preferred) : 0;
  left.selectedIndex = start;
  right.selectedIndex = (start + 1) % documents.length;

  const submit = element('button', 'primary', 'Vergleichen');
  submit.value = 'ok';
  const cancel = element('button', '', 'Abbrechen');
  cancel.type = 'button';
  cancel.addEventListener('click', () => dialog.close());
  const validate = () => (submit.disabled = left.value === right.value);
  left.addEventListener('change', validate);
  right.addEventListener('change', validate);

  const actions = element('div', 'actions');
  actions.append(cancel, submit);
  form.append(element('h2', '', 'Tabs vergleichen'), labelled('Links', left), labelled('Rechts', right), actions);
  dialog.append(form);
  document.body.append(dialog);

  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(
        dialog.returnValue === 'ok'
          ? [documents[left.selectedIndex]!, documents[right.selectedIndex]!]
          : undefined,
      );
    });
    dialog.showModal();
    left.focus();
  });
}

function select(documents: DocumentTab[]): HTMLSelectElement {
  const node = element('select');
  documents.forEach((tab, index) => node.add(new Option(tab.title, String(index))));
  return node;
}

function labelled(text: string, control: HTMLElement): HTMLLabelElement {
  const label = element('label', '', text);
  label.append(control);
  return label;
}
