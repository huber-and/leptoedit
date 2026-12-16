import { t } from './i18n';
import { detectLanguage, languageFromFileName, type LanguageId } from './detect';
import type { Comparison } from './diff';
import type { FileStamp } from './files';
import type { Follower } from './follow';
import type { HexDocument } from './hex-document';
import { initialHexState, type HexViewState } from './hex-view';
import type { FilteredView, FilterInput } from './log-view';
import { monaco } from './monaco-setup';
import { element } from './statusbar';
import type { Encoding } from './text-codec';

interface FileTabBase {
  title: string;
  untitledNumber?: number;
  path?: string;
  /** Version that matches the file on disk. Undefined while there is no file. */
  savedVersion?: number;
  /** State of the file when it was last read or written here. */
  stamp?: FileStamp;
  /** Picked by the user, so it is not detected again. */
  chosenEncoding?: Encoding;
}

export interface DocumentTab extends FileTabBase {
  readonly kind: 'document';
  readonly model: monaco.editor.ITextModel;
  encoding: Encoding;
  /** Encoding of the file on disk. Another one counts as an unsaved change. */
  savedEncoding: Encoding;
  languageIsManual: boolean;
  follower?: Follower;
  tracesFolded?: boolean;
  /** A log that was left at its end shows the newest lines when it comes back. */
  leftAtEnd?: boolean;
  filter?: { input: FilterInput; view?: FilteredView };
  viewState: monaco.editor.ICodeEditorViewState | null;
}

/** The raw bytes of a file, or of a text that was switched to the hex view. */
export interface HexTab extends FileTabBase {
  readonly kind: 'hex';
  readonly document: HexDocument;
  readonly view: HexViewState;
}

export type FileTab = DocumentTab | HexTab;

export interface ComparisonTab {
  readonly kind: 'comparison';
  readonly comparison: Comparison;
  readonly title: string;
  viewState: monaco.editor.IDiffEditorViewState | null;
}

export type Tab = FileTab | ComparisonTab;

/** Matches no version, so the tab counts as changed until it is saved. */
const NEVER_SAVED = -1;

export function currentVersion(tab: FileTab): number {
  return tab.kind === 'hex' ? tab.document.revision : tab.model.getAlternativeVersionId();
}

/** Text that would be lost if the tab closed now. */
export function hasUnsavedText(tab: Tab): boolean {
  if (tab.kind === 'comparison') return tab.comparison.hasUnsavedText();
  if (tab.savedVersion === undefined) {
    return (tab.kind === 'hex' ? tab.document.length : tab.model.getValueLength()) > 0;
  }
  if (tab.kind === 'document' && tab.encoding !== tab.savedEncoding) return true;
  return currentVersion(tab) !== tab.savedVersion;
}

const TYPE_COLORS: Record<string, string> = {
  yaml: '#E07A4E',
  json: '#E3B341',
  xml: '#4FB3D4',
  log: '#7BC47F',
  diff: '#CF8AD3',
};

/** A wedge in the colour of the file type and its short name. Other types have none. */
function typeMark(tab: Tab): HTMLElement[] {
  const type = tab.kind === 'comparison' ? 'diff' : tab.kind === 'document' ? tab.model.getLanguageId() : '';
  const color = TYPE_COLORS[type];
  if (!color) return [];
  const mark = element('span', 'tab-type');
  mark.innerHTML = `<svg viewBox="0 0 12 20" aria-hidden="true"><path fill="${color}" transform="translate(6,0)" d="M-6,0 L6,0 Q1,0.6 0.9,6 L0.9,14 Q1,19.4 6,20 L-6,20 Q-1,19.4 -0.9,14 L-0.9,6 Q-1,0.6 -6,0 Z"/></svg>`;
  mark.append(type.toUpperCase());
  return [mark];
}

export class Tabs {
  readonly all: Tab[] = [];
  active!: Tab;
  private unsaved = false;

  constructor(
    private readonly bar: HTMLElement,
    private readonly handlers: {
      onActivate: (tab: Tab, previous: Tab | undefined) => void;
      onClose: (tab: Tab) => void;
      onRemoved: (tab: Tab) => void;
      onContentChange: (tab: FileTab) => void;
      /** Whether closing the tab has to be confirmed. */
      mustConfirm: (tab: Tab) => boolean;
      onUnsavedChange: (unsaved: boolean) => void;
    },
  ) {}

  get documents(): DocumentTab[] {
    return this.all.filter((tab) => tab.kind === 'document');
  }

  get files(): FileTab[] {
    return this.all.filter((tab) => tab.kind !== 'comparison');
  }

  addUntitled(text = ''): DocumentTab {
    return this.addDocument(text, this.nextUntitled());
  }

  private nextUntitled(): Required<Pick<FileTabBase, 'title' | 'untitledNumber'>> {
    const used = new Set(this.files.map((tab) => tab.untitledNumber));
    let number = 1;
    while (used.has(number)) number++;
    return { title: `Untitled ${number}`, untitledNumber: number };
  }

  addFile(path: string, title: string, text: string, encoding: Encoding, stamp: FileStamp): DocumentTab {
    return this.addDocument(text, { title, path, encoding, stamp });
  }

  private addDocument(
    text: string,
    init: Pick<DocumentTab, 'title' | 'untitledNumber' | 'path' | 'stamp' | 'chosenEncoding'> & { encoding?: Encoding },
  ): DocumentTab {
    const language = (init.path && languageFromFileName(init.title)) || detectLanguage(text);
    const model = monaco.editor.createModel(text, language);
    const tab: DocumentTab = {
      kind: 'document',
      model,
      encoding: 'utf-8',
      savedEncoding: init.encoding ?? 'utf-8',
      languageIsManual: false,
      viewState: null,
      ...init,
      savedVersion: init.path === undefined ? undefined : model.getAlternativeVersionId(),
    };
    model.onDidChangeContent(() => {
      this.render();
      this.handlers.onContentChange(tab);
    });
    this.all.push(tab);
    return tab;
  }

  addHexFile(path: string, title: string, document: HexDocument, stamp: FileStamp): HexTab {
    return this.addHex({ title, path, stamp, savedVersion: document.revision }, document);
  }

  addUntitledHex(document: HexDocument): HexTab {
    return this.addHex({ ...this.nextUntitled() }, document);
  }

  private addHex(base: FileTabBase, document: HexDocument): HexTab {
    const tab: HexTab = { ...base, kind: 'hex', document, view: initialHexState() };
    document.onChange = () => {
      this.render();
      this.handlers.onContentChange(tab);
    };
    this.all.push(tab);
    return tab;
  }

  /** Shows the same content in the other form. The undo history starts over. */
  convertToHex(tab: DocumentTab, document: HexDocument): void {
    this.swap(tab, this.addHex(this.baseOf(tab, document.revision), document));
  }

  convertToText(tab: HexTab, text: string, encoding: Encoding): DocumentTab {
    const { title, untitledNumber, path, stamp, chosenEncoding } = tab;
    const converted = this.addDocument(text, { title, untitledNumber, path, stamp, chosenEncoding, encoding });
    converted.savedVersion = this.baseOf(tab, currentVersion(converted)).savedVersion;
    this.swap(tab, converted);
    return converted;
  }

  private baseOf(tab: FileTab, version: number): FileTabBase {
    const { title, untitledNumber, path, stamp, chosenEncoding, savedVersion } = tab;
    const saved = savedVersion === undefined ? undefined : hasUnsavedText(tab) ? NEVER_SAVED : version;
    return { title, untitledNumber, path, stamp, chosenEncoding, savedVersion: saved };
  }

  private swap(old: FileTab, replacement: FileTab): void {
    this.all.splice(this.all.indexOf(replacement), 1);
    this.all.splice(this.all.indexOf(old), 0, replacement);
    this.activate(replacement);
    this.remove(old);
  }

  comparisonsOf(tab: Tab): ComparisonTab[] {
    if (tab.kind !== 'document') return [];
    return this.all.filter((other) => other.kind === 'comparison' && other.comparison.uses(tab.model)) as ComparisonTab[];
  }

  addComparison(comparison: Comparison): ComparisonTab {
    const tab: ComparisonTab = {
      kind: 'comparison',
      comparison,
      title: `${comparison.left.title} ↔ ${comparison.right.title}`,
      viewState: null,
    };
    this.all.push(tab);
    return tab;
  }

  activate(tab: Tab): void {
    const previous = this.active as Tab | undefined;
    if (previous !== tab) {
      this.active = tab;
      this.handlers.onActivate(tab, previous);
    }
    this.render();
    this.bar.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  step(offset: 1 | -1): void {
    const index = this.all.indexOf(this.active);
    this.activate(this.all[(index + offset + this.all.length) % this.all.length]!);
  }

  /** Closes without asking, together with every comparison that shows the tab's text. */
  remove(tab: Tab): void {
    for (const comparison of this.comparisonsOf(tab)) this.remove(comparison);
    const index = this.all.indexOf(tab);
    if (index < 0) return;
    this.all.splice(index, 1);
    if (this.active === tab) {
      this.activate(this.all[index] ?? this.all[index - 1] ?? this.addUntitled());
    }
    if (tab.kind === 'document') {
      tab.follower?.stop();
      tab.filter?.view?.model.dispose();
      tab.model.dispose();
    }
    else if (tab.kind === 'comparison') tab.comparison.dispose();
    this.render();
    this.handlers.onRemoved(tab);
  }

  setLanguage(tab: DocumentTab, language: LanguageId, manual: boolean): void {
    if (manual) tab.languageIsManual = true;
    else if (tab.languageIsManual) return;
    monaco.editor.setModelLanguage(tab.model, language);
    this.render();
  }

  markSaved(tab: FileTab, version: number): void {
    tab.savedVersion = version;
    if (tab.kind === 'document') tab.savedEncoding = tab.encoding;
    this.render();
  }

  render(): void {
    const items = this.all.map((tab) => {
      const item = element('div', 'tab');
      const isActive = tab === this.active;
      item.classList.toggle('active', isActive);
      item.classList.toggle('dirty', hasUnsavedText(tab));
      item.classList.toggle('live', tab.kind === 'document' && tab.follower !== undefined);
      item.setAttribute('role', 'tab');
      item.setAttribute('aria-selected', String(isActive));
      item.title = (tab.kind !== 'comparison' && tab.path) || tab.title;
      const close = element('button', 'tab-close');
      close.setAttribute('aria-label', t(`${tab.title} schließen`, `Close ${tab.title}`));
      close.addEventListener('click', (event) => {
        event.stopPropagation();
        this.handlers.onClose(tab);
      });
      item.append(...typeMark(tab), element('span', 'tab-title', tab.title), close);
      item.addEventListener('mousedown', (event) => {
        if (event.button === 0 && event.target !== close) this.activate(tab);
      });
      item.addEventListener('auxclick', (event) => {
        if (event.button === 1) this.handlers.onClose(tab);
      });
      return item;
    });
    this.bar.replaceChildren(...items);

    const unsaved = this.all.some(this.handlers.mustConfirm);
    if (unsaved !== this.unsaved) {
      this.unsaved = unsaved;
      this.handlers.onUnsavedChange(unsaved);
    }
  }
}
