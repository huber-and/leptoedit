import { t } from '../core/i18n';
import { readText } from '@tauri-apps/plugin-clipboard-manager';
import { detectLanguage, type LanguageId } from '../languages/detect';
import { hexDump } from '../hex/hex-document';
import { canFormat, FormatError, formatText, type FormatOptions } from '../format/format';
import { modelText, monaco, replaceText } from '../core/monaco-setup';
import { copyBlock, type LineBlock } from './copy-change';
import { element } from '../ui/statusbar';
import type { FileTab } from '../core/tabs';

/**
 * One side of a comparison. A tab lends its model. Any other origin, such as the clipboard or a
 * Kubernetes object, hands over a model that lives and dies with the comparison.
 */
export interface CompareSource {
  readonly title: string;
  readonly model: monaco.editor.ITextModel;
  readonly ownedByComparison: boolean;
  readonly readOnly?: boolean;
  /** Changes stay in the tab, because writing to a cluster is a step of its own. */
  readonly inCluster?: boolean;
}

/** Larger files give dumps beyond what Monaco compares. */
export const MAX_HEX_COMPARE_BYTES = 10 * 1024 * 1024;

/** A dump of the bytes. It is a snapshot, so neither side can be edited. */
export function hexSource(title: string, bytes: Uint8Array): CompareSource {
  return { title, model: monaco.editor.createModel(hexDump(bytes), 'plaintext'), ownedByComparison: true, readOnly: true };
}

export function tabSource(tab: FileTab & { kind: 'document' }, readOnly: boolean): CompareSource {
  return { title: tab.title, model: tab.model, ownedByComparison: false, readOnly, inCluster: tab.origin !== undefined };
}

/** A text made for the comparison. Changes to it would lead nowhere. */
export function snapshotSource(title: string, text: string): CompareSource {
  return { title, model: monaco.editor.createModel(text, 'yaml'), ownedByComparison: true, readOnly: true };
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

  get canFormat(): boolean {
    return !(this.left.readOnly && this.right.readOnly);
  }

  get canSave(): boolean {
    return this.sources.some(({ ownedByComparison, readOnly, inCluster }) => !ownedByComparison && !readOnly && !inCluster);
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

type Side = 'left' | 'right';

/** The dialog that shows a comparison. The page behind it stays visible but cannot be used. */
export class CompareDialog {
  readonly editor: monaco.editor.IStandaloneDiffEditor;
  private comparison?: Comparison;
  private readonly titles = element('h2', 'compare-titles');
  private readonly layoutButton = element('button');
  private readonly formatButton: HTMLButtonElement;
  private readonly saveButton: HTMLButtonElement;
  private readonly copyButtons: Record<Side, HTMLButtonElement>;
  private readonly trim = element('input');
  private readonly marks: Record<Side, monaco.editor.IEditorDecorationsCollection>;
  private sideBySide = true;
  private atFirstDifference = false;
  /** The side the user worked in last. */
  focusedSide: Side = 'right';

  constructor(
    private readonly dialog: HTMLDialogElement,
    toolbar: HTMLElement,
    container: HTMLElement,
    options: monaco.editor.IDiffEditorConstructionOptions,
    handlers: {
      onCount: (count: number | undefined) => void;
      onFormat: () => void;
      onSave: () => void;
      onClose: () => void;
      onHint: (text: string) => void;
    },
  ) {
    this.editor = monaco.editor.createDiffEditor(container, {
      ...options,
      originalEditable: true,
      useInlineViewWhenSpaceIsLimited: false,
      glyphMargin: true,
      // Monaco only copies from left to right. Arrows on both sides replace its own one.
      renderMarginRevertIcon: false,
      renderGutterMenu: false,
    });
    this.marks = {
      left: this.editor.getOriginalEditor().createDecorationsCollection(),
      right: this.editor.getModifiedEditor().createDecorationsCollection(),
    };
    for (const side of ['left', 'right'] as const) {
      this.sideEditor(side).onDidFocusEditorWidget(() => (this.focusedSide = side));
      this.sideEditor(side).onMouseDown(({ target, event }) => {
        if (!event.leftButton || target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) return;
        const change = this.changeAt(side, target.position.lineNumber);
        if (change) this.copy(side, change);
      });
    }
    this.editor.onDidUpdateDiff(() => {
      handlers.onCount(this.editor.getLineChanges()?.length);
      this.markChanges();
    });

    this.trim.type = 'checkbox';
    this.trim.addEventListener('change', () => this.setIgnoreTrim(this.trim.checked));
    const trimLabel = element('label', '', t('Leerraum am Zeilenrand ignorieren', 'Ignore leading and trailing whitespace'));
    trimLabel.prepend(this.trim);

    const copyCurrent = (from: Side) => () => {
      const focused = this.focusedSide;
      const change = this.changeAt(focused, this.sideEditor(focused).getPosition()?.lineNumber ?? 1);
      if (change) this.copy(from, change);
      else if (this.editor.getLineChanges()?.length) {
        this.go('next');
        handlers.onHint(t('Der Cursor stand in keinem Unterschied und ist jetzt beim nächsten.', 'The cursor was not in a difference and is now at the next one.'));
      }
    };
    this.copyButtons = {
      right: button(t('← Nach links', '← To the left'), copyCurrent('right'), t('Diesen Unterschied von rechts nach links kopieren', 'Copy this difference from right to left')),
      left: button(t('Nach rechts →', 'To the right →'), copyCurrent('left'), t('Diesen Unterschied von links nach rechts kopieren', 'Copy this difference from left to right')),
    };
    this.formatButton = button(t('Beide Seiten formatieren', 'Format both sides'), handlers.onFormat);
    this.saveButton = button(t('Sichern', 'Save'), handlers.onSave, t('Geänderte Dateien beider Seiten sichern', 'Save the changed files of both sides'));
    this.layoutButton.addEventListener('click', () => this.toggleLayout());
    // Keeps the focus on the side the user is working in.
    toolbar.addEventListener('mousedown', (event) => {
      if ((event.target as Element).closest('button')) event.preventDefault();
    });
    toolbar.append(
      this.titles,
      button('×', handlers.onClose, t('Vergleich schließen (Esc)', 'Close comparison (Esc)')),
      element('span', 'compare-break'),
      trimLabel,
      element('span', 'toolbar-space'),
      this.layoutButton,
      this.formatButton,
      button('↑', () => this.go('previous'), t('Vorheriger Unterschied', 'Previous difference')),
      button('↓', () => this.go('next'), t('Nächster Unterschied', 'Next difference')),
      this.copyButtons.right,
      this.copyButtons.left,
      this.saveButton,
    );
    // The editors use the key first, for example to close their search.
    dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      handlers.onClose();
    });
  }

  show(comparison: Comparison): void {
    const { left, right } = comparison;
    this.comparison = comparison;
    this.titles.textContent = `${left.title} ↔ ${right.title}`;
    this.titles.title = this.titles.textContent;
    this.editor.updateOptions({ readOnly: right.readOnly ?? false, originalEditable: !left.readOnly });
    this.formatButton.disabled = !comparison.canFormat;
    // Only a tab can be saved, and only if the comparison may change it.
    this.saveButton.disabled = !comparison.canSave;
    this.copyButtons.right.disabled = left.readOnly ?? false;
    this.copyButtons.left.disabled = right.readOnly ?? false;
    // Not modal for the browser: Monaco and the native questions need to work above it.
    this.dialog.show();
    this.atFirstDifference = false;
    this.editor.setModel({ original: left.model, modified: right.model });
    this.focusedSide = 'right';
    this.focus();
  }

  hide(): void {
    this.editor.setModel(null);
    this.comparison = undefined;
    this.dialog.close();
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
    this.editor.updateOptions({ renderSideBySide: sideBySide });
    this.layoutButton.textContent = sideBySide ? t('Inline anzeigen', 'Show inline') : t('Nebeneinander anzeigen', 'Show side by side');
  }

  go(direction: 'next' | 'previous'): void {
    this.editor.goToDiff(direction);
  }

  focus(): void {
    this.sideEditor(this.focusedSide).focus();
  }

  sideEditor(side: Side): monaco.editor.ICodeEditor {
    return side === 'left' ? this.editor.getOriginalEditor() : this.editor.getModifiedEditor();
  }

  private changeAt(side: Side, line: number): monaco.editor.ILineChange | undefined {
    return this.editor.getLineChanges()?.find((change) => {
      const { start, count } = blockOf(change, side);
      // Lines that only the other side has are marked at the line before them.
      return count === 0 ? line === Math.max(1, start) : line >= start && line < start + count;
    });
  }

  private copy(from: Side, change: monaco.editor.ILineChange): void {
    const to = from === 'left' ? 'right' : 'left';
    if (this.comparison?.[to].readOnly) return;
    const target = this.sideEditor(to);
    const edit = copyBlock(this.comparison![from].model, blockOf(change, from), this.comparison![to].model, blockOf(change, to));
    target.pushUndoStop();
    target.executeEdits('compare', [edit]);
    target.pushUndoStop();
    // Undo then acts on the changed side. A click on an arrow first gives the focus to its own side.
    window.setTimeout(() => target.focus());
  }

  private markChanges(): void {
    const changes = this.editor.getLineChanges() ?? [];
    for (const side of ['left', 'right'] as const) {
      const to = side === 'left' ? 'right' : 'left';
      const hover = side === 'left' ? t('Nach rechts kopieren', 'Copy to the right') : t('Nach links kopieren', 'Copy to the left');
      this.marks[side].set(
        this.comparison?.[to].readOnly ? [] : changes.map((change) => {
          const line = Math.max(1, blockOf(change, side).start);
          return {
            range: new monaco.Range(line, 1, line, 1),
            options: {
              glyphMarginClassName: `copy-arrow codicon codicon-arrow-${to}`,
              glyphMarginHoverMessage: { value: hover },
            },
          };
        }),
      );
    }
    if (this.atFirstDifference || !this.comparison || !changes[0]) return;
    this.atFirstDifference = true;
    const modified = this.editor.getModifiedEditor();
    const lineNumber = Math.max(1, blockOf(changes[0], 'right').start);
    modified.setPosition({ lineNumber, column: 1 });
    modified.revealLineInCenterIfOutsideViewport(lineNumber);
  }
}

/** Monaco marks a side without lines by the end line 0. */
function blockOf(change: monaco.editor.ILineChange, side: Side): LineBlock {
  const [start, end] =
    side === 'left'
      ? [change.originalStartLineNumber, change.originalEndLineNumber]
      : [change.modifiedStartLineNumber, change.modifiedEndLineNumber];
  return { start, count: end === 0 ? 0 : end - start + 1 };
}

/** Formats each side on its own. A side that fails stays untouched and is reported. */
export async function formatBothSides(comparison: Comparison, options: FormatOptions): Promise<string[]> {
  const problems: string[] = [];
  for (const { title, model, readOnly } of comparison.sources) {
    if (readOnly) continue;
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
