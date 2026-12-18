import { expect, it } from 'vitest';
import { decodeText, encodeText, ENCODINGS, type Encoding } from '../src/documents/text-codec';

const bytes = (text: string) => new TextEncoder().encode(text);

it.each(['a\nb\n', 'a\r\nb\r\n', '﻿äöü 😀\r\n', ''])('keeps the bytes of %j', (text) => {
  const decoded = decodeText(bytes(text));
  expect(decoded.encoding).toBe(text.startsWith('﻿') ? 'utf-8-bom' : 'utf-8');
  expect(encodeText([decoded.text], decoded.encoding)).toEqual(bytes(text));
});

it('keeps characters that are split across two pieces', () => {
  expect(encodeText(['a\ud83d', '\ude00b', ''], 'utf-8')).toEqual(bytes('a😀b'));
});

it('flags mixed line endings', () => expect(decodeText(bytes('a\r\nb\nc')).mixedEol).toBe(true));

it.each(Object.keys(ENCODINGS) as Encoding[])('reads back what it wrote in %s', (encoding) => {
  const text = 'a b\r\nc\n';
  expect(decodeText(encodeText([text], encoding), encoding)).toEqual({ text, encoding, mixedEol: true });
});

it('recognises UTF-16 by its byte order mark', () => {
  for (const encoding of ['utf-16le-bom', 'utf-16be-bom'] as const) {
    expect(decodeText(encodeText(['ä😀'], encoding))).toMatchObject({ text: 'ä😀', encoding });
  }
  expect([...encodeText(['ä'], 'utf-16be-bom')]).toEqual([0xfe, 0xff, 0, 0xe4]);
});

it('reads other text as Windows-1252 without losing a byte', () => {
  const all = Uint8Array.from({ length: 224 }, (_, i) => i + 32);
  const decoded = decodeText(all);
  expect(decoded.encoding).toBe('windows-1252');
  expect(encodeText([decoded.text], 'windows-1252')).toEqual(all);
});

it('uses the wanted encoding', () => {
  expect(decodeText(Uint8Array.of(0xa4), 'iso-8859-15').text).toBe('€');
  expect([...encodeText(['€'], 'windows-1252')]).toEqual([0x80]);
  expect(() => decodeText(Uint8Array.of(0xfc), 'utf-8')).toThrow('UTF-8');
});

it('names the character an encoding lacks', () => {
  expect(() => encodeText(['a\n', 'b😀'], 'windows-1252')).toThrow('„😀“ in Zeile 2');
});

it('rejects binary data', () => {
  expect(() => decodeText(Uint8Array.of(0x61, 0, 0x62))).toThrow('Binärdaten');
  expect(() => decodeText(Uint8Array.of(1, 2, 255, 4))).toThrow('UTF-8');
});
