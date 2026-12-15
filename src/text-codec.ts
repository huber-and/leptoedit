export type Eol = '\n' | '\r\n';

export interface DecodedText {
  text: string;
  bom: boolean;
  mixedEol: boolean;
}

/** Strict UTF-8: anything else is rejected, because saving it back would corrupt the file. */
export function decodeUtf8(bytes: Uint8Array): DecodedText {
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bom ? bytes.subarray(3) : bytes);
  } catch {
    throw new Error('Die Datei ist nicht UTF-8-kodiert.');
  }
  if (text.includes('\0')) throw new Error('Die Datei enthält Binärdaten.');
  return { text, bom, mixedEol: new Set(text.match(/\r\n|\r|\n/g)).size > 1 };
}

/** Takes the text in pieces, because one string has a size limit that large logs exceed. */
export function encodeUtf8(chunks: Iterable<string>, bom: boolean): Uint8Array {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = bom ? [new Uint8Array([0xef, 0xbb, 0xbf])] : [];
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
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
