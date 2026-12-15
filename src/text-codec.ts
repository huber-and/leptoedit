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

export function encodeUtf8(text: string, bom: boolean): Uint8Array {
  return new TextEncoder().encode(bom ? `\ufeff${text}` : text);
}
