import { detectLanguage, languageFromFileName, type LanguageId } from './detect';
import type { Comparison } from './diff';
import { monaco } from './monaco-setup';
import { element } from './statusbar';

export interface DocumentTab {
  readonly kind: 'document';
  readonly model: monaco.editor.ITextModel;
  title: string;
  untitledNumber?: number;
  path?: string;
  bom: boolean;
  /** Version that matches the file on disk. Undefined while there is no file. */
  savedVersion?: number;
  languageIsManual: boolean;
  viewState: monaco.editor.ICodeEditorViewState | null;
}

export interface ComparisonTab {
  readonly kind: 'comparison';
  readonly comparison: Comparison;
  readonly title: string;
  viewState: monaco.editor.IDiffEditorViewState | null;
}

export type Tab = DocumentTab | ComparisonTab;

/** Text that would be lost if the tab closed now. */
export function hasUnsavedText(tab: Tab): boolean {
  if (tab.kind === 'comparison') return tab.comparison.hasUnsavedText();
  if (tab.savedVersion === undefined) return tab.model.getValueLength() > 0;
  return tab.model.getAlternativeVersionId() !== tab.savedVersion;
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
      onContentChange: (tab: DocumentTab) => void;
      onUnsavedChange: (unsaved: boolean) => void;
    },
  ) {}

  get documents(): DocumentTab[] {
    return this.all.filter((tab) => tab.kind === 'document');
  }

  addUntitled(text = ''): DocumentTab {
    const used = new Set(this.documents.map((tab) => tab.untitledNumber));
    let number = 1;
    while (used.has(number)) number++;
    return this.addDocument(text, { title: `Untitled ${number}`, untitledNumber: number });
  }

  addFile(path: string, title: string, text: string, bom: boolean): DocumentTab {
    return this.addDocument(text, { title, path, bom });
  }

  private addDocument(
    text: string,
    init: Pick<DocumentTab, 'title' | 'untitledNumber' | 'path'> & { bom?: boolean },
  ): DocumentTab {
    const language = (init.path && languageFromFileName(init.title)) || detectLanguage(text);
    const model = monaco.editor.createModel(text, language);
    const tab: DocumentTab = {
      kind: 'document',
      model,
      bom: false,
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
    if (tab.kind === 'document') {
      for (const other of [...this.all]) {
        if (other.kind === 'comparison' && other.comparison.uses(tab.model)) this.remove(other);
      }
    }
    const index = this.all.indexOf(tab);
    if (index < 0) return;
    this.all.splice(index, 1);
    if (this.active === tab) {
      this.activate(this.all[index] ?? this.all[index - 1] ?? this.addUntitled());
    }
    if (tab.kind === 'document') tab.model.dispose();
    else tab.comparison.dispose();
    this.render();
  }

  setLanguage(tab: DocumentTab, language: LanguageId, manual: boolean): void {
    if (manual) tab.languageIsManual = true;
    else if (tab.languageIsManual) return;
    monaco.editor.setModelLanguage(tab.model, language);
  }

  markSaved(tab: DocumentTab, version: number): void {
    tab.savedVersion = version;
    this.render();
  }

  render(): void {
    const items = this.all.map((tab) => {
      const item = element('div', 'tab');
      const isActive = tab === this.active;
      item.classList.toggle('active', isActive);
      item.classList.toggle('dirty', hasUnsavedText(tab));
      item.setAttribute('role', 'tab');
      item.setAttribute('aria-selected', String(isActive));
      item.title = (tab.kind === 'document' && tab.path) || tab.title;
      const close = element('button', 'tab-close');
      close.setAttribute('aria-label', `${tab.title} schließen`);
      close.addEventListener('click', (event) => {
        event.stopPropagation();
        this.handlers.onClose(tab);
      });
      item.append(element('span', 'tab-title', tab.title), close);
      item.addEventListener('mousedown', (event) => {
        if (event.button === 0 && event.target !== close) this.activate(tab);
      });
      item.addEventListener('auxclick', (event) => {
        if (event.button === 1) this.handlers.onClose(tab);
      });
      return item;
    });
    this.bar.replaceChildren(...items);

    const unsaved = this.all.some(hasUnsavedText);
    if (unsaved !== this.unsaved) {
      this.unsaved = unsaved;
      this.handlers.onUnsavedChange(unsaved);
    }
  }
}
