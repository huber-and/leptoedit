// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest';
import { editor, message, mock, open, read, reset, run, select, settle, shown, tab, titles, write } from './start';

const picker = () => document.querySelector<HTMLDialogElement>('.kube-picker')!;
const SHOP = 'app · shop-7d9f-x2k4 (test / default)';
const live = (title = SHOP) => tab(title).classList.contains('live');
const follow = () => [...mock.follows.values()].at(-1)!;
const START = '2026-12-16 10:00:00.100 INFO [main] shop.App started\n';

/** Opens the branches down to the last label and ticks that one. */
async function openLog(...path: string[]): Promise<void> {
  await openBranch('Pods', ...path);
}
async function openBranch(...path: string[]): Promise<void> {
  await run('openKube');
  await settle();
  let list: Element = picker().querySelector('.tree')!;
  for (const [index, label] of ['test', 'default', ...path].entries()) {
    const item = [...list.children].find((child) => child.getAttribute('aria-label') === label)!;
    expect(item, label).toBeDefined();
    if (index === path.length + 1) item.querySelector<HTMLElement>('.tree-row')!.click();
    else if (item.getAttribute('aria-expanded') !== 'true') item.querySelector<HTMLElement>('.tree-chevron')!.click();
    await settle();
    list = item.querySelector(':scope > ul')!;
  }
  picker().querySelector<HTMLButtonElement>('button.primary')!.click();
  await settle(100);
}

beforeEach(async () => {
  picker()?.close();
  vi.useRealTimers();
  await reset();
  write('/d/reset.log', 'x\n');
  await open('/d/reset.log');
  if (live('reset.log')) await run('follow');
  await reset();
  mock.follows.clear();
});

test('shows the log of a pod, its state and the run before the restart', async () => {
  await openLog('shop-7d9f-x2k4');
  expect(titles()).toEqual([`*${SHOP}`]);
  expect(shown()).toMatch(/^2026-12-16 10:00:00\.100 INFO[^]*\n\tat shop\.Order\.place\(Order\.java:42\)\n$/);
  expect(editor.getModel()!.getLanguageId()).toBe('log');
  expect(editor.getRawOptions().readOnly).toBe(true);
  await openLog('shop-7d9f-x2k4', 'app, previous run');
  expect(shown()).toContain('out of memory');
  await run('follow');
  expect(mock.follows.size).toBe(0);
  expect(message()).toContain('previous run has ended');
  await run('openKube');
  await settle(100);
  expect(picker().textContent).toContain('CrashLoopBackOff');
  expect(picker().textContent).toContain('3 restarts');
});

test('follows in the active tab only and goes on where it was', async () => {
  await openLog('shop-7d9f-x2k4');
  await run('follow');
  expect(live()).toBe(true);
  expect(follow().request).toMatchObject({ target: { pod: { name: 'shop-7d9f-x2k4', container: 'app', previous: false } }, since: '2026-12-16T10:00:01.5Z' });
  // The server repeats the second that was read last.
  const before = shown();
  follow().send({ text: '2026-12-16T10:00:01.5Z repeated 1\n2026-12-16T10:00:01.5Z repeated 2\n2026-12-16T10:00:01.5Z repeated 3\n2026-12-16T10:00:02Z new\n' });
  await settle(250);
  expect(shown()).toBe(`${before}new\n`);
  expect(tab(SHOP).classList.contains('dirty')).toBe(false);

  await run('new');
  expect(mock.follows.size).toBe(0);
  await select(SHOP);
  expect(mock.follows.size).toBe(1);
  expect(follow().request.since).toBe('2026-12-16T10:00:02Z');
  await run('follow');
  expect(mock.follows.size).toBe(0);
  expect(live()).toBe(false);
});

test('connects again after an interruption and stops when the pod is gone', async () => {
  await openLog('shop-7d9f-x2k4');
  await run('follow');
  const first = follow();
  first.send({ end: 'connection lost' });
  await settle();
  expect(message()).toContain('connection lost');
  expect(live()).toBe(true);
  await vi.waitFor(() => expect(mock.follows.size === 1 && follow() !== first).toBe(true), 3000);
  // A note of the cluster comes with every attempt, but is shown once.
  for (let attempt = 0; attempt < 2; attempt++) {
    follow().send({ text: 'unable to retrieve container logs\n' });
    await settle(250);
  }
  expect(shown().split('unable to retrieve')).toHaveLength(2);
  follow().send({ end: 'Error from server (NotFound): pods "shop" not found' });
  await settle();
  expect(live()).toBe(false);
  expect(message()).toContain('NotFound');
  expect(mock.follows.size).toBe(0);
});

test('becomes a file with Save As, also while it is followed', async () => {
  await openLog('shop-7d9f-x2k4');
  await run('follow');
  await run('save');
  expect(message()).toContain('Save As');
  const text = shown();
  mock.answers.push('/d/shop.log');
  await run('saveAs');
  expect(mock.log.some((entry) => entry.includes('"defaultPath":"shop-7d9f-x2k4.log"'))).toBe(true);
  expect(read('/d/shop.log')).toBe(text);
  expect(titles()).toEqual(['*shop.log']);
  expect(mock.follows.size).toBe(0);
});

test('drops the oldest lines of a long log', async () => {
  await openLog('shop-7d9f-x2k4');
  await run('follow');
  follow().send({ text: Array.from({ length: 225_000 }, (_, index) => `2026-12-16T10:00:03Z line ${index}\n`).join('') });
  await settle(1500);
  expect(editor.getModel()!.getLineCount()).toBe(200_000);
  expect(shown().startsWith(START)).toBe(false);
  expect(shown().endsWith('line 224999\n')).toBe(true);
  expect(message()).toContain('200,000');
});

test('merges the pods of a deployment by time and filters by pod', async () => {
  await openBranch('Deployments', 'shop');
  const title = 'shop (test / default)';
  expect(titles()).toEqual([`*${title}`]);
  expect(shown()).toBe([
    '7d9f-x2k4 │ 2026-12-16 10:00:00.100 INFO [main] shop.App started',
    '7d9f-p7m2 │ 2026-12-16 10:00:00.300 INFO [main] shop.App started',
    '7d9f-x2k4 │ 2026-12-16 10:00:01.500 ERROR [http-1] shop.Order failed',
    'java.lang.IllegalStateException: no stock',
    '\tat shop.Order.place(Order.java:42)',
    '7d9f-p7m2 │ 2026-12-16 10:00:01.600 WARN [http-4] shop.Order slow',
    '',
  ].join('\n'));
  await run('filter');
  const input = document.querySelector<HTMLInputElement>('#filterbar input')!;
  input.value = 'x2k4';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await settle();
  expect(shown().split('\n')).toHaveLength(4);
  expect(shown()).toContain('Order.java:42');
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

  await run('follow');
  await settle();
  expect(live(title)).toBe(true);
  expect(follow().request).toMatchObject({ target: { selector: 'app=shop' }, since: '2026-12-16T09:59:01.000Z' });
  follow().send({ text: '[pod/shop-7d9f-p7m2/app] 2026-12-16T10:00:01.6Z old\n[pod/shop-7d9f-new/app] 2026-12-16T10:00:05Z 2026-12-16 10:00:05 INFO b\n[pod/shop-7d9f-x2k4/app] 2026-12-16T10:00:04Z 2026-12-16 10:00:04 INFO a\n' });
  await settle(700);
  expect(shown()).not.toContain('old');
  expect(shown()).toMatch(/slow\n7d9f-x2k4 │ 2026-12-16 10:00:04 INFO a\n7d9f-new │ 2026-12-16 10:00:05 INFO b\n$/);
});

test('shows the pods below their deployment', async () => {
  await openBranch('Deployments', 'shop', 'shop-7d9f-p7m2');
  expect(titles()).toEqual(['*app · shop-7d9f-p7m2 (test / default)']);
});
