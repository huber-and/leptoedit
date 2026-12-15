import { expect, it } from 'vitest';
import { decodeUtf8, encodeUtf8 } from '../src/text-codec';

const bytes = (text: string) => new TextEncoder().encode(text);

it.each(['a\r\nb\r\n', 'a\nb', '\ufeffä\r\n€', ''])('round-trips %j', (text) => {
  const decoded = decodeUtf8(bytes(text));
  expect(decoded.mixedEol).toBe(false);
  expect(encodeUtf8([decoded.text], decoded.bom)).toEqual(bytes(text));
});

it('joins characters split across pieces', () => {
  expect(encodeUtf8(['a\ud83d', '\ude00b', ''], false)).toEqual(bytes('a😀b'));
});

it('flags mixed line endings', () => expect(decodeUtf8(bytes('a\r\nb\nc')).mixedEol).toBe(true));

it('rejects other encodings and binary data', () => {
  expect(() => decodeUtf8(new Uint8Array([0x66, 0xfc, 0x72]))).toThrow('UTF-8');
  expect(() => decodeUtf8(new Uint8Array([0x61, 0, 0x62]))).toThrow('Binärdaten');
});
