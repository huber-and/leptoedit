// @vitest-environment jsdom
import { emit } from '@tauri-apps/api/event';
import { beforeEach, expect, test } from 'vitest';
import { editor, message, mock, reset, run, settle, shown, tab, titles, type } from './start';

const dialog = (name: string) => document.querySelector<HTMLDialogElement>(`.${name}`)!;
const button = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((item) => item.textContent!.startsWith(text))!;
const bar = () => document.getElementById('clusterbar')!;
const object = (context: string, kind: string) => mock.kube[context]!.default!.find((item) => item.kind === kind)!;
const status = () => dialog('kube-write').querySelector('.kube-status')!.textContent;

async function openEntry(context: string, group: string, name: string, key?: string): Promise<void> {
  await run('openKube');
  await settle();
  let list: Element = dialog('kube-picker').querySelector('.tree')!;
  for (const label of [context, 'default', group, name, key]) {
    if (label === undefined) break;
    const item = [...list.children].find((child) => child.getAttribute('aria-label') === label)!;
    const last = label === key || (key === undefined && label === name);
    if (last) item.querySelector<HTMLElement>('.tree-row')!.click();
    else if (item.getAttribute('aria-expanded') !== 'true') item.querySelector<HTMLElement>('.tree-chevron')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    list = item.querySelector(':scope > ul')!;
  }
  dialog('kube-picker').querySelector<HTMLButtonElement>('button.primary')!.click();
  await settle(100);
}
async function edit(text: string): Promise<void> {
  await run('editEntry');
  await settle();
  type(text);
}
async function submit(): Promise<void> {
  dialog('kube-write').querySelector<HTMLButtonElement>('button.primary')!.click();
  await settle(50);
}

const original = structuredClone(mock.kube);
beforeEach(async () => {
  for (const item of document.querySelectorAll<HTMLDialogElement>('.kube-picker, .kube-write, .kube-backups')) item.close();
  await settle();
  await reset();
  Object.assign(mock.kube, structuredClone(original));
});

test('edits an entry, writes it after a question and keeps a backup', async () => {
  await openEntry('prod', 'Secrets', 'db', 'password');
  await openEntry('prod', 'Secrets', 'db');
  tab('password · db (prod / default)').dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
  expect(bar().hidden).toBe(false);
  expect(editor.getRawOptions().readOnly).toBe(true);
  await run('writeEntry');
  expect(dialog('kube-write')).toBeNull();

  await edit('-ä');
  expect(editor.getRawOptions().readOnly).toBe(false);
  expect(tab('password · db (prod / default)').classList.contains('cluster-edit')).toBe(true);
  // The usual ways to save do not reach the cluster.
  await run('save');
  expect(message()).toContain('does not write to the cluster');
  expect(mock.log).not.toContain('kube_write');

  await run('writeEntry');
  expect(dialog('kube-write').querySelector('dl')!.textContent).toBe('ClusterprodNamespacedefaultSecretdbEntrypassword');
  button(dialog('kube-write'), 'Cancel').click();
  await settle();
  expect(mock.log).not.toContain('kube_write');
  await run('writeEntry');
  await submit();
  expect(dialog('kube-write')).toBeNull();
  expect(object('prod', 'Secret').data!.password).toBe('b3RoZXItw6Q=');
  expect(object('prod', 'Secret').data!.user).toBe(btoa('shop'));
  expect(mock.backups).toHaveLength(1);
  expect(tab('password · db (prod / default)').classList.contains('dirty')).toBe(false);

  // The tab with the whole object follows.
  tab('db (prod / default)').dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
  expect(shown()).toContain('password: other-ä');
  expect(bar().hidden).toBe(true);
});

test('writes nothing when the entry was changed meanwhile, and asks again with the new state', async () => {
  await openEntry('prod', 'ConfigMaps', 'app', 'level');
  await edit('X');
  object('prod', 'ConfigMap').data!.level = 'TRACE';
  await run('writeEntry');
  await submit();
  expect(status()).toContain('has been changed');
  expect(object('prod', 'ConfigMap').data!.level).toBe('TRACE');
  expect(mock.backups).toHaveLength(0);
  expect(button(dialog('kube-write'), 'Write to “prod” Anyway')).toBeDefined();
  await submit();
  expect(object('prod', 'ConfigMap').data!.level).toBe('INFOX');
});

test('keeps the dialog and the text when the cluster refuses', async () => {
  await openEntry('restricted', 'ConfigMaps', 'app', 'level');
  await edit('X');
  await run('writeEntry');
  await submit();
  expect(status()).toContain('Forbidden');
  button(dialog('kube-write'), 'Cancel').click();
  await settle();
  expect(shown()).toBe('WARNX');
  expect(tab('level · app (restricted / default)').classList.contains('dirty')).toBe(true);
});

test('starts from the current state and cannot edit what would be damaged', async () => {
  await openEntry('prod', 'ConfigMaps', 'app', 'level');
  object('prod', 'ConfigMap').data!.level = 'NEW';
  await run('editEntry');
  expect(shown()).toBe('NEW');
  await run('editEntry');
  expect(editor.getRawOptions().readOnly).toBe(true);
  object('prod', 'ConfigMap').data!.level = 'a\r\nb\n';
  await run('editEntry');
  expect(message()).toContain('mixed line endings');
  Object.assign(object('prod', 'ConfigMap'), { immutable: true });
  await run('editEntry');
  expect(message()).toContain('immutable');
  expect(editor.getRawOptions().readOnly).toBe(true);
  await openEntry('prod', 'Secrets', 'db', 'keystore');
  await run('editEntry');
  expect(message()).toContain('Binary');
  await openEntry('prod', 'Secrets', 'db');
  await run('editEntry');
  expect(message()).toContain('single entry');
});

test('asks before changes are lost and never saves them in passing', async () => {
  await openEntry('prod', 'ConfigMaps', 'app', 'level');
  await edit('X');
  await run('hex');
  expect(shown()).toBe('INFOX');
  await openEntry('prod', 'ConfigMaps', 'app', 'level');
  expect(shown()).toBe('INFOX');
  mock.answers.push('Cancel');
  await run('close');
  expect(titles()).toHaveLength(1);
  mock.answers.push('Cancel');
  await run('editEntry');
  expect(shown()).toBe('INFOX');
  mock.answers.push('Ok');
  await run('editEntry');
  expect(shown()).toBe('INFO');
  expect(tab('level · app (prod / default)').classList.contains('dirty')).toBe(false);
  expect(object('prod', 'ConfigMap').data!.level).toBe('INFO');
});

test('restores an entry from its backup and deletes the backups only after a question', async () => {
  await run('kubeBackups');
  expect(message()).toContain('no cluster backups');
  await openEntry('prod', 'ConfigMaps', 'app', 'level');
  await edit('X');
  await run('writeEntry');
  await submit();
  object('prod', 'ConfigMap').data!.other = 'stays';
  await run('kubeBackups');
  expect(dialog('kube-backups').querySelector('option')!.textContent).toContain('ConfigMap app › level (prod / default)');
  button(dialog('kube-backups'), 'Restore').click();
  await settle(50);
  await submit();
  expect(object('prod', 'ConfigMap').data).toMatchObject({ level: 'INFO', other: 'stays' });
  expect(shown()).toBe('INFO');
  expect(mock.backups).toHaveLength(2);

  for (const [answer, left] of [['No', 2], ['Yes', 0]] as const) {
    await run('kubeBackups');
    mock.answers.push(answer);
    button(dialog('kube-backups'), 'Delete All').click();
    await settle(50);
    expect(mock.backups).toHaveLength(left);
  }
});

test.each([
  ['Cancel', false, 1],
  ['No', true, 1],
  ['Yes', true, 0],
])('asks about the backups before quitting: %s', async (answer, quits, left) => {
  await openEntry('prod', 'ConfigMaps', 'app', 'level');
  await edit('X');
  mock.log.length = 0;
  await run('writeEntry');
  await submit();
  expect(mock.backups).toHaveLength(1);
  mock.answers.push(answer);
  await emit('tauri://close-requested');
  await settle(50);
  expect(mock.log.includes('plugin:window|destroy')).toBe(quits);
  expect(mock.backups).toHaveLength(left);
});
