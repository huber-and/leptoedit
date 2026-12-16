// @vitest-environment jsdom
import { beforeEach, expect, test } from 'vitest';
import { message, mock, open, reset, run, settle, titles, write } from './start';
import { monaco } from '../../src/monaco-setup';

const picker = () => document.querySelector<HTMLDialogElement>('.kube-picker')!;
const field = (side: 'left' | 'right', label: string) =>
  [...picker().querySelectorAll('fieldset')[side === 'left' ? 0 : 1]!.querySelectorAll('label')].find((item) => item.firstChild!.textContent === label)!;
const list = (side: 'left' | 'right', label: string) => field(side, label).querySelector('select')!;
async function choose(side: 'left' | 'right', label: string, text: string): Promise<void> {
  const select = list(side, label);
  select.selectedIndex = [...select.options].findIndex((option) => option.text === text);
  expect(select.selectedIndex, text).toBeGreaterThanOrEqual(0);
  select.dispatchEvent(new Event('change'));
  await settle();
}
const button = (label: string) => [...picker().querySelectorAll('button')].find((item) => item.textContent === label)!;
const compared = () => monaco.editor.getDiffEditors()[0]!.getModel()!;

beforeEach(async () => {
  if (picker()) button('Cancel').click();
  await reset();
});

test('compares the same secret of two clusters, decoded and read-only', async () => {
  await run('compareKube');
  await settle();
  expect(list('left', 'Source').selectedOptions[0]!.text).toBe('test');
  expect(button('Compare').disabled).toBe(true);
  await choose('left', 'Kind', 'Secret');
  await choose('right', 'Source', 'prod');
  expect([list('right', 'Kind').value, list('right', 'Name').value]).toEqual(['Secret', 'db']);
  button('Compare').click();
  await settle(100);
  expect(compared().original.getValue()).toContain('password: test-only');
  expect(compared().modified.getValue()).toContain('password: other');
  expect(document.querySelector('#compare h2')!.textContent).toBe('Secret db (test / default) ↔ Secret db (prod / default)');
  await run('close');
  expect(document.querySelector('#compare[open]')).toBeNull();
  expect(titles()).toHaveLength(1);
  expect([...mock.files.keys()]).toEqual([]);
});

test('compares a manifest in a tab by its content', async () => {
  write('/d/app.yaml', 'kind: ConfigMap\nmetadata: {name: x}\ndata:\n  level: INFO\n');
  await open('/d/app.yaml');
  await run('compareKube');
  await settle();
  await choose('left', 'Kind', 'ConfigMap');
  await choose('right', 'Source', 'app.yaml');
  button('Compare').click();
  await settle(100);
  expect(compared().modified.getValue()).toBe('kind: ConfigMap\ndata:\n  level: INFO\n');
  await run('close');
});

test('lets the user type a namespace that cannot be listed', async () => {
  await run('compareKube');
  await settle();
  await choose('right', 'Kind', 'ConfigMap');
  await choose('right', 'Source', 'restricted');
  const input = field('right', 'Namespace').querySelector('input')!;
  expect(input.hidden).toBe(false);
  expect(list('right', 'Name').value).toBe('app');
  input.value = 'shop';
  input.dispatchEvent(new Event('change'));
  await settle();
  expect(list('right', 'Name').options).toHaveLength(0);
  expect(button('Compare').disabled).toBe(true);
});

test('stays open when an object cannot be read', async () => {
  await run('compareKube');
  await settle();
  await choose('left', 'Kind', 'ConfigMap');
  await choose('left', 'Name', 'gone');
  await choose('right', 'Source', 'prod');
  await choose('right', 'Kind', 'ConfigMap');
  button('Compare').click();
  await settle(100);
  expect(picker().querySelector('.kube-status.error')!.textContent).toContain('not found');
  expect(button('Compare').disabled).toBe(false);
});

test('uses the configured paths and reports a wrong one', async () => {
  await run('settings');
  const path = [...document.querySelectorAll<HTMLLabelElement>('.settings-dialog label')].find((item) => item.textContent!.startsWith('Path to kubectl'))!;
  mock.answers.push('/missing');
  path.querySelector('button')!.click();
  await settle();
  expect(path.querySelector('input')!.value).toBe('/missing');
  document.querySelector<HTMLButtonElement>('.settings-dialog button.primary')!.click();
  await settle();
  await run('compareKube');
  expect(picker()).toBeNull();
  expect(message()).toBe('kubectl not found: /missing');
});
