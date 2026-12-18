import { t } from '../core/i18n';
import { LANGUAGES, type LanguageId } from '../languages/detect';
import { ENCODINGS, type Encoding } from '../documents/text-codec';

/** Hex tabs hold bytes, so they have no encoding until one is picked to read them as text. */
const NO_ENCODING = '';

const INFO_TIMEOUT_MS = 6000;

export interface DocumentStatus {
  language: LanguageId;
  line: number;
  column: number;
  encoding: Encoding;
  eol: 'LF' | 'CRLF';
}

export class StatusBar {
  private readonly message = element('span', 'status-message');
  private readonly differences = element('span', 'status-differences');
  private readonly position = element('span', 'status-position');
  private readonly encoding = element('select', 'status-encoding');
  private readonly eol = element('button', 'status-eol');
  private readonly language = element('select', 'status-language');
  private readonly update = element('button', 'status-update');
  private timer = 0;

  constructor(
    root: HTMLElement,
    handlers: {
      onLanguage: (language: LanguageId) => void;
      onEncoding: (encoding: Encoding) => void;
      onToggleEol: () => void;
      onUpdate: () => void;
    },
  ) {
    this.message.setAttribute('role', 'status');
    this.eol.title = t('Zeilenende umschalten', 'Toggle line ending');
    this.encoding.title = t('Kodierung', 'Encoding');
    this.encoding.setAttribute('aria-label', t('Kodierung', 'Encoding'));
    const none = new Option(t('Als Text lesen …', 'Read as text …'), NO_ENCODING);
    none.hidden = true;
    this.encoding.add(none);
    for (const [id, { label }] of Object.entries(ENCODINGS)) this.encoding.add(new Option(label, id));
    this.encoding.addEventListener('change', () => handlers.onEncoding(this.encoding.value as Encoding));
    this.language.title = t('Sprache', 'Language');
    this.language.setAttribute('aria-label', t('Sprache', 'Language'));
    for (const { id, label } of LANGUAGES) this.language.add(new Option(label, id));
    this.language.addEventListener('change', () => handlers.onLanguage(this.language.value as LanguageId));
    this.eol.addEventListener('click', handlers.onToggleEol);
    this.update.hidden = true;
    this.update.addEventListener('click', handlers.onUpdate);
    root.append(this.message, this.update, this.differences, this.position, this.encoding, this.eol, this.language);
  }

  showDocument(status: DocumentStatus): void {
    this.setMode('document');
    this.position.textContent = t(`Zeile ${status.line}, Spalte ${status.column}`, `Line ${status.line}, Column ${status.column}`);
    this.encoding.value = status.encoding;
    this.eol.textContent = status.eol;
    this.language.value = status.language;
  }

  /** `undefined` while the comparison is still being computed. */
  showComparison(count: number | undefined): void {
    this.setMode('comparison');
    this.differences.textContent =
      count === undefined
        ? t('Vergleiche …', 'Comparing …')
        : count === 0
          ? t('Keine Unterschiede', 'No differences')
          : count === 1
            ? t('1 Unterschied', '1 difference')
            : t(`${count} Unterschiede`, `${count} differences`);
  }

  showHex(description: string): void {
    this.setMode('hex');
    this.position.textContent = description;
    this.encoding.value = NO_ENCODING;
  }

  showUpdate(text: string | undefined, enabled: boolean): void {
    this.update.hidden = text === undefined;
    this.update.textContent = text ?? '';
    this.update.disabled = !enabled;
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
    this.encoding.hidden = mode === 'comparison';
    for (const item of [this.eol, this.language]) item.hidden = mode !== 'document';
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
