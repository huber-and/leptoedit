// @vitest-environment jsdom
import { emit } from '@tauri-apps/api/event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { editor, message, mock, open, read, reset, run, select, settle, shown, tab, titles, type, write } from './start';

beforeEach(reset);
const questions = () => mock.log.filter((entry) => entry.startsWith('{"message"')).length;

describe('opening', () => {
  test('replaces the blank tab and opens a file once', async () => {
    write('/d/a.yaml', 'a: 1\n');
    write('/d/b.json', '{}');
    await open('/d/a.yaml', '/d/b.json');
    await open('/d/a.yaml');
    expect(titles()).toEqual(['*a.yaml', 'b.json']);
    expect(editor.getModel()!.getLanguageId()).toBe('yaml');
  });

  test('shows binary data as hex', async () => {
    write('/d/x.bin', new Uint8Array([0, 1, 2, 255]));
    await open('/d/x.bin');
    expect(document.getElementById('hex')!.hidden).toBe(false);
    expect(document.getElementById('editor')!.hidden).toBe(true);
  });

  test('reports a file that cannot be read and opens the others', async () => {
    write('/d/a.txt', 'a');
    await open('/d/missing.txt', '/d/a.txt');
    expect(titles()).toEqual(['*a.txt']);
    expect(message()).toContain('/d/missing.txt');
  });
});

describe('saving', () => {
  test('writes the text and removes the mark', async () => {
    write('/d/a.txt', 'one\n');
    await open('/d/a.txt');
    type('two\n');
    expect(tab('a.txt').classList.contains('dirty')).toBe(true);
    await run('save');
    expect(read('/d/a.txt')).toBe('one\ntwo\n');
    expect(tab('a.txt').classList.contains('dirty')).toBe(false);
  });

  test('keeps byte order mark and line endings', async () => {
    write('/d/a.txt', '﻿one\r\n');
    await open('/d/a.txt');
    type('two\n');
    await run('save');
    expect(read('/d/a.txt')).toBe('﻿one\r\ntwo\r\n');
  });

  test('asks for a name and does nothing when cancelled', async () => {
    type('new');
    mock.answers.push(null);
    await run('save');
    expect(mock.files.size).toBe(0);
    mock.answers.push('/d/new.txt');
    await run('save');
    expect(read('/d/new.txt')).toBe('new');
    expect(titles()).toEqual(['*new.txt']);
  });

  test('does not lose characters the encoding lacks', async () => {
    write('/d/a.txt', new Uint8Array([0x61, 0xe4]));
    await open('/d/a.txt');
    type('漢');
    await run('save');
    expect([...mock.files.get('/d/a.txt')!]).toEqual([0x61, 0xe4]);
    expect(tab('a.txt').classList.contains('dirty')).toBe(true);
  });

  test.each([
    ['Yes', 'mine'],
    ['Cancel', 'theirs'],
  ])('asks before overwriting a foreign change: %s', async (answer, expected) => {
    write('/d/a.txt', '');
    await open('/d/a.txt');
    type('mine');
    write('/d/a.txt', 'theirs');
    mock.answers.push(answer);
    await run('save');
    expect(read('/d/a.txt')).toBe(expected);
    expect(shown()).toBe('mine');
  });
});

describe('changes by other programs', () => {
  test('marks the tab and reloads on request only', async () => {
    write('/d/a.txt', 'old');
    await open('/d/a.txt');
    write('/d/a.txt', 'new text');
    await vi.waitFor(() => expect(tab('a.txt').classList.contains('outdated')).toBe(true), 4000);
    expect(shown()).toBe('old');
    await run('reload');
    expect(shown()).toBe('new text');
    expect(tab('a.txt').classList.contains('outdated')).toBe(false);
  });

  test('asks before a reload discards text', async () => {
    write('/d/a.txt', 'old');
    await open('/d/a.txt');
    type('!');
    write('/d/a.txt', 'new text');
    mock.answers.push('Cancel');
    await run('reload');
    expect(shown()).toBe('old!');
  });
});

describe('closing', () => {
  test.each([
    ['Cancel', true, 'a'],
    ['No', false, 'a'],
    ['Yes', false, 'ab'],
  ])('asks about unsaved text: %s', async (answer, stays, content) => {
    write('/d/a.txt', 'a');
    await open('/d/a.txt');
    type('b');
    mock.answers.push(answer);
    await run('close');
    expect(titles().includes('*a.txt')).toBe(stays);
    expect(read('/d/a.txt')).toBe(content);
  });

  test('closes unchanged files without asking', async () => {
    for (const name of ['a', 'b', 'c']) write(`/d/${name}.txt`, name);
    await open('/d/a.txt', '/d/b.txt', '/d/c.txt');
    const before = questions();
    await select('b.txt');
    await run('closeOthers');
    expect(titles()).toEqual(['*b.txt']);
    expect(questions()).toBe(before);
  });

  test('stops closing all tabs when one is kept', async () => {
    for (const name of ['a', 'b', 'c']) write(`/d/${name}.txt`, name);
    await open('/d/a.txt', '/d/b.txt', '/d/c.txt');
    await select('b.txt');
    type('!');
    mock.answers.push('Cancel');
    await run('closeAll');
    expect(titles()).toEqual(['*b.txt', 'c.txt']);
  });
});

test('switches between text and bytes without changing the content', async () => {
  write('/d/a.txt', 'ä\r\n');
  await open('/d/a.txt');
  await run('hex');
  expect(document.getElementById('hex')!.hidden).toBe(false);
  await run('hex');
  expect(shown()).toBe('ä\r\n');
  expect(tab('a.txt').classList.contains('dirty')).toBe(false);
});

test.each([
  ['Cancel', false],
  ['Ok', true],
])('asks before quitting with unsaved text: %s', async (answer, quits) => {
  type('draft');
  mock.log.length = 0;
  mock.answers.push(answer);
  await emit('tauri://close-requested');
  await settle();
  expect(mock.log.includes('plugin:window|destroy')).toBe(quits);
});
