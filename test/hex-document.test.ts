import { expect, it } from 'vitest';
import { HexDocument, hexDump, inspect, parseHex, parseOffset, toHex } from '../src/hex/hex-document';

const b = (...values: number[]) => Uint8Array.from(values);

it('replaces, inserts, deletes and undoes back to the saved revision', () => {
  const doc = new HexDocument(b(1, 2, 3, 4));
  doc.replace(1, 1, b(9));
  expect(doc.bytes).toEqual(b(1, 9, 3, 4));
  const saved = doc.revision;
  doc.replace(4, 0, b(5, 6));
  doc.replace(0, 2, b());
  expect(doc.bytes).toEqual(b(3, 4, 5, 6));
  doc.undo();
  doc.undo();
  expect([doc.revision, ...doc.bytes]).toEqual([saved, 1, 9, 3, 4]);
  doc.undo();
  expect(doc.revision).toBe(0);
  expect(doc.undo()).toBeUndefined();
  doc.redo();
  expect([doc.revision, ...doc.bytes]).toEqual([saved, 1, 9, 3, 4]);
  doc.undo();
  doc.replace(0, 1, b(7));
  expect(doc.revision).not.toBe(saved);
  expect(doc.redo()).toBeUndefined();
});

it('finds bytes and wraps around', () => {
  const doc = new HexDocument(b(1, 1, 2, 0, 1, 2));
  expect(doc.find(b(1, 2), 0)).toBe(1);
  expect(doc.find(b(1, 2), 2)).toBe(4);
  expect(doc.find(b(1, 2), 5)).toBe(1);
  expect(doc.find(b(2, 2), 0)).toBe(-1);
});

it('parses hex and offsets', () => {
  expect(parseHex('0x48, 0x65 6c-6C')).toEqual(b(0x48, 0x65, 0x6c, 0x6c));
  expect(parseHex('486')).toBeUndefined();
  expect(parseHex('Hello!')).toBeUndefined();
  expect(toHex(b(0, 255))).toBe('00 FF');
  expect([parseOffset('0x10'), parseOffset('10h'), parseOffset('10'), parseOffset('zz')]).toEqual([16, 16, 10, undefined]);
});

it('dumps rows', () => {
  const lines = hexDump(Uint8Array.from({ length: 17 }, (_, i) => 0x41 + i)).split('\n');
  expect(lines).toEqual([
    '00000000  41 42 43 44 45 46 47 48 49 4A 4B 4C 4D 4E 4F 50  ABCDEFGHIJKLMNOP',
    `00000010  51${' '.repeat(45)}  Q`,
  ]);
});

it('inspects numbers in both byte orders', () => {
  const values = (little: boolean) => Object.fromEntries(inspect(b(0xff, 0x01, 0, 0), 0, little));
  expect(values(true)).toMatchObject({ Int8: '-1', UInt16: '511', Int32: '511' });
  expect(values(false)).toMatchObject({ UInt16: '65281', Int16: '-255' });
  expect(values(true)).not.toHaveProperty('Int64');
});
