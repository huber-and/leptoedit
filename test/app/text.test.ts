// @vitest-environment jsdom
import { beforeEach, describe, expect, test } from 'vitest';
import { editor, message, mock, open, read, reset, run, select, settle, shown, tab, titles, type, write } from './start';

beforeEach(reset);
const isError = () => document.querySelector('.status-message')!.classList.contains('error');

describe('changing text', () => {
  // Monaco hands formatting to a worker, which does not exist here. See format.test.ts for the result.
  test('minifies, as one step that can be undone', async () => {
    write('/d/a.json', '{ "a": 1.0 }');
    await open('/d/a.json');
    await run('minify');
    expect(shown()).toBe('{"a":1.0}');
    editor.trigger('test', 'undo', null);
    expect(shown()).toBe('{ "a": 1.0 }');
  });

  test('leaves an invalid document alone', async () => {
    write('/d/a.json', '{"a":}');
    await open('/d/a.json');
    await run('minify');
    expect(shown()).toBe('{"a":}');
    expect(isError()).toBe(true);
  });

  test('sorts keys in place and converts into a new tab', async () => {
    write('/d/a.json', '{"b": 2, "a": 1}');
    await open('/d/a.json');
    await run('sortKeys');
    await settle(100);
    expect(shown().indexOf('"a"')).toBeLessThan(shown().indexOf('"b"'));
    await run('convert');
    await settle(300);
    expect(titles()).toHaveLength(2);
    expect(shown()).toBe('a: 1\nb: 2\n');
    expect(editor.getModel()!.getLanguageId()).toBe('yaml');
  });

  test('sorts the level at the cursor, with the order of the settings', async () => {
    const settings = run('settings');
    await settle();
    const order = document.querySelector<HTMLTextAreaElement>('.settings-dialog textarea')!;
    order.value = 'kind\n\n * \n';
    document.querySelector<HTMLButtonElement>('.settings-dialog button.primary')!.click();
    await settings;
    await settle();
    write('/d/a.yaml', 'b:\n  d: 1\n  c: 2\na: 1\nkind: x\n');
    await open('/d/a.yaml');
    editor.setPosition({ lineNumber: 2, column: 3 });
    await run('sortLevel');
    await settle(100);
    expect(shown()).toBe('b:\n  c: 2\n  d: 1\na: 1\nkind: x\n');
    expect(editor.getPosition()).toMatchObject({ lineNumber: 2, column: 3 });
    editor.setPosition({ lineNumber: 1, column: 1 });
    await run('sortLevel');
    await settle(100);
    expect(shown()).toBe('kind: x\na: 1\nb:\n  c: 2\n  d: 1\n');
  });

  test('encodes and decodes the whole text without a selection', async () => {
    type('grüße');
    await run('base64Encode');
    expect(shown()).toBe('Z3LDvMOfZQ==');
    await run('base64Decode');
    expect(shown()).toBe('grüße');
  });
});

describe('comparison', () => {
  const dialog = () => document.querySelector('#compare[open]');
  const openTwo = async () => {
    write('/d/a.txt', 'a\n');
    write('/d/b.txt', 'b\n');
    await open('/d/a.txt', '/d/b.txt');
    const opened = run('compareTabs');
    await settle();
    document.querySelector<HTMLButtonElement>('dialog:not(#compare) button.primary')!.click();
    await opened;
  };

  test('opens above the page and gives it back', async () => {
    await openTwo();
    expect(dialog()).not.toBeNull();
    expect(document.querySelector('#compare #statusbar')).not.toBeNull();
    expect(document.getElementById('tabs')!.inert).toBe(true);
    await run('new');
    expect(titles()).toHaveLength(2);
    await run('close');
    expect(dialog()).toBeNull();
    expect(document.querySelector('#compare #statusbar')).toBeNull();
    expect(document.getElementById('tabs')!.inert).toBe(false);
    expect(titles()).toHaveLength(2);
  });

  test('saves changed files of both sides', async () => {
    await openTwo();
    await run('close');
    await select('a.txt');
    type('more\n');
    await select('b.txt');
    type('too\n');
    const opened = run('compareTabs');
    await settle();
    document.querySelector<HTMLButtonElement>('dialog:not(#compare) button.primary')!.click();
    await opened;
    await run('save');
    expect(read('/d/a.txt')).toBe('a\nmore\n');
    expect(read('/d/b.txt')).toBe('b\ntoo\n');
    expect(tab('a.txt').classList.contains('dirty')).toBe(false);
    await run('close');
  });

  test('compares with the clipboard, or says that it is empty', async () => {
    write('/d/a.txt', 'a\n');
    await open('/d/a.txt');
    mock.clipboard = '';
    await run('compareClipboard');
    expect(dialog()).toBeNull();
    expect(message()).not.toBe('');
    mock.clipboard = 'b\n';
    await run('compareClipboard');
    expect(dialog()).not.toBeNull();
    await run('close');
    expect(dialog()).toBeNull();
  });
});
