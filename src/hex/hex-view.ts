import { t } from '../core/i18n';
import type { CommandId } from '../ui/commands';
import { isMac } from '../ui/commands';
import { hexByte, inspect, parseHex, parseOffset, toHex, type HexDocument } from './hex-document';
import { element } from '../ui/statusbar';
import type { HexTab } from '../core/tabs';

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

/** Browsers limit element heights, so long documents scroll on a compressed scale. */
const MAX_SCROLL_HEIGHT = 8_000_000;

export class HexView {
  private tab: HexTab | undefined;
  private insert = false;
  private littleEndian = true;
  private columns = 16;
  private rowHeight = 20;
  /** Where the view itself put the scrollbar, to tell that apart from the user moving it. */
  private ownScrollTop = 0;
  private wheelRest = 0;

  private readonly grid = element('div', 'hex-grid');
  private readonly scroller = element('div', 'hex-scroller');
  private readonly spacer = element('div');
  /** Receives keyboard, clipboard and input method events. */
  private readonly input = element('textarea', 'hex-input');
  private readonly inspector = element('div', 'hex-inspector');
  private readonly modeButton = element('button');
  private readonly endianButton = element('button');
  private readonly search = element('input');
  private readonly goto = element('input');

  constructor(
    private readonly container: HTMLElement,
    private readonly toolbar: HTMLElement,
    private readonly handlers: {
      onCommand: (id: CommandId) => void;
      onStatus: () => void;
      onMessage: (text: string) => void;
    },
  ) {
    this.scroller.append(this.spacer);
    this.input.setAttribute('aria-label', t('Hex-Editor', 'Hex editor'));
    this.input.autocapitalize = 'off';
    this.input.spellcheck = false;
    const body = element('div', 'hex-body');
    body.append(this.input, this.grid, this.scroller);
    container.append(body, this.inspector);

    this.search.placeholder = t('Hex (48 65) oder "Text" suchen', 'Find hex (48 65) or "text"');
    this.search.setAttribute('aria-label', t('Suchen', 'Find'));
    this.goto.placeholder = 'Offset (0x…)';
    this.goto.setAttribute('aria-label', t('Zu Offset springen', 'Go to offset'));
    this.modeButton.addEventListener('click', () => this.toggleInsert());
    this.endianButton.addEventListener('click', () => {
      this.littleEndian = !this.littleEndian;
      this.render();
    });
    onEnter(this.search, () => this.findNext());
    onEnter(this.goto, () => this.gotoOffset());
    toolbar.append(this.search, this.goto, element('span', 'toolbar-space'), this.modeButton, this.endianButton);

    new ResizeObserver(() => this.render()).observe(body);
    body.addEventListener('wheel', (event) => this.onWheel(event), { passive: false });
    this.scroller.addEventListener('scroll', () => this.onScroll());
    this.grid.addEventListener('mousedown', (event) => this.onMouseDown(event));
    this.input.addEventListener('keydown', (event) => this.onKeyDown(event));
    this.input.addEventListener('input', (event) => {
      if (!(event as InputEvent).isComposing) this.takeInput();
    });
    this.input.addEventListener('compositionend', () => this.takeInput());
    this.input.addEventListener('copy', (event) => this.onCopy(event));
    this.input.addEventListener('cut', (event) => {
      this.onCopy(event);
      if (this.state.anchor !== null) this.removeSelection();
    });
    this.input.addEventListener('paste', (event) => {
      event.preventDefault();
      this.paste(event.clipboardData?.getData('text/plain') ?? '');
    });
    this.input.addEventListener('focus', () => this.grid.classList.add('focused'));
    this.input.addEventListener('blur', () => this.grid.classList.remove('focused'));
  }

  configure(columns: number, fontSize: number, fontFamily: string): void {
    this.columns = columns;
    this.rowHeight = Math.round(fontSize * 1.5);
    this.grid.style.font = `${fontSize}px/${this.rowHeight}px ${fontFamily}`;
    this.render();
  }

  show(tab: HexTab): void {
    this.tab = tab;
    this.toolbar.hidden = false;
    this.render();
    this.focus();
  }

  hide(): void {
    this.tab = undefined;
    this.toolbar.hidden = true;
  }

  focus(): void {
    this.input.focus({ preventScroll: true });
  }

  focusSearch(): void {
    this.search.focus();
    this.search.select();
  }

  undo(): void {
    this.afterHistory(this.document.undo());
  }

  redo(): void {
    this.afterHistory(this.document.redo());
  }

  describe(): string {
    const [start, end] = this.selection();
    const offset = this.state.anchor === null ? this.state.cursor : start;
    const position = t(`Offset ${offset} (0x${offset.toString(16).toUpperCase()}) von ${this.document.length}`, `Offset ${offset} (0x${offset.toString(16).toUpperCase()}) of ${this.document.length}`);
    return this.state.anchor === null ? position : t(`${end - start} Bytes ausgewählt · ${position}`, `${end - start} bytes selected · ${position}`);
  }

  // --- Editing ---------------------------------------------------------------------------------

  private get state(): HexViewState {
    return this.tab!.view;
  }

  private get document(): HexDocument {
    return this.tab!.document;
  }

  /** Start and exclusive end. Without a selection it covers the byte under the cursor. */
  private selection(): [number, number] {
    const { cursor, anchor } = this.state;
    const other = anchor ?? cursor;
    return [Math.min(cursor, other), Math.min(Math.max(cursor, other) + 1, this.document.length)];
  }

  private takeInput(): void {
    const text = this.input.value;
    this.input.value = '';
    if (!text) return;
    if (this.state.pane === 'text') return this.write(new TextEncoder().encode(text));
    for (const char of text) if (/[\da-f]/i.test(char)) this.typeDigit(parseInt(char, 16));
  }

  private typeDigit(digit: number): void {
    const { state, document } = this;
    this.startAtSelection();
    const { cursor } = state;
    if (state.nibble === 1 && cursor < document.length) {
      document.replace(cursor, 1, Uint8Array.of((document.bytes[cursor]! & 0xf0) | digit));
      this.moveTo(cursor + 1);
      return;
    }
    if (this.insert || cursor >= document.length) document.replace(cursor, 0, Uint8Array.of(digit << 4));
    else document.replace(cursor, 1, Uint8Array.of((digit << 4) | (document.bytes[cursor]! & 0x0f)));
    state.nibble = 1;
    this.reveal();
  }

  /** Overwrites or inserts at the cursor, depending on the mode. */
  private write(bytes: Uint8Array): void {
    if (bytes.length === 0) return;
    this.startAtSelection();
    const { cursor } = this.state;
    const replaced = this.insert ? 0 : Math.min(bytes.length, this.document.length - cursor);
    this.document.replace(cursor, replaced, bytes);
    this.moveTo(cursor + bytes.length);
  }

  /** Typing goes to the start of a selection, and in insert mode replaces it. */
  private startAtSelection(): void {
    if (this.state.anchor === null) return;
    if (this.insert) return this.removeSelection();
    const [start] = this.selection();
    this.state.cursor = start;
    this.state.anchor = null;
    this.state.nibble = 0;
  }

  private removeSelection(): void {
    const [start, end] = this.selection();
    this.document.replace(start, end - start, new Uint8Array());
    this.moveTo(start);
  }

  private paste(text: string): void {
    const bytes = (this.state.pane === 'hex' && parseHex(text)) || new TextEncoder().encode(text);
    this.write(bytes);
  }

  private onCopy(event: ClipboardEvent): void {
    event.preventDefault();
    const [start, end] = this.selection();
    const bytes = this.document.bytes.subarray(start, end);
    event.clipboardData?.setData('text/plain', this.state.pane === 'hex' ? toHex(bytes) : new TextDecoder().decode(bytes));
  }

  private afterHistory(offset: number | undefined): void {
    if (offset !== undefined) this.moveTo(offset);
  }

  private toggleInsert(): void {
    this.insert = !this.insert;
    this.render();
    this.focus();
  }

  // --- Navigation ------------------------------------------------------------------------------

  private moveTo(offset: number, extend = false): void {
    const { state } = this;
    if (extend) state.anchor ??= state.cursor;
    else state.anchor = null;
    const last = extend ? Math.max(0, this.document.length - 1) : this.document.length;
    state.cursor = Math.max(0, Math.min(offset, last));
    state.nibble = 0;
    this.reveal();
  }

  private reveal(): void {
    const row = Math.floor(this.state.cursor / this.columns);
    const visible = this.visibleRows();
    if (row < this.state.top) this.state.top = row;
    else if (row >= this.state.top + visible) this.state.top = row - visible + 1;
    this.render();
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const { cursor } = this.state;
    const command = isMac ? event.metaKey : event.ctrlKey;
    const page = this.visibleRows() * this.columns;
    const rowStart = cursor - (cursor % this.columns);
    const move = (offset: number) => this.moveTo(offset, event.shiftKey);
    const key = command && event.key.length === 1 ? `cmd+${event.key.toLowerCase()}` : event.key;
    switch (key) {
      case 'ArrowLeft': move(command ? rowStart : cursor - 1); break;
      case 'ArrowRight': move(command ? rowStart + this.columns - 1 : cursor + 1); break;
      case 'ArrowUp': move(command ? 0 : cursor >= this.columns ? cursor - this.columns : cursor); break;
      case 'ArrowDown': move(command ? this.document.length : cursor + this.columns); break;
      case 'PageUp': move(cursor - page); break;
      case 'PageDown': move(cursor + page); break;
      case 'Home': move(command ? 0 : rowStart); break;
      case 'End': move(command ? this.document.length : rowStart + this.columns - 1); break;
      case 'Tab':
        if (event.ctrlKey) return;
        this.state.pane = this.state.pane === 'hex' ? 'text' : 'hex';
        this.state.nibble = 0;
        this.render();
        break;
      case 'Insert': this.toggleInsert(); break;
      case 'Escape': this.moveTo(cursor); break;
      case 'Delete':
      case 'Backspace':
        if (this.state.anchor === null && key === 'Backspace' && this.state.nibble === 0) {
          if (cursor === 0) break;
          this.state.cursor = cursor - 1;
        }
        this.removeSelection();
        break;
      case 'cmd+a':
        this.state.anchor = 0;
        this.state.cursor = Math.max(0, this.document.length - 1);
        this.render();
        break;
      case 'cmd+z': this.handlers.onCommand(event.shiftKey ? 'redo' : 'undo'); break;
      case 'cmd+y': this.handlers.onCommand('redo'); break;
      case 'cmd+f': this.handlers.onCommand('find'); break;
      case 'Enter': break;
      default: return;
    }
    event.preventDefault();
  }

  private onMouseDown(event: MouseEvent): void {
    event.preventDefault();
    this.focus();
    const hit = byteAt(event.target);
    if (!hit || event.button !== 0) return;
    this.state.pane = hit.pane;
    this.moveTo(hit.offset, event.shiftKey);
    const start = this.state.anchor ?? this.state.cursor;
    const onMove = (move: MouseEvent) => {
      const over = byteAt(document.elementFromPoint(move.clientX, move.clientY));
      if (!over || over.offset === this.state.cursor) return;
      this.state.cursor = start;
      this.moveTo(over.offset, true);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  private findNext(): void {
    const query = this.search.value;
    const quoted = /^"(.*)"$/.exec(query);
    const needle = quoted ? new TextEncoder().encode(quoted[1]) : (parseHex(query) ?? new TextEncoder().encode(query));
    if (needle.length === 0) return;
    const from = this.state.anchor === null ? this.state.cursor : this.selection()[0] + 1;
    const found = this.document.find(needle, from);
    if (found < 0) return this.handlers.onMessage(t('Nicht gefunden', 'Not found'));
    this.state.cursor = found;
    this.state.anchor = null;
    this.moveTo(found + needle.length - 1, true);
  }

  private gotoOffset(): void {
    const offset = parseOffset(this.goto.value);
    if (offset === undefined) return this.handlers.onMessage(t('Offset dezimal oder als 0x… angeben', 'Enter the offset as a decimal number or as 0x…'));
    this.moveTo(offset);
    this.focus();
  }

  // --- Scrolling and drawing -------------------------------------------------------------------

  private visibleRows(): number {
    return Math.max(1, Math.floor(this.container.querySelector('.hex-body')!.clientHeight / this.rowHeight));
  }

  /** One more row than needed for the bytes when they end at a row border, for the end cursor. */
  private maxTop(): number {
    return Math.max(0, Math.floor(this.document.length / this.columns) + 1 - this.visibleRows());
  }

  private onWheel(event: WheelEvent): void {
    if (!this.tab) return;
    event.preventDefault();
    const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * this.rowHeight : event.deltaY;
    this.wheelRest += pixels / this.rowHeight;
    const rows = Math.trunc(this.wheelRest);
    this.wheelRest -= rows;
    if (rows === 0) return;
    this.state.top += rows;
    this.render();
  }

  private onScroll(): void {
    if (!this.tab || Math.abs(this.scroller.scrollTop - this.ownScrollTop) < 1) return;
    this.ownScrollTop = this.scroller.scrollTop;
    const range = this.scroller.scrollHeight - this.scroller.clientHeight;
    this.state.top = range > 0 ? Math.round((this.scroller.scrollTop / range) * this.maxTop()) : 0;
    this.render(false);
  }

  render(syncScrollbar = true): void {
    if (!this.tab || this.container.hidden) return;
    const { state, document: doc, columns } = this;
    state.top = Math.max(0, Math.min(state.top, this.maxTop()));
    const [start, end] = this.selection();
    const hasSelection = state.anchor !== null;
    const digits = Math.max(8, doc.length.toString(16).length);

    let html = '';
    const lastRow = Math.min(state.top + this.visibleRows(), Math.floor(doc.length / columns));
    for (let row = state.top; row <= lastRow; row++) {
      const rowOffset = row * columns;
      let hex = '';
      let text = '';
      for (let i = 0; i < columns; i++) {
        const offset = rowOffset + i;
        const value = doc.bytes[offset];
        const isEnd = offset === doc.length;
        const classes = [
          hasSelection && offset >= start && offset < end ? 'selected' : '',
          offset === state.cursor ? 'cursor' : '',
          value === 0 ? 'zero' : '',
        ];
        const at = value !== undefined || isEnd ? ` data-offset="${offset}"` : '';
        const gap = i % 8 === 7 ? ' gap' : '';
        const nibble = offset === state.cursor && state.nibble ? ' nibble' : '';
        hex += `<span class="byte ${classes.join(' ')}${gap}${nibble}"${at}>${value === undefined ? '  ' : hexByte(value)}</span>`;
        text += `<span class="char ${classes.join(' ')}"${at}>${value === undefined ? ' ' : printable(value)}</span>`;
      }
      html +=
        `<div class="hex-row"><span class="hex-offset">${rowOffset.toString(16).toUpperCase().padStart(digits, '0')}</span>` +
        `<span class="hex-bytes">${hex}</span><span class="hex-text">${text}</span></div>`;
    }
    this.grid.innerHTML = html;
    this.grid.dataset.pane = state.pane;

    if (syncScrollbar) this.syncScrollbar();
    this.renderInspector();
    this.modeButton.textContent = this.insert ? t('Einfügen', 'Insert') : t('Überschreiben', 'Overwrite');
    this.modeButton.title = t('Zwischen Überschreiben und Einfügen wechseln', 'Switch between overwriting and inserting');
    this.endianButton.textContent = this.littleEndian ? 'Little Endian' : 'Big Endian';
    this.endianButton.title = t('Bytereihenfolge der Zahlen unten', 'Byte order of the numbers below');
    this.handlers.onStatus();
  }

  private syncScrollbar(): void {
    const rows = Math.floor(this.document.length / this.columns) + 1;
    this.spacer.style.height = `${Math.min(rows * this.rowHeight, MAX_SCROLL_HEIGHT)}px`;
    const range = this.scroller.scrollHeight - this.scroller.clientHeight;
    const maxTop = this.maxTop();
    const target = maxTop > 0 ? Math.round((this.state.top / maxTop) * range) : 0;
    if (Math.abs(this.scroller.scrollTop - target) >= 1) this.scroller.scrollTop = target;
    this.ownScrollTop = this.scroller.scrollTop;
  }

  private renderInspector(): void {
    const { bytes } = this.document;
    const [start] = this.selection();
    const values = start < bytes.length ? inspect(bytes, start, this.littleEndian) : [];
    this.inspector.replaceChildren(
      ...values.map(([name, value]) => {
        const item = element('span');
        item.append(element('span', 'hex-type', name), element('span', 'hex-value', value));
        return item;
      }),
    );
  }
}

function printable(value: number): string {
  if (value < 0x20 || value > 0x7e) return '·';
  return value === 0x26 ? '&amp;' : value === 0x3c ? '&lt;' : String.fromCharCode(value);
}

function byteAt(target: EventTarget | null): { offset: number; pane: 'hex' | 'text' } | undefined {
  const cell = target instanceof Element ? target.closest<HTMLElement>('[data-offset]') : null;
  if (!cell) return undefined;
  return { offset: Number(cell.dataset.offset), pane: cell.classList.contains('char') ? 'text' : 'hex' };
}

function onEnter(input: HTMLInputElement, run: () => void): void {
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') run();
  });
}
