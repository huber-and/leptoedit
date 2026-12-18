// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { editor, message, open, read, reset, run, select, settings, settle, shown, tab, type, write } from './start';

const ERROR = '2026-12-16 10:00:00.000 ERROR [main] a.B failed\njava.lang.RuntimeException: x\n\tat a.B.c(B.java:1)\n';
const INFO = '2026-12-16 10:00:01.000 INFO [main] a.B ok\n';
const pressed = (command: string) => document.querySelector(`#toolbar [data-command="${command}"]`)!.getAttribute('aria-pressed') === 'true';
const live = (title: string) => tab(title).classList.contains('live');

beforeEach(async () => {
  await reset();
  // The switches are settings and outlive a test.
  write('/d/reset.log', INFO);
  await open('/d/reset.log');
  if (pressed('follow')) await run('follow');
  if (pressed('foldTraces')) await run('foldTraces');
  if (pressed('readableLog')) await run('readableLog');
  await reset();
});

describe('following', () => {
  test('is a setting for all logs but runs in the active tab only', async () => {
    write('/d/a.log', INFO);
    write('/d/b.log', INFO);
    await open('/d/a.log', '/d/b.log');
    await run('follow');
    expect(settings().followLogs).toBe(true);
    expect([live('a.log'), live('b.log')]).toEqual([false, true]);
    await select('a.log');
    expect([live('a.log'), live('b.log')]).toEqual([true, false]);
    await run('follow');
    expect(settings().followLogs).toBe(false);
    await select('b.log');
    expect(live('b.log')).toBe(false);
  });

  test('appends new lines and catches up in a tab that was hidden', async () => {
    write('/d/a.log', INFO);
    write('/d/b.log', INFO);
    await open('/d/a.log', '/d/b.log');
    await run('follow');
    write('/d/a.log', `${INFO}A2\n`);
    write('/d/b.log', `${INFO}B2\n`);
    await vi.waitFor(() => expect(shown()).toBe(`${INFO}B2\n`), 3000);
    expect(tab('b.log').classList.contains('dirty')).toBe(false);
    await select('a.log');
    await vi.waitFor(() => expect(shown()).toBe(`${INFO}A2\n`), 1000);
  });

  test('reads a log again that was started afresh, even if it is longer', async () => {
    write('/d/a.log', INFO);
    write('/d/b.log', INFO);
    await open('/d/a.log', '/d/b.log');
    await run('follow');
    write('/d/a.log', ERROR + ERROR);
    await select('a.log');
    await vi.waitFor(() => expect(shown()).toBe(ERROR + ERROR), 3000);
  });

  test('leaves unsaved text alone', async () => {
    write('/d/a.log', INFO);
    await open('/d/a.log');
    type('mine');
    await run('follow');
    expect(live('a.log')).toBe(false);
    expect(message()).not.toBe('');
  });
});

test('folding is a setting for all logs', async () => {
  write('/d/a.log', ERROR);
  await open('/d/a.log');
  await run('foldTraces');
  expect(settings().foldTraces).toBe(true);
  expect(pressed('foldTraces')).toBe(true);
  write('/d/b.log', ERROR);
  await open('/d/b.log');
  expect(pressed('foldTraces')).toBe(true);
  await run('foldTraces');
  expect(settings().foldTraces).toBe(false);
});

describe('filter', () => {
  const filter = async (text: string) => {
    const input = document.querySelector<HTMLInputElement>('#filterbar input')!;
    input.value = text;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
  };

  test('shows whole entries and leaves the text complete', async () => {
    write('/d/a.log', INFO + ERROR + INFO);
    await open('/d/a.log');
    await run('filter');
    await filter('failed');
    expect(shown()).toBe(ERROR.trimEnd());
    expect(editor.getRawOptions().readOnly).toBe(true);
    await run('save');
    expect(read('/d/a.log')).toBe(INFO + ERROR + INFO);
    await run('filter');
    document.querySelector('#filterbar input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(shown()).toBe(INFO + ERROR + INFO);
    expect(editor.getRawOptions().readOnly).toBe(false);
  });

  test('takes in lines that arrive while following', async () => {
    write('/d/a.log', INFO);
    await open('/d/a.log');
    await run('follow');
    await run('filter');
    await filter('failed');
    expect(shown()).toBe('');
    write('/d/a.log', INFO + ERROR + INFO);
    await vi.waitFor(() => expect(shown()).toContain('RuntimeException'), 3000);
    expect(shown()).not.toContain('ok');
  });

  test('holds back a last line that is still being written', async () => {
    write('/d/a.log', `${INFO}2026-12-16 10:00:02.000 ERROR half`);
    await open('/d/a.log');
    await run('filter');
    await filter('half');
    expect(shown()).toContain('half');
    await run('follow');
    expect(shown()).toBe('');
    await run('follow');
    expect(shown()).toContain('half');
  });

  test('filters by time, also from the entry at the cursor', async () => {
    write('/d/a.log', ERROR + INFO);
    await open('/d/a.log');
    await run('filter');
    const [from, to] = [...document.querySelectorAll<HTMLInputElement>('#filterbar .filter-time')];
    from!.value = '10:00:01';
    from!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(shown()).toBe(INFO.trimEnd());
    from!.value = '';
    to!.value = '10:00:00';
    to!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(shown()).toBe(ERROR.trimEnd());
    await run('filter');
    document.querySelector('#filterbar input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    editor.setPosition({ lineNumber: 3, column: 1 });
    await run('filterTo');
    expect(to!.value).toBe('2026-12-16 10:00:00.000');
    expect(shown()).toBe(ERROR.trimEnd());
  });

  test('reports a wrong time', async () => {
    write('/d/a.log', INFO);
    await open('/d/a.log');
    await run('filter');
    const from = document.querySelector<HTMLInputElement>('#filterbar .filter-time')!;
    from.value = 'gestern';
    from.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(message()).toMatch(/keine Zeit|not a time/);
    expect(shown()).toBe(INFO);
  });

  test('reports a broken expression', async () => {
    write('/d/a.log', INFO);
    await open('/d/a.log');
    await run('filter');
    await filter('/(/');
    expect(document.querySelector('.status-message')!.classList.contains('error')).toBe(true);
    expect(shown()).toBe(INFO);
  });
});

describe('the readable view', () => {
  const RAW = 'time=2026-12-17T10:00:00Z level=info msg=start\n{"level":"error","msg":"bad","stack":"E: x\\n\\tat a.b"}\n';
  const READABLE = '2026-12-17 10:00:00.000 INFO   start\nERROR  bad\nE: x\n\tat a.b';

  test('is a setting, shows the lines in another form and leaves the text alone', async () => {
    write('/d/a.log', RAW);
    await open('/d/a.log');
    expect(shown()).toBe(RAW);
    await run('readableLog');
    expect(settings().readableLogs).toBe(true);
    expect(shown()).toBe(READABLE);
    expect(tab('a.log').classList.contains('dirty')).toBe(false);
    await type('x');
    expect(shown()).toBe(READABLE);
    write('/d/b.log', RAW);
    await open('/d/b.log');
    expect(shown()).toBe(READABLE);
    await run('readableLog');
    expect(shown()).toBe(RAW);
    await select('a.log');
    expect(shown()).toBe(RAW);
    expect(read('/d/a.log')).toBe(RAW);
  });

  test('keeps the cursor on its entry', async () => {
    write('/d/a.log', `${RAW}level=info msg=end\n`);
    await open('/d/a.log');
    editor.setPosition({ lineNumber: 3, column: 1 });
    await run('readableLog');
    expect(editor.getPosition()!.lineNumber).toBe(5);
    await run('readableLog');
    expect(editor.getPosition()!.lineNumber).toBe(3);
  });

  test('works with the filter and with following', async () => {
    write('/d/a.log', RAW);
    await open('/d/a.log');
    await run('readableLog');
    await run('follow');
    write('/d/a.log', `${RAW}level=warn msg=slow\n`);
    await vi.waitFor(() => expect(shown()).toBe(`${READABLE}\nWARN   slow`), 3000);
    await run('filter');
    const input = document.querySelector<HTMLInputElement>('#filterbar input')!;
    input.value = 'slow';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(shown()).toBe('WARN   slow');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(shown()).toBe(`${READABLE}\nWARN   slow`);
  });

  test('leaves an ordinary log editable', async () => {
    write('/d/a.log', INFO);
    await open('/d/a.log');
    await run('readableLog');
    expect(shown()).toBe(INFO);
    expect(message()).toMatch(/logfmt/);
    await type('x');
    expect(shown()).not.toBe(INFO);
  });
});
