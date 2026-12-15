import { t } from './i18n';
import { readText } from '@tauri-apps/plugin-clipboard-manager';
import { detectLanguage, type LanguageId } from './detect';
import { hexDump } from './hex-document';
import { canFormat, FormatError, formatText, type FormatOptions } from './format';
import { modelText, monaco, replaceText } from './monaco-setup';
import { element } from './statusbar';
import type { ComparisonTab, FileTab } from './tabs';

/**
 * One side of a comparison. A tab lends its model. Any other origin (the clipboard today,
 * a Kubernetes object later) hands over a model that lives and dies with the comparison.
 */
export interface CompareSource {
  readonly title: string;
  readonly model: monaco.editor.ITextModel;
  readonly ownedByComparison: boolean;
  readonly readOnly?: boolean;
}

/** Larger files give dumps beyond what Monaco compares. */
export const MAX_HEX_COMPARE_BYTES = 10 * 1024 * 1024;

/** A dump of the bytes. It is a snapshot, so neither side can be edited. */
export function hexSource(title: string, bytes: Uint8Array): CompareSource {
  return { title, model: monaco.editor.createModel(hexDump(bytes), 'plaintext'), ownedByComparison: true, readOnly: true };
}

export function tabSource(tab: FileTab & { kind: 'document' }): CompareSource {
  return { title: tab.title, model: tab.model, ownedByComparison: false };
}

export async function clipboardSource(): Promise<CompareSource | undefined> {
  // The plugin rejects when the clipboard holds no text, for example an image.
  const text = await readText().catch(() => '');
  if (!text) return undefined;
  const model = monaco.editor.createModel(text, detectLanguage(text));
  return { title: t('Zwischenablage', 'Clipboard'), model, ownedByComparison: true };
}

export class Comparison {
  private readonly cleanVersions: Map<monaco.editor.ITextModel, number>;

  constructor(
    readonly left: CompareSource,
    readonly right: CompareSource,
  ) {
    this.cleanVersions = new Map(
      this.sources.filter((s) => s.ownedByComparison).map((s) => [s.model, s.model.getAlternativeVersionId()]),
    );
  }

  get sources(): CompareSource[] {
    return [this.left, this.right];
  }

  uses(model: monaco.editor.ITextModel): boolean {
    return this.left.model === model || this.right.model === model;
  }

  /** Only text that exists nowhere else counts: an owned side edited inside the comparison. */
  hasUnsavedText(): boolean {
    return [...this.cleanVersions].some(([model, version]) => model.getAlternativeVersionId() !== version);
  }

  /** Replaces a side's text. Formatting alone does not turn a disposable text into unsaved work. */
  applyFormatted(model: monaco.editor.ITextModel, text: string): void {
    const wasClean = this.cleanVersions.get(model) === model.getAlternativeVersionId();
    replaceText(model, text);
    if (wasClean) this.cleanVersions.set(model, model.getAlternativeVersionId());
  }

  dispose(): void {
    for (const source of this.sources) if (source.ownedByComparison) source.model.dispose();
  }
}

export class DiffView {
  readonly editor: monaco.editor.IStandaloneDiffEditor;
  private readonly titles = element('span', 'compare-titles');
  private readonly layoutButton = element('button');
  private readonly formatButton: HTMLButtonElement;
  private readonly trim = element('input');
  private sideBySide = true;

  constructor(
    container: HTMLElement,
    private readonly toolbar: HTMLElement,
    options: monaco.editor.IDiffEditorConstructionOptions,
    handlers: { onCount: (count: number | undefined) => void; onFormat: () => void },
  ) {
    this.editor = monaco.editor.createDiffEditor(container, {
      ...options,
      originalEditable: true,
      useInlineViewWhenSpaceIsLimited: false,
    });
    this.editor.onDidUpdateDiff(() => handlers.onCount(this.editor.getLineChanges()?.length));

    this.trim.type = 'checkbox';
    this.trim.addEventListener('change', () => this.setIgnoreTrim(this.trim.checked));
    const trimLabel = element('label', '', t('Leerraum am Zeilenrand ignorieren', 'Ignore leading and trailing whitespace'));
    trimLabel.prepend(this.trim);

    this.formatButton = button(t('Beide Seiten formatieren', 'Format both sides'), handlers.onFormat);
    this.layoutButton.addEventListener('click', () => this.toggleLayout());
    toolbar.append(
      this.titles,
      trimLabel,
      this.layoutButton,
      this.formatButton,
      button('↑', () => this.go('previous'), t('Vorheriger Unterschied', 'Previous difference')),
      button('↓', () => this.go('next'), t('Nächster Unterschied', 'Next difference')),
    );
  }

  show(tab: ComparisonTab): void {
    const { left, right } = tab.comparison;
    this.titles.textContent = tab.title;
    this.editor.updateOptions({ readOnly: right.readOnly ?? false, originalEditable: !left.readOnly });
    this.formatButton.disabled = left.readOnly ?? false;
    this.editor.setModel({ original: left.model, modified: right.model });
    if (tab.viewState) this.editor.restoreViewState(tab.viewState);
    this.toolbar.hidden = false;
    this.editor.getModifiedEditor().focus();
  }

  hide(): void {
    this.editor.setModel(null);
    this.toolbar.hidden = true;
  }

  setIgnoreTrim(ignore: boolean): void {
    this.trim.checked = ignore;
    this.editor.updateOptions({ ignoreTrimWhitespace: ignore });
  }

  toggleLayout(): void {
    this.setLayout(!this.sideBySide);
  }

  setLayout(sideBySide: boolean): void {
    this.sideBySide = sideBySide;
    this.editor.updateOptions({ renderSideBySide: this.sideBySide });
    this.updateLayoutButton();
  }

  go(direction: 'next' | 'previous'): void {
    this.editor.goToDiff(direction);
  }

  private updateLayoutButton(): void {
    this.layoutButton.textContent = this.sideBySide ? t('Inline anzeigen', 'Show inline') : t('Nebeneinander anzeigen', 'Show side by side');
  }
}

/** Formats each side on its own. A side that fails stays untouched and is reported. */
export async function formatBothSides(comparison: Comparison, options: FormatOptions): Promise<string[]> {
  const problems: string[] = [];
  for (const { title, model } of comparison.sources) {
    const language = model.getLanguageId() as LanguageId;
    if (!canFormat(language)) {
      problems.push(t(`${title}: Formatieren für diese Sprache nicht verfügbar`, `${title}: formatting is not available for this language`));
      continue;
    }
    const version = model.getVersionId();
    try {
      const text = await formatText(language, modelText(model), options);
      if (!model.isDisposed() && model.getVersionId() === version) comparison.applyFormatted(model, text);
    } catch (error) {
      problems.push(`${title}: ${describeFormatError(error as FormatError)}`);
    }
  }
  return problems;
}

export function describeFormatError(error: FormatError): string {
  return error.line === undefined
    ? error.message
    : t(`Zeile ${error.line}, Spalte ${error.column}: ${error.message}`, `Line ${error.line}, column ${error.column}: ${error.message}`);
}

function button(label: string, onClick: () => void, title = ''): HTMLButtonElement {
  const node = element('button', '', label);
  node.title = title;
  if (title) node.setAttribute('aria-label', title);
  node.addEventListener('click', onClick);
  return node;
}
