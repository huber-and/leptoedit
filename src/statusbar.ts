import { LANGUAGES, type LanguageId } from './detect';

const INFO_TIMEOUT_MS = 6000;

export interface DocumentStatus {
  language: LanguageId;
  line: number;
  column: number;
  eol: 'LF' | 'CRLF';
}

export class StatusBar {
  private readonly message = element('span', 'status-message');
  private readonly differences = element('span', 'status-differences');
  private readonly position = element('span', 'status-position');
  private readonly encoding = element('span', 'status-encoding', 'UTF-8');
  private readonly eol = element('button', 'status-eol');
  private readonly language = element('select', 'status-language');
  private timer = 0;

  constructor(
    root: HTMLElement,
    handlers: { onLanguage: (language: LanguageId) => void; onToggleEol: () => void },
  ) {
    this.message.setAttribute('role', 'status');
    this.eol.title = 'Zeilenende umschalten';
    this.language.title = 'Sprache';
    this.language.setAttribute('aria-label', 'Sprache');
    for (const { id, label } of LANGUAGES) this.language.add(new Option(label, id));
    this.language.addEventListener('change', () => handlers.onLanguage(this.language.value as LanguageId));
    this.eol.addEventListener('click', handlers.onToggleEol);
    root.append(this.message, this.differences, this.position, this.encoding, this.eol, this.language);
  }

  showDocument(status: DocumentStatus): void {
    this.setMode('document');
    this.position.textContent = `Zeile ${status.line}, Spalte ${status.column}`;
    this.eol.textContent = status.eol;
    this.language.value = status.language;
  }

  /** `undefined` while the comparison is still being computed. */
  showComparison(count: number | undefined): void {
    this.setMode('comparison');
    this.differences.textContent =
      count === undefined
        ? 'Vergleiche …'
        : count === 0
          ? 'Keine Unterschiede'
          : count === 1
            ? '1 Unterschied'
            : `${count} Unterschiede`;
  }

  showHex(description: string): void {
    this.setMode('hex');
    this.position.textContent = description;
  }

  info(text: string): void {
    this.setMessage(text, false);
    this.timer = window.setTimeout(() => this.clear(), INFO_TIMEOUT_MS);
  }

  error(text: string): void {
    this.setMessage(text, true);
  }

  clear(): void {
    this.setMessage('', false);
  }

  private setMessage(text: string, isError: boolean): void {
    window.clearTimeout(this.timer);
    this.message.textContent = text;
    this.message.title = text;
    this.message.classList.toggle('error', isError);
  }

  private setMode(mode: 'document' | 'hex' | 'comparison'): void {
    this.differences.hidden = mode !== 'comparison';
    this.position.hidden = mode === 'comparison';
    for (const item of [this.encoding, this.eol, this.language]) item.hidden = mode !== 'document';
  }
}

export function labelled(text: string, control: HTMLElement): HTMLLabelElement {
  const label = element('label', '', text);
  label.append(control);
  return label;
}

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}
