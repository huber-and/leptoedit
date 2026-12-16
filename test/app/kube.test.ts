// @vitest-environment jsdom
import { beforeEach, expect, test } from 'vitest';
import { editor, message, mock, open, read, reset, run, settle, shown, tab, titles, type, write } from './start';
import { monaco } from '../../src/monaco-setup';

const picker = () => document.querySelector<HTMLDialogElement>('.kube-picker')!;
/** The node at the end of the labels, or undefined. */
function node(...path: string[]): HTMLElement | undefined {
  let list: Element | null = picker().querySelector('.tree');
  let found: HTMLElement | undefined;
  for (const label of path) {
    found = [...(list?.children ?? [])].find((item) => item.getAttribute('aria-label') === label) as HTMLElement | undefined;
    list = found?.querySelector(':scope > ul') ?? null;
  }
  return found;
}
/** Opens what is still closed on the way and clicks the last node. */
async function click(...path: string[]): Promise<void> {
  for (let length = 1; length <= path.length; length++) {
    const item = node(...path.slice(0, length))!;
    expect(item, path.slice(0, length).join('/')).toBeDefined();
    if (length < path.length && item.getAttribute('aria-expanded') === 'true') continue;
    item.querySelector<HTMLElement>('.tree-row')!.click();
    await settle();
  }
}
const submit = () => picker().querySelector<HTMLButtonElement>('button.primary')!;
async function openObjects(...paths: string[][]): Promise<void> {
  await run('openKube');
  await settle();
  for (const path of paths) await click(...path);
  submit().click();
  await settle(100);
}
async function compareSuggested(): Promise<void> {
  const opened = run('compareTabs');
  await settle();
  document.querySelector<HTMLButtonElement>('.compare-picker button.primary')!.click();
  await opened;
  await settle(50);
}
const compared = () => monaco.editor.getDiffEditors()[0]!.getModel()!;
const saveButton = () => [...document.querySelectorAll<HTMLButtonElement>('#comparebar button')].find((item) => item.textContent === 'Save')!;
const key = (name: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
const TEST_DB = ['test', 'default', 'Secrets', 'db'];
const PROD_DB = ['prod', 'default', 'Secrets', 'db'];
const PROD_APP = ['prod', 'default', 'ConfigMaps', 'app'];

beforeEach(async () => {
  picker()?.close();
  await reset();
});

test('opens two secrets as tabs and compares them', async () => {
  await openObjects(TEST_DB, PROD_DB);
  expect(titles()).toEqual(['*db (test / default)', 'db (prod / default)']);
  expect(shown()).toContain('password: test-only');
  expect(editor.getRawOptions().readOnly).toBe(true);
  expect(tab('db (test / default)').classList.contains('dirty')).toBe(false);
  await compareSuggested();
  expect(compared().original.getValue()).toContain('password: test-only');
  expect(compared().modified.getValue()).toContain('password: other');
  expect(saveButton().disabled).toBe(true);
  await run('close');
  expect([...mock.files.keys()]).toEqual([]);
});

test('reloads an object, and does so too when it is opened again', async () => {
  const [secret] = mock.kube.prod!.default!.filter(({ kind }) => kind === 'Secret');
  await openObjects(PROD_DB);
  secret!.data!.user = btoa('first');
  await run('reload');
  expect(shown()).toContain('user: first');
  secret!.data!.user = btoa('shop');
  await run('new');
  await openObjects(PROD_DB);
  expect(titles()).toEqual(['*db (prod / default)']);
  expect(shown()).toContain('user: shop');
  expect(tab('db (prod / default)').classList.contains('dirty')).toBe(false);
});

test('can neither be changed nor simply saved', async () => {
  await openObjects(PROD_APP);
  const before = shown();
  const eol = editor.getModel()!.getEOL();
  for (const command of ['sortKeys', 'sortKeysBy', 'sortLevel', 'minify', 'base64Encode', 'urlEncode', 'hex']) await run(command);
  editor.focus();
  editor.trigger('keyboard', 'type', { text: 'x' });
  editor.trigger('keyboard', 'paste', { text: 'x' });
  editor.trigger('keyboard', 'deleteLeft', null);
  [...document.querySelectorAll<HTMLButtonElement>('#statusbar button')].find((item) => item.textContent === 'LF')!.click();
  const encoding = [...document.querySelectorAll<HTMLSelectElement>('#statusbar select')].find((item) => [...item.options].some((option) => option.value === 'utf-16le'))!;
  encoding.value = 'utf-16le';
  encoding.dispatchEvent(new Event('change'));
  await settle();
  expect([shown(), editor.getModel()!.getEOL(), encoding.value]).toEqual([before, eol, 'utf-8']);
  expect(tab('app (prod / default)').classList.contains('dirty')).toBe(false);

  expect(document.querySelector<HTMLButtonElement>('#toolbar [data-command=save]')!.disabled).toBe(true);
  mock.answers.push('/d/app.yaml');
  await run('save');
  expect(message()).toContain('Save As');
  expect([...mock.files.keys()]).toEqual([]);
  mock.answers.length = 0;
  // Nothing was changed, so nothing is asked.
  await run('close');
  expect(titles()).toEqual(['*Untitled 1']);
  expect(document.querySelector<HTMLButtonElement>('#toolbar [data-command=save]')!.disabled).toBe(false);
});

test('becomes an ordinary file with Save As', async () => {
  await openObjects(PROD_APP);
  const before = shown();
  mock.answers.push(null);
  await run('saveAs');
  expect(titles()).toEqual(['*app (prod / default)']);
  expect(editor.getRawOptions().readOnly).toBe(true);
  mock.answers.push('/d/app.yaml');
  await run('saveAs');
  expect(read('/d/app.yaml')).toBe(before);
  expect(titles()).toEqual(['*app.yaml']);
  expect(editor.getRawOptions().readOnly).toBe(false);
  expect(document.querySelector<HTMLButtonElement>('#toolbar [data-command=save]')!.disabled).toBe(false);
  type('# mine\n');
  await run('save');
  expect(read('/d/app.yaml')).toBe(`${before}# mine\n`);
});

test.each([
  ['a manifest by its content', 'kind: ConfigMap\nmetadata: {name: x}\ndata:\n  level: INFO\n', 'kind: ConfigMap\ndata:\n  level: INFO\n', true],
  ['another text as it is', 'level: INFO\n', 'level: INFO\n', false],
])('is compared with %s', async (_name, text, expected, locked) => {
  write('/d/a.yaml', text);
  await openObjects(PROD_APP);
  await open('/d/a.yaml');
  await compareSuggested();
  expect(compared().original.getValue()).toBe(expected);
  expect(compared().modified.getValue()).toContain('url=http://prod');
  expect(saveButton().disabled).toBe(locked);
  await run('close');
});

test('lets the user name a namespace that cannot be listed', async () => {
  await run('openKube');
  await click('restricted');
  expect(node('restricted', 'default')).toBeDefined();
  const input = node('restricted')!.querySelector('input')!;
  input.value = 'shop';
  input.focus();
  key('Enter');
  await settle();
  await click('restricted', 'shop', 'Secrets');
  expect(node('restricted', 'shop', 'Secrets')!.textContent).toContain('There are none here.');
  expect(submit().disabled).toBe(true);
});

test('stays open when an object cannot be read', async () => {
  await openObjects(['test', 'default', 'ConfigMaps', 'gone']);
  expect(picker().querySelector('.kube-status.error')!.textContent).toContain('not found');
  expect(submit().disabled).toBe(false);
  expect(titles()).toHaveLength(1);
});

test('shows a failure in its branch and tries again when that is opened again', async () => {
  const objects = mock.kube.restricted!;
  Object.defineProperty(mock.kube, 'restricted', { configurable: true, enumerable: true, get: () => { throw new Error('offline'); } });
  await run('openKube');
  await click('restricted', 'default', 'Secrets');
  expect(node('restricted', 'default', 'Secrets')!.querySelector('.error')!.textContent).toBe('offline');
  Object.defineProperty(mock.kube, 'restricted', { configurable: true, enumerable: true, writable: true, value: objects });
  await click('restricted', 'default', 'Secrets');
  await click('restricted', 'default', 'Secrets');
  expect(node('restricted', 'default', 'Secrets')!.querySelector('.error')).toBeNull();
});

test('works with the keyboard', async () => {
  await run('openKube');
  await settle();
  node('restricted')!.focus();
  key('ArrowRight');
  await settle();
  for (const name of ['ArrowDown', 'ArrowRight']) key(name);
  await settle();
  for (const name of ['c', 'ArrowRight']) key(name);
  await settle();
  for (const name of ['a', ' ']) key(name);
  expect(document.activeElement).toBe(node('restricted', 'default', 'ConfigMaps', 'app'));
  expect(node('restricted', 'default', 'ConfigMaps', 'app')!.getAttribute('aria-selected')).toBe('true');
  key('Enter');
  await settle(50);
  expect(titles()).toEqual(['*app (restricted / default)']);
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
  await run('openKube');
  expect(picker()).toBeNull();
  expect(message()).toBe('kubectl not found: /missing');
});
