import { t } from '../core/i18n';
import { LEVELS, LogFilterRun, parseQuery, type Level, type LogFilter } from './log-filter';
import type { LogFormatter } from './log-format';
import { monaco } from '../core/monaco-setup';
import { element } from '../ui/statusbar';
import type { DocumentTab } from '../core/tabs';

/** What a filter lets through, or structured lines in a readable form, or both. The tab's own text stays complete and untouched. */
export class FilteredView {
  readonly model: monaco.editor.ITextModel;
  private readonly run: LogFilterRun;
  private consumed = 0;
  private shown = 0;

  constructor(
    private readonly source: monaco.editor.ITextModel,
    filter: LogFilter,
    growing: boolean,
    format?: LogFormatter,
  ) {
    this.run = new LogFilterRun(filter, format);
    this.consume(growing);
    this.model = monaco.editor.createModel(this.run.lines.join('\n'), source.getLanguageId());
    this.shown = this.run.lines.length;
  }

  /** How many lines of the complete text are shown. */
  get count(): number {
    return this.run.kept;
  }

  /** Line number in the complete text. */
  sourceLine(line: number): number {
    return this.run.numbers[line - 1] ?? 1;
  }

  /** The first line that shows the given line of the complete text, or the next one that is shown. */
  lineOf(source: number): number {
    const { numbers } = this.run;
    let from = 0;
    let to = numbers.length;
    while (from < to) {
      const middle = (from + to) >> 1;
      if (numbers[middle]! < source) from = middle + 1;
      else to = middle;
    }
    return Math.min(from + 1, Math.max(1, numbers.length));
  }

  /** Takes over lines that were appended to the source. */
  update(growing: boolean): void {
    this.consume(growing);
    const added = this.run.lines.slice(this.shown);
    if (added.length === 0) return;
    const last = this.model.getLineCount();
    const column = this.model.getLineMaxColumn(last);
    const text = (this.shown > 0 ? '\n' : '') + added.join('\n');
    this.model.applyEdits([{ range: new monaco.Range(last, column, last, column), text }]);
    this.shown = this.run.lines.length;
  }

  private consume(growing: boolean): void {
    const total = this.source.getLineCount();
    // While the file grows, its last line may still be incomplete.
    const end = growing || this.source.getLineLength(total) === 0 ? total - 1 : total;
    for (let line = this.consumed + 1; line <= end; line++) this.run.add(this.source.getLineContent(line));
    this.consumed = Math.max(this.consumed, end);
    this.run.finish();
  }
}

export interface FilterInput {
  query: string;
  level: Level | '';
}

export class FilterBar {
  private readonly query = element('input');
  private readonly level = element('select');
  private readonly count = element('span', 'filter-count');
  private timer = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly handlers: { onChange: (input: FilterInput) => void; onClose: () => void },
  ) {
    this.level.setAttribute('aria-label', 'Level');
    this.level.add(new Option(t('Alle Level', 'All levels'), ''));
    for (const level of LEVELS.slice(1)) this.level.add(new Option(level === 'ERROR' ? t('Nur ERROR', 'Only ERROR') : t(`Ab ${level}`, `${level} and above`), level));
    this.query.placeholder = t('Text oder /regulärer Ausdruck/', 'Text or /regular expression/');
    this.query.setAttribute('aria-label', 'Filter');
    const close = element('button', '', t('Filter ausschalten', 'Turn filter off'));
    close.addEventListener('click', () => handlers.onClose());
    this.level.addEventListener('change', () => this.apply());
    this.query.addEventListener('input', () => {
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.apply(), 250);
    });
    root.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target === this.query) this.apply();
      if (event.key === 'Escape') handlers.onClose();
    });
    root.append(this.level, this.query, this.count, element('span', 'toolbar-space'), close);
  }

  show(tab: DocumentTab): void {
    window.clearTimeout(this.timer);
    const { query, level } = tab.filter!.input;
    this.query.value = query;
    this.level.value = level;
    this.root.hidden = false;
    this.showCount(tab);
  }

  hide(): void {
    window.clearTimeout(this.timer);
    this.root.hidden = true;
  }

  focus(): void {
    this.query.focus();
    this.query.select();
  }

  showCount({ lens, model }: DocumentTab): void {
    const format = (value: number) => value.toLocaleString(t('de-DE', 'en-US'));
    this.count.textContent = lens?.filtered
      ? t(`${format(lens.view.count)} von ${format(model.getLineCount())} Zeilen`, `${format(lens.view.count)} of ${format(model.getLineCount())} lines`)
      : '';
  }

  private apply(): void {
    window.clearTimeout(this.timer);
    this.handlers.onChange({ query: this.query.value, level: this.level.value as Level | '' });
  }
}

/** Undefined when nothing is filtered. Throws a SyntaxError for a broken regular expression. */
export function toLogFilter({ query, level }: FilterInput): LogFilter | undefined {
  const matches = parseQuery(query);
  return matches || level ? { matches, minLevel: level || undefined } : undefined;
}
