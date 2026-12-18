import { t } from '../core/i18n';

export type Eol = '\n' | '\r\n';

const UTF8_BOM = [0xef, 0xbb, 0xbf];
const UTF16LE_BOM = [0xff, 0xfe];
const UTF16BE_BOM = [0xfe, 0xff];

/** `decoder` is the name TextDecoder knows. Everything but UTF-8 and UTF-16 has one byte per character. */
const ENCODING_TABLE = {
  'utf-8': { label: 'UTF-8', decoder: 'utf-8' },
  'utf-8-bom': { label: t('UTF-8 mit BOM', 'UTF-8 with BOM'), decoder: 'utf-8', bom: UTF8_BOM },
  'utf-16le': { label: 'UTF-16 LE', decoder: 'utf-16le' },
  'utf-16le-bom': { label: t('UTF-16 LE mit BOM', 'UTF-16 LE with BOM'), decoder: 'utf-16le', bom: UTF16LE_BOM },
  'utf-16be': { label: 'UTF-16 BE', decoder: 'utf-16be' },
  'utf-16be-bom': { label: t('UTF-16 BE mit BOM', 'UTF-16 BE with BOM'), decoder: 'utf-16be', bom: UTF16BE_BOM },
  // Contains all printable characters of ISO-8859-1, so that one needs no entry.
  'windows-1252': { label: 'Windows-1252 (Latin-1)', decoder: 'windows-1252' },
  'iso-8859-15': { label: 'ISO-8859-15 (Latin-9)', decoder: 'iso-8859-15' },
  'windows-1250': { label: t('Windows-1250 (Osteuropa)', 'Windows-1250 (Eastern Europe)'), decoder: 'windows-1250' },
  'iso-8859-2': { label: t('ISO-8859-2 (Osteuropa)', 'ISO-8859-2 (Eastern Europe)'), decoder: 'iso-8859-2' },
  'windows-1251': { label: t('Windows-1251 (Kyrillisch)', 'Windows-1251 (Cyrillic)'), decoder: 'windows-1251' },
  macintosh: { label: 'Mac Roman', decoder: 'macintosh' },
} satisfies Record<string, EncodingInfo>;

interface EncodingInfo {
  readonly label: string;
  readonly decoder: string;
  readonly bom?: readonly number[];
}
export type Encoding = keyof typeof ENCODING_TABLE;
export const ENCODINGS: Readonly<Record<Encoding, EncodingInfo>> = ENCODING_TABLE;

export interface DecodedText {
  text: string;
  encoding: Encoding;
  mixedEol: boolean;
}

/**
 * Finds the encoding unless one is given. Text that is not Unicode is read as Windows-1252, which
 * knows every byte and therefore never damages the file. Binary data is rejected.
 */
export function decodeText(bytes: Uint8Array, wanted?: Encoding): DecodedText {
  if (wanted) return decodeAs(bytes, wanted);
  if (hasBom(bytes, UTF16LE_BOM)) return decodeAs(bytes, 'utf-16le');
  if (hasBom(bytes, UTF16BE_BOM)) return decodeAs(bytes, 'utf-16be');
  try {
    return decodeAs(bytes, 'utf-8');
  } catch (error) {
    if (hasBom(bytes, UTF8_BOM) || bytes.some(isBinary)) throw error;
    return decodeAs(bytes, 'windows-1252');
  }
}

function decodeAs(bytes: Uint8Array, wanted: Encoding): DecodedText {
  const { decoder, label } = ENCODINGS[wanted];
  // The byte order mark decides between the two variants, whichever of them was asked for.
  const ids = (Object.keys(ENCODINGS) as Encoding[]).filter((id) => ENCODINGS[id].decoder === decoder);
  const encoding = ids.find((id) => hasBom(bytes, ENCODINGS[id].bom)) ?? ids.find((id) => !ENCODINGS[id].bom)!;
  const content = bytes.subarray(ENCODINGS[encoding].bom?.length ?? 0);
  let text: string;
  try {
    text = new TextDecoder(decoder, { fatal: true, ignoreBOM: true }).decode(content);
  } catch {
    throw new Error(t(`Die Datei ist nicht ${label}-kodiert.`, `The file is not encoded as ${label}.`));
  }
  if (text.includes('\0')) throw new Error(t('Die Datei enthält Binärdaten.', 'The file contains binary data.'));
  return { text, encoding, mixedEol: new Set(text.match(/\r\n|\r|\n/g)).size > 1 };
}

function hasBom(bytes: Uint8Array, bom: readonly number[] | undefined): boolean {
  return bom !== undefined && bom.every((value, index) => bytes[index] === value);
}

/** Control characters that do not occur in text: all but backspace, tab, line breaks, form feed and escape. */
function isBinary(byte: number): boolean {
  return byte < 0x20 && byte !== 0x1b && !(byte >= 0x08 && byte <= 0x0d);
}

/**
 * Takes the text in pieces, because one string has a size limit that large logs exceed.
 * Throws when the encoding lacks a character of the text.
 */
export function encodeText(chunks: Iterable<string>, encoding: Encoding): Uint8Array {
  const { bom, decoder } = ENCODINGS[encoding];
  const parts: Uint8Array[] = bom ? [Uint8Array.from(bom)] : [];
  if (decoder === 'utf-8') encodeUtf8(chunks, parts);
  else if (decoder === 'utf-16le' || decoder === 'utf-16be') encodeUtf16(chunks, parts, decoder === 'utf-16le');
  else encodeSingleBytes(chunks, parts, ENCODINGS[encoding]);

  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function encodeUtf8(chunks: Iterable<string>, parts: Uint8Array[]): void {
  const encoder = new TextEncoder();
  let carry = '';
  for (const chunk of chunks) {
    let text = carry + chunk;
    carry = '';
    // A character outside the basic plane may be split across two pieces.
    if (/[\ud800-\udbff]$/.test(text.slice(-1))) {
      carry = text.slice(-1);
      text = text.slice(0, -1);
    }
    parts.push(encoder.encode(text));
  }
  if (carry) parts.push(encoder.encode(carry));
}

function encodeUtf16(chunks: Iterable<string>, parts: Uint8Array[], littleEndian: boolean): void {
  for (const chunk of chunks) {
    const view = new DataView(new ArrayBuffer(chunk.length * 2));
    for (let i = 0; i < chunk.length; i++) view.setUint16(i * 2, chunk.charCodeAt(i), littleEndian);
    parts.push(new Uint8Array(view.buffer));
  }
}

function encodeSingleBytes(chunks: Iterable<string>, parts: Uint8Array[], { decoder, label }: EncodingInfo): void {
  const bytes = new Map<number, number>();
  const textDecoder = new TextDecoder(decoder);
  for (let byte = 0; byte < 256; byte++) {
    const char = textDecoder.decode(Uint8Array.of(byte));
    if (char !== '�') bytes.set(char.charCodeAt(0), byte);
  }
  let line = 1;
  for (const chunk of chunks) {
    const part = new Uint8Array(chunk.length);
    for (let i = 0; i < chunk.length; i++) {
      const code = chunk.charCodeAt(i);
      const byte = bytes.get(code);
      if (byte === undefined) {
        const character = String.fromCodePoint(chunk.codePointAt(i)!);
        throw new Error(
          t(
            `Das Zeichen „${character}“ in Zeile ${line} gibt es in ${label} nicht.`,
            `The character “${character}” in line ${line} does not exist in ${label}.`,
          ),
        );
      }
      if (code === 10) line++;
      part[i] = byte;
    }
    parts.push(part);
  }
}
