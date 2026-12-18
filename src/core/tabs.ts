import { t } from './i18n';
import { detectLanguage, languageFromFileName, type LanguageId } from '../languages/detect';
import type { FileStamp } from '../documents/files';
import type { HexDocument } from '../hex/hex-document';
import { initialHexState, type HexViewState } from '../hex/hex-view';
import type { FilteredView, FilterInput } from '../logs/log-view';
import type { KubeContent } from '../kube/kube';
import { describeObject, isLogRef, titleOf, type KubeSource } from '../kube/kube-text';
import type { LogPosition } from '../logs/pod-log';
import { monaco } from './monaco-setup';
import { element } from '../ui/statusbar';
import type { Encoding } from '../documents/text-codec';

interface FileTabBase {
  title: string;
  untitledNumber?: number;
  /** Where Save As starts for a tab that has no file yet. */
  suggestedPath?: string;
  path?: string;
  /** Version that matches the file on disk. Undefined while there is no file. */
  savedVersion?: number;
  /** State of the file when it was last read or written here. */
  stamp?: FileStamp;
  /** Another program has changed the file since. */
  outdated?: boolean;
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
  /** Read from a cluster. Locked until the user asks to edit a single entry, and saved only as a file of its own. */
  origin?: KubeSource;
  /** How far the log of a pod has been read. */
  position?: LogPosition;
  /** Old lines of a long log were dropped. */
  trimmed?: boolean;
  /** Set while an entry is edited: the text in the cluster that the changes are based on. */
  editing?: { readonly text: string };
  /** Runs only while the tab is active. */
  follower?: { stop(): void };
  /** Switched on for a file that is not a log. For logs the setting decides. */
  followed?: boolean;
  /** Whether the traces were folded when the tab was last shown. The setting may have changed since. */
  tracesFolded?: boolean;
  /** A log that was left at its end shows the newest lines when it comes back. */
  leftAtEnd?: boolean;
  filter?: { input: FilterInput };
  /** Shown instead of the text. */
  lens?: {
    readonly view: FilteredView;
    /** A filter hides lines. Otherwise it only shows them in a readable form. */
    readonly filtered: boolean;
    /** The last line may still be incomplete. */
    readonly growing: boolean;
    /** How structured lines are shown, if they are. */
    readonly format: string | undefined;
  };
  viewState: monaco.editor.ICodeEditorViewState | null;
}

/** The raw bytes of a file, or of a text that was switched to the hex view. */
export interface HexTab extends FileTabBase {
  readonly kind: 'hex';
  readonly document: HexDocument;
  readonly view: HexViewState;
}

export type FileTab = DocumentTab | HexTab;

/** Matches no version, so the tab counts as changed until it is saved. */
const NEVER_SAVED = -1;

export function currentVersion(tab: FileTab): number {
  return tab.kind === 'hex' ? tab.document.revision : tab.model.getAlternativeVersionId();
}

/** Text that would be lost if the tab closed now. */
export function hasUnsavedText(tab: FileTab): boolean {
  if (tab.savedVersion === undefined) {
    return (tab.kind === 'hex' ? tab.document.length : tab.model.getValueLength()) > 0;
  }
  if (tab.kind === 'document' && tab.encoding !== tab.savedEncoding) return true;
  return currentVersion(tab) !== tab.savedVersion;
}

/** Whether the tab shows something from a cluster that cannot be changed now. */
export const isLocked = (tab: DocumentTab) => tab.origin !== undefined && !tab.editing;

const TYPE_COLORS: Record<string, string> = {
  yaml: '#E07A4E',
  json: '#E3B341',
  xml: '#4FB3D4',
  log: '#7BC47F',
};

/** A wedge in the colour of the file type and its short name. Other types have none. */
function typeMark(tab: FileTab): HTMLElement[] {
  const type = tab.kind === 'document' ? tab.model.getLanguageId() : '';
  const color = TYPE_COLORS[type];
  if (!color) return [];
  const mark = element('span', 'tab-type');
  mark.innerHTML = `<svg viewBox="0 0 12 20" aria-hidden="true"><path fill="${color}" transform="translate(6,0)" d="M-6,0 L6,0 Q1,0.6 0.9,6 L0.9,14 Q1,19.4 6,20 L-6,20 Q-1,19.4 -0.9,14 L-0.9,6 Q-1,0.6 -6,0 Z"/></svg>`;
  mark.append(type.toUpperCase());
  return [mark];
}

export class Tabs {
  readonly all: FileTab[] = [];
  active!: FileTab;
  private unsaved = false;

  constructor(
    private readonly bar: HTMLElement,
    /** Lists all tabs. Only shown when they do not fit next to each other. */
    private readonly list: HTMLSelectElement,
    private readonly handlers: {
      onActivate: (tab: FileTab, previous: FileTab | undefined) => void;
      onClose: (tab: FileTab) => void;
      onMenu: (tab: FileTab) => void;
      onRemoved: (tab: FileTab) => void;
      onContentChange: (tab: FileTab) => void;
      /** Whether closing the tab has to be confirmed. */
      mustConfirm: (tab: FileTab) => boolean;
      /** Unsaved text outside the tabs. */
      unsavedElsewhere: () => boolean;
      onUnsavedChange: (unsaved: boolean) => void;
    },
  ) {
    list.title = t('Alle offenen Tabs', 'All open tabs');
    list.setAttribute('aria-label', list.title);
    list.addEventListener('change', () => this.activate(this.all[Number(list.value)]!));
    // A mouse wheel only scrolls up and down, the tabs lie side by side.
    bar.addEventListener('wheel', (event) => {
      if (event.deltaX !== 0 || event.deltaY === 0) return;
      event.preventDefault();
      bar.scrollLeft += event.deltaY;
    }, { passive: false });
    new ResizeObserver(() => this.updateList()).observe(bar.parentElement!);
  }

  private updateList(): void {
    this.list.hidden = true;
    const hidden = this.bar.scrollWidth <= this.bar.clientWidth;
    this.list.hidden = hidden;
    if (hidden) return;
    const titles = this.all.map(({ title }) => title);
    this.list.replaceChildren(
      ...this.all.map((tab, index) => {
        // Files of the same name are told apart by their folder.
        const folder = titles.filter((title) => title === tab.title).length > 1 && tab.path?.split(/[\\/]/).at(-2);
        const title = folder ? `${tab.title} (${folder})` : tab.title;
        return new Option(hasUnsavedText(tab) ? `● ${title}` : title, String(index), false, tab === this.active);
      }),
    );
  }

  addUntitled(text = ''): DocumentTab {
    return this.addDocument(text, this.nextUntitled());
  }

  private nextUntitled(): Required<Pick<FileTabBase, 'title' | 'untitledNumber'>> {
    const used = new Set(this.all.map((tab) => tab.untitledNumber));
    let number = 1;
    while (used.has(number)) number++;
    return { title: `Untitled ${number}`, untitledNumber: number };
  }

  addFile(path: string, title: string, text: string, encoding: Encoding, stamp: FileStamp): DocumentTab {
    return this.addDocument(text, { title, path, encoding, stamp });
  }

  addObject(origin: KubeSource, { text, position }: KubeContent): DocumentTab {
    const { key } = origin;
    const tab = this.addDocument(text, { title: titleOf(origin) });
    tab.origin = origin;
    tab.position = position;
    const language = isLogRef(origin) ? 'log' : key === undefined ? 'yaml' : (languageFromFileName(key) ?? detectLanguage(text));
    this.setLanguage(tab, language, true);
    this.markSaved(tab, currentVersion(tab));
    return tab;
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

  activate(tab: FileTab): void {
    const previous = this.active as FileTab | undefined;
    if (previous !== tab) {
      this.active = tab;
      this.handlers.onActivate(tab, previous);
    }
    this.render();
    this.showActive();
  }

  private showActive(): void {
    this.bar.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  step(offset: 1 | -1): void {
    const index = this.all.indexOf(this.active);
    this.activate(this.all[(index + offset + this.all.length) % this.all.length]!);
  }

  /** Closes without asking. */
  remove(tab: FileTab): void {
    const index = this.all.indexOf(tab);
    if (index < 0) return;
    this.all.splice(index, 1);
    if (this.active === tab) {
      this.activate(this.all[index] ?? this.all[index - 1] ?? this.addUntitled());
    }
    if (tab.kind === 'document') {
      tab.follower?.stop();
      tab.lens?.view.model.dispose();
      tab.model.dispose();
    }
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
      item.classList.toggle('outdated', tab.outdated === true);
      item.classList.toggle('live', tab.kind === 'document' && tab.follower !== undefined);
      item.classList.toggle('cluster-edit', tab.kind === 'document' && tab.editing !== undefined);
      item.setAttribute('role', 'tab');
      item.setAttribute('aria-selected', String(isActive));
      const path = tab.path || (tab.kind === 'document' && tab.origin ? describeObject(tab.origin) : tab.title);
      item.title = tab.outdated ? `${path}\n${t('Von einem anderen Programm geändert', 'Changed by another program')}` : path;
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
      item.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        this.handlers.onMenu(tab);
      });
      item.addEventListener('auxclick', (event) => {
        if (event.button === 1) this.handlers.onClose(tab);
      });
      return item;
    });
    this.bar.replaceChildren(...items);
    this.updateList();

    const unsaved = this.all.some(this.handlers.mustConfirm) || this.handlers.unsavedElsewhere();
    if (unsaved !== this.unsaved) {
      this.unsaved = unsaved;
      this.handlers.onUnsavedChange(unsaved);
    }
  }
}
