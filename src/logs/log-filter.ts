import { startsLogEntry } from '../languages/detect';
import type { FormattedLine, LogFormatter } from './log-format';

export const LEVELS = ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR'] as const;
export type Level = (typeof LEVELS)[number];

export interface LogFilter {
  /** Entries below this level are hidden, and so are entries without one. */
  readonly minLevel: Level | undefined;
  readonly matches: ((line: string) => boolean) | undefined;
  /** Looks at the first line of an entry: whether its time is in the range. */
  readonly inTime?: ((line: string) => boolean) | undefined;
}

const SEVERITY: Record<string, number> = {
  TRACE: 0, VERBOSE: 0, FINEST: 0, FINER: 0,
  DEBUG: 1, FINE: 1, CONFIG: 1,
  INFO: 2, NOTICE: 2,
  WARN: 3, WARNING: 3,
  ERROR: 4, ERR: 4, SEVERE: 4, CRITICAL: 4, FATAL: 4,
  // Java translates its level names.
  FEINSTEN: 0, FEINER: 0, FEIN: 1, KONFIGURATION: 1, INFORMATION: 2, WARNUNG: 3, SCHWERWIEGEND: 4,
};
const LEVEL_WORD = new RegExp(`\\b(${Object.keys(SEVERITY).join('|')})\\b`);
const LEVEL_FIELD = /["']?\b(?:level|severity|lvl)["']?\s*[:=]\s*["']?(\w+)/i;

/** A field such as `"level":"warn"` wins over a word somewhere in the message. */
export function severityOf(line: string): number | undefined {
  const klog = /^(?:\S+ │ )?([IWEF])\d{4} \d\d:/.exec(line)?.[1];
  if (klog) return 'IWEF'.indexOf(klog) === 0 ? 2 : klog === 'W' ? 3 : 4;
  const name = LEVEL_FIELD.exec(line)?.[1] ?? LEVEL_WORD.exec(line.slice(0, 300))?.[1];
  return name === undefined ? undefined : SEVERITY[name.toUpperCase()];
}

/**
 * Feeds on lines and keeps whole entries: a stack trace stays with the line that logged it.
 * The last entry stays open until more lines or `finish` decide about it.
 */
export class LogFilterRun {
  readonly lines: string[] = [];
  /** Line numbers in the source, one per kept line. */
  readonly numbers: number[] = [];
  /** How many lines of the source are kept. */
  kept = 0;
  private entry: Array<{ line: string; formatted: FormattedLine | undefined }> = [];
  private entryNumber = 1;
  private nextNumber = 1;
  private sawStart = false;
  private lastKept = false;

  constructor(
    private readonly filter: LogFilter,
    /** Shows structured lines in a readable form. One line can become several. */
    private readonly format?: LogFormatter,
  ) {}

  add(line: string): void {
    const formatted = this.format?.(line);
    const starts = formatted !== undefined || startsLogEntry(line);
    this.sawStart ||= starts;
    // Without any recognisable entry start, every line that is not indented counts as one.
    const continues = this.sawStart ? !starts : /^(?:\s|Caused by:|Suppressed:)/.test(line);
    if (!continues) this.finish();
    else if (this.entry.length === 0 && this.nextNumber > 1) {
      // `finish` already decided about this entry, so a late line shares its fate.
      if (this.lastKept) this.keep(line, formatted, this.nextNumber);
      this.entryNumber = ++this.nextNumber;
      return;
    }
    this.entry.push({ line, formatted });
    this.nextNumber++;
  }

  finish(): void {
    if (this.entry.length === 0) return;
    this.lastKept = this.keeps(this.entry);
    if (this.lastKept) {
      this.entry.forEach(({ line, formatted }, index) => this.keep(line, formatted, this.entryNumber + index));
    }
    this.entry = [];
    this.entryNumber = this.nextNumber;
  }

  private keep(line: string, formatted: FormattedLine | undefined, number: number): void {
    this.kept++;
    for (const shown of formatted?.lines ?? [line]) {
      this.lines.push(shown);
      this.numbers.push(number);
    }
  }

  /** Looks at what is in the file and at what is shown. */
  private keeps(entry: LogFilterRun['entry']): boolean {
    const { minLevel, matches, inTime } = this.filter;
    if (inTime && !inTime(entry[0]!.line)) return false;
    if (minLevel && (severityOf(entry[0]!.formatted?.level ?? entry[0]!.line) ?? -1) < LEVELS.indexOf(minLevel)) return false;
    return !matches || entry.some(({ line, formatted }) => matches(line) || formatted?.lines.some(matches));
  }
}

/** Plain text ignores case. `/…/` is a regular expression, `/…/i` one that ignores case. */
export function parseQuery(query: string): LogFilter['matches'] {
  const regex = /^\/(.+)\/(i?)$/.exec(query);
  if (regex) {
    const pattern = new RegExp(regex[1]!, regex[2]);
    return (line) => pattern.test(line);
  }
  const needle = query.toLowerCase();
  return needle ? (line) => line.toLowerCase().includes(needle) : undefined;
}
