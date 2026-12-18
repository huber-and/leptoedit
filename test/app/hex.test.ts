// @vitest-environment jsdom
import { beforeEach, expect, test } from 'vitest';
import { editor, message, mock, open, read, reset, run, settle, shown, write } from './start';

beforeEach(reset);

const input = () => document.querySelector<HTMLTextAreaElement>('#hex .hex-input')!;
const status = () => document.querySelector('#statusbar')!.textContent!;
const bytes = (path: string) => [...mock.files.get(path)!];

function typeHex(text: string): void {
  input().value = text;
  input().dispatchEvent(new InputEvent('input', { bubbles: true }));
}
function press(key: string, init: KeyboardEventInit = {}): void {
  input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
}

test('overwrites bytes typed as hex digits, can undo them and saves the bytes', async () => {
  write('/d/x.bin', new Uint8Array([0, 1, 2, 255]));
  await open('/d/x.bin');
  typeHex('ab');
  expect(status()).toContain('Offset 1 (0x1) of 4');
  press('ArrowRight');
  typeHex('C');
  await run('save');
  await settle();
  expect(bytes('/d/x.bin')).toEqual([0xab, 1, 0xc2, 255]);
  // Each digit is a step of its own.
  await run('undo');
  await run('save');
  await settle();
  expect(bytes('/d/x.bin')).toEqual([0xab, 1, 2, 255]);
});

test('selects with the shift key and deletes the selection', async () => {
  write('/d/x.bin', new Uint8Array([0, 1, 2, 255]));
  await open('/d/x.bin');
  press('ArrowRight', { shiftKey: true });
  expect(status()).toContain('2 bytes selected');
  press('Delete');
  await run('save');
  await settle();
  expect(bytes('/d/x.bin')).toEqual([2, 255]);
});

test('switches a text to bytes and back, keeping a change made in between', async () => {
  write('/d/a.txt', 'AB');
  await open('/d/a.txt');
  await run('hex');
  expect(document.getElementById('hex')!.hidden).toBe(false);
  typeHex('43');
  await run('hex');
  expect(shown()).toBe('CB');
  expect(editor.getModel()!.getLanguageId()).toBe('plaintext');
  await run('save');
  await settle();
  expect(read('/d/a.txt')).toBe('CB');
});

test('jumps to an offset and finds bytes', async () => {
  write('/d/x.bin', new Uint8Array([...Array(40).keys()]));
  await open('/d/x.bin');
  const [search, goto] = [...document.querySelectorAll<HTMLInputElement>('#hexbar input')];
  goto!.value = '0x20';
  goto!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  expect(status()).toContain('Offset 32 (0x20)');
  goto!.value = 'x';
  goto!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  expect(message()).toBe('Enter the offset as a decimal number or as 0x…');
  search!.value = '0A 0B';
  search!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  expect(status()).toContain('Offset 10 (0xA)');
});
