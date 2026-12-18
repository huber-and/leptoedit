interface Edit {
  readonly id: number;
  readonly offset: number;
  readonly removed: Uint8Array;
  readonly inserted: Uint8Array;
}

/** Bytes with undo. Replacing in place is cheap, changing the length copies the array once. */
export class HexDocument {
  private undoStack: Edit[] = [];
  private redoStack: Edit[] = [];
  private nextId = 1;
  onChange: () => void = () => {};

  constructor(private data: Uint8Array) {}

  get bytes(): Uint8Array {
    return this.data;
  }

  get length(): number {
    return this.data.length;
  }

  /** Identifies the content: undoing back to a state restores its number. 0 is the initial state. */
  get revision(): number {
    return this.undoStack.at(-1)?.id ?? 0;
  }

  replace(offset: number, removeCount: number, inserted: Uint8Array): void {
    const removed = this.data.slice(offset, offset + removeCount);
    if (removed.length === 0 && inserted.length === 0) return;
    this.undoStack.push({ id: this.nextId++, offset, removed, inserted: inserted.slice() });
    this.redoStack = [];
    this.splice(offset, removed.length, inserted);
  }

  /** Returns the offset to move the cursor to, or undefined when there is nothing to undo. */
  undo(): number | undefined {
    const edit = this.undoStack.pop();
    if (!edit) return undefined;
    this.redoStack.push(edit);
    this.splice(edit.offset, edit.inserted.length, edit.removed);
    return edit.offset;
  }

  redo(): number | undefined {
    const edit = this.redoStack.pop();
    if (!edit) return undefined;
    this.undoStack.push(edit);
    this.splice(edit.offset, edit.removed.length, edit.inserted);
    return edit.offset + (edit.inserted.length > 1 ? edit.inserted.length : 0);
  }

  /** Searches from `start`, then from the beginning. Returns -1 when the bytes do not occur. */
  find(needle: Uint8Array, start: number): number {
    if (needle.length === 0) return -1;
    const search = (from: number) => {
      for (let at = this.data.indexOf(needle[0]!, from); at >= 0; at = this.data.indexOf(needle[0]!, at + 1)) {
        let i = 1;
        while (i < needle.length && this.data[at + i] === needle[i]) i++;
        if (i === needle.length) return at;
      }
      return -1;
    };
    const found = search(start);
    return found >= 0 ? found : search(0);
  }

  /** Takes over new content from the file and forgets the history. */
  reset(data: Uint8Array): void {
    this.data = data;
    this.undoStack = [];
    this.redoStack = [];
    this.onChange();
  }

  private splice(offset: number, removeCount: number, inserted: Uint8Array): void {
    if (removeCount === inserted.length) {
      this.data.set(inserted, offset);
    } else {
      const next = new Uint8Array(this.data.length - removeCount + inserted.length);
      next.set(this.data.subarray(0, offset));
      next.set(inserted, offset);
      next.set(this.data.subarray(offset + removeCount), offset + inserted.length);
      this.data = next;
    }
    this.onChange();
  }
}

/** One line per 16 bytes, as in the hex view, for comparing two files. */
export function hexDump(bytes: Uint8Array): string {
  const lines: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 16) {
    const row = bytes.subarray(offset, offset + 16);
    const text = Array.from(row, (value) => (value < 0x20 || value > 0x7e ? '·' : String.fromCharCode(value))).join('');
    lines.push(`${offset.toString(16).toUpperCase().padStart(8, '0')}  ${toHex(row).padEnd(47)}  ${text}`);
  }
  return lines.join('\n');
}

/** Accepts `48 65 6c`, `48656c`, `0x48, 0x65` and the like. Undefined when it is not hex. */
export function parseHex(text: string): Uint8Array | undefined {
  const digits = text.replace(/0x/gi, '').replace(/[\s,;:-]/g, '');
  if (digits.length === 0 || digits.length % 2 || !/^[\da-f]+$/i.test(digits)) return undefined;
  return Uint8Array.from(digits.match(/../g)!, (pair) => parseInt(pair, 16));
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, hexByte).join(' ');
}

export function hexByte(value: number): string {
  return value.toString(16).toUpperCase().padStart(2, '0');
}

/** Decimal (`1024`) or hexadecimal (`0x400`, `400h`) offset. */
export function parseOffset(text: string): number | undefined {
  const trimmed = text.trim();
  const hex = /^(?:0x([\da-f]+)|([\da-f]+)h)$/i.exec(trimmed);
  if (hex) return parseInt(hex[1] ?? hex[2]!, 16);
  return /^\d+$/.test(trimmed) ? Number(trimmed) : undefined;
}

/** The value at `offset` read as each common number type. Types that do not fit are left out. */
export function inspect(bytes: Uint8Array, offset: number, littleEndian: boolean): Array<[string, string]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const left = bytes.length - offset;
  const result: Array<[string, string]> = [];
  const add = (size: number, name: string, read: () => number | bigint) => {
    if (left >= size) result.push([name, String(read())]);
  };
  add(1, 'Int8', () => view.getInt8(offset));
  add(1, 'UInt8', () => view.getUint8(offset));
  add(2, 'Int16', () => view.getInt16(offset, littleEndian));
  add(2, 'UInt16', () => view.getUint16(offset, littleEndian));
  add(4, 'Int32', () => view.getInt32(offset, littleEndian));
  add(4, 'UInt32', () => view.getUint32(offset, littleEndian));
  add(8, 'Int64', () => view.getBigInt64(offset, littleEndian));
  add(4, 'Float32', () => Number(view.getFloat32(offset, littleEndian).toPrecision(7)));
  add(8, 'Float64', () => view.getFloat64(offset, littleEndian));
  return result;
}

/** Where the hex view of a tab stands, kept while the tab is not shown. */
export interface HexViewState {
  cursor: number;
  /** 1 while the second digit of the byte under the cursor is expected. */
  nibble: 0 | 1;
  /** Other end of the selection. Both ends belong to it. */
  anchor: number | null;
  pane: 'hex' | 'text';
  top: number;
}

export const initialHexState = (): HexViewState => ({ cursor: 0, nibble: 0, anchor: null, pane: 'hex', top: 0 });
