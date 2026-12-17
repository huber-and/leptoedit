// @vitest-environment jsdom
import { beforeEach, expect, test } from 'vitest';
import { mock, open, reset, run, settle, write } from './start';

const inMenu = (id: string) => !mock.disabledInMenu.has(id);
const inToolbar = (id: string) => !document.querySelector<HTMLButtonElement>(`#toolbar [data-command=${id}]`)!.disabled;

beforeEach(reset);

async function openConfigMap(): Promise<void> {
  await run('openKube');
  const picker = document.querySelector<HTMLDialogElement>('.kube-picker')!;
  let list: Element = picker.querySelector('.tree')!;
  for (const label of ['test', 'default', 'ConfigMaps', 'app']) {
    await settle();
    const item = [...list.children].find((child) => child.getAttribute('aria-label') === label)!;
    if (label === 'app') item.querySelector<HTMLElement>('.tree-row')!.click();
    else if (item.getAttribute('aria-expanded') !== 'true') item.querySelector<HTMLElement>('.tree-chevron')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    list = item.querySelector(':scope > ul')!;
  }
  picker.querySelector<HTMLButtonElement>('button.primary')!.click();
  await settle(100);
}

/** Every command that is in both places. */
function expectSame(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>('#toolbar [data-command]')) {
    expect(inMenu(button.dataset.command!), button.dataset.command).toBe(!button.disabled);
  }
}

test('the menu offers the same as the toolbar', async () => {
  write('/d/a.json', '{}');
  await open('/d/a.json');
  expectSame();
  expect([inMenu('save'), inMenu('sortKeys'), inMenu('convert'), inMenu('follow'), inMenu('editEntry'), inMenu('nextDiff')]).toEqual([true, true, true, true, false, false]);
  write('/d/a.log', '2026-12-16 10:00:01.000 INFO ok\n');
  await open('/d/a.log');
  expectSame();
  expect([inMenu('foldTraces'), inMenu('sortKeys'), inMenu('closeOthers')]).toEqual([true, false, true]);
  await run('closeOthers');
  await settle();
  expect([inMenu('closeOthers'), inMenu('compareTabs'), inToolbar('compareTabs')]).toEqual([false, false, false]);
  await run('follow');
  expect([inMenu('save'), inToolbar('save'), inMenu('saveAs')]).toEqual([false, false, true]);
  await run('follow');
  expect(inMenu('save')).toBe(true);
});

test('an object of a cluster can only be saved as a file', async () => {
  await openConfigMap();
  expectSame();
  expect([inMenu('save'), inMenu('saveAs'), inMenu('base64Decode'), inMenu('reload')]).toEqual([false, true, false, true]);
});

test('the comparison has its own commands', async () => {
  write('/d/a.txt', 'a\n');
  await open('/d/a.txt');
  mock.clipboard = 'b\n';
  await run('compareClipboard');
  expect([inMenu('save'), inMenu('nextDiff'), inMenu('formatBoth'), inMenu('saveAs'), inMenu('open'), inMenu('quit')]).toEqual([true, true, true, false, false, true]);
  await run('close');
  await settle();
  expect([inMenu('nextDiff'), inMenu('saveAs'), inMenu('open')]).toEqual([false, true, true]);

  await openConfigMap();
  await run('compareClipboard');
  expect([inMenu('save'), inMenu('close')]).toEqual([false, true]);
  await run('close');
});
