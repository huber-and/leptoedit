// @vitest-environment jsdom
import { beforeEach, expect, test } from 'vitest';
import { editor, message, read, reset, run, settle } from './start';

beforeEach(reset);

const dialog = () => document.querySelector<HTMLDialogElement>('dialog.settings-dialog[open]');
const button = (text: string) => [...dialog()!.querySelectorAll('button')].find((item) => item.textContent === text)!;
const tab = (name: string) => [...dialog()!.querySelectorAll<HTMLButtonElement>('.settings-tabs button')].find((item) => item.textContent === name)!;
const field = (label: string) => [...dialog()!.querySelectorAll('label')].find((item) => item.textContent!.startsWith(label))!.querySelector<HTMLInputElement | HTMLSelectElement>('input, select')!;
const settings = () => JSON.parse(read('/config/settings.json')) as Record<string, unknown>;

async function openSettings(): Promise<void> {
  await run('settings');
  await settle();
}

test('shows one section at a time and moves between them with the arrow keys', async () => {
  await openSettings();
  tab('Editing').click();
  const panels = [...dialog()!.querySelectorAll('.settings-groups > div')];
  expect(panels.filter((panel) => !panel.classList.contains('inactive'))).toHaveLength(1);
  expect(tab('Editing').getAttribute('aria-selected')).toBe('true');
  tab('Editing').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  expect(tab('Sorting').getAttribute('aria-selected')).toBe('true');
  button('Cancel').click();
  await settle();
});

test('stores what was changed, and nothing when cancelled', async () => {
  await openSettings();
  tab('Editing').click();
  const size = field('Indentation') as HTMLInputElement;
  size.value = '4';
  button('Cancel').click();
  await settle();
  expect(read('/config/settings.json')).toBe('');

  await openSettings();
  tab('Editing').click();
  (field('Indentation') as HTMLInputElement).value = '4';
  button('Save').click();
  await settle();
  expect(settings().tabSize).toBe(4);
  expect(message()).toBe('Settings saved');
  expect(editor.getModel()!.getOptions().tabSize).toBe(4);

  await openSettings();
  button('Default').click();
  button('Save').click();
  await settle();
  expect(settings().tabSize).toBe(2);
});

test('does not save while a number is missing, and shows its section', async () => {
  await openSettings();
  tab('Editing').click();
  (field('Indentation') as HTMLInputElement).value = '';
  tab('View').click();
  button('Save').click();
  await settle();
  expect(dialog()).not.toBeNull();
  expect(read('/config/settings.json')).toBe('');
  expect(tab('Editing').getAttribute('aria-selected')).toBe('true');
  button('Cancel').click();
  await settle();
});
