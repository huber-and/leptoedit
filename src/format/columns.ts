import { t } from '../core/i18n';
import { monaco } from '../core/monaco-setup';
import type { DocumentTab } from '../core/tabs';
import { fieldsOf, guessDelimiter, type Delimiter } from '../languages/csv';

declare module '../core/tabs' {
  interface DocumentParts {
    /** The columns of a CSV or TSV file are shown aligned. */
    columns?: ColumnAlignment;
  }
}

const MAX_LINES = 20_000;
const MAX_WIDTH = 60;

/**
 * Pads each field with spaces that are only shown, not part of the text, so the columns line up. The text stays
 * editable, and copying takes the text without the spaces.
 */
export class ColumnAlignment {
  private ids: string[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners: monaco.IDisposable[];
  /** Only the first lines are aligned in a long text. */
  partial = false;

  constructor(
    private readonly model: monaco.editor.ITextModel,
    onLanguageChange: () => void,
  ) {
    this.listeners = [
      model.onDidChangeContent(() => {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.update(), 300);
      }),
      model.onDidChangeLanguage(onLanguageChange),
    ];
    this.update();
  }

  private update(): void {
    const count = Math.min(this.model.getLineCount(), MAX_LINES);
    this.partial = this.model.getLineCount() > MAX_LINES;
    const lines = Array.from({ length: count }, (_, index) => this.model.getLineContent(index + 1));
    const delimiter: Delimiter = this.model.getLanguageId() === 'tsv' ? '\t' : guessDelimiter(lines);
    const rows = lines.map(() => [] as Array<{ column: number; end: number; width: number }>);
    const widths: number[] = [];
    let quoted = false;
    let column = 0;
    lines.forEach((line, index) => {
      const result = fieldsOf(line, delimiter, quoted);
      if (!quoted) column = 0;
      result.fields.forEach(({ start, end }, field) => {
        if (field > 0) column++;
        const width = Math.min(end - start, MAX_WIDTH);
        widths[column] = Math.max(widths[column] ?? 0, width);
        // The last field of a line has nothing after it to line up.
        if (field < result.fields.length - 1) rows[index]!.push({ column, end, width: end - start });
      });
      quoted = result.quoted;
    });
    const decorations: monaco.editor.IModelDeltaDecoration[] = [];
    rows.forEach((fields, index) => {
      for (const { column, end, width } of fields) {
        const padding = widths[column]! - width;
        if (padding <= 0) continue;
        decorations.push({
          range: new monaco.Range(index + 1, end + 1, index + 1, end + 1),
          options: { after: { content: ' '.repeat(padding) }, showIfCollapsed: true },
        });
      }
    });
    this.ids = this.model.deltaDecorations(this.ids, decorations);
  }

  dispose(): void {
    clearTimeout(this.timer);
    for (const listener of this.listeners) listener.dispose();
    if (!this.model.isDisposed()) this.ids = this.model.deltaDecorations(this.ids, []);
  }
}

/** Switches the aligned columns of a CSV or TSV tab on or off, and says so when only a part is aligned. */
export function toggleColumns(tab: DocumentTab, info: (text: string) => void): void {
  if (tab.columns) {
    tab.columns.dispose();
    tab.columns = undefined;
    return;
  }
  const alignment = new ColumnAlignment(tab.model, () => {
    alignment.dispose();
    if (tab.columns === alignment) tab.columns = undefined;
  });
  tab.columns = alignment;
  if (alignment.partial) {
    info(t(`Ausgerichtet sind die ersten ${MAX_LINES.toLocaleString('de')} Zeilen.`, `The first ${MAX_LINES.toLocaleString('en')} lines are aligned.`));
  }
}
