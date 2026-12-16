/** How far a log has been read. Several lines can carry the same time. */
export interface LogPosition {
  readonly time: string;
  readonly count: number;
}

const TIME = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d:\d\d) ?/;
/** Colours and other orders to a terminal. */
// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

/**
 * Takes the times from the lines that kubectl puts them in front of. They tell where to go on after a pause: the
 * server only knows whole seconds, so what was already read of that second is left out here.
 */
export class PodLogReader {
  private last: { key: string; time: string; count: number } | undefined;
  private skip: { key: string; count: number } | undefined;

  constructor(position?: LogPosition) {
    const start = position && parseTime(position.time);
    if (!start) return;
    this.last = { ...start, time: position.time, count: position.count };
    this.skip = { key: start.key, count: position.count };
  }

  get position(): LogPosition | undefined {
    return this.last && { time: this.last.time, count: this.last.count };
  }

  /** Expects complete lines and returns those that are new. */
  read(text: string): string {
    if (text === '') return '';
    const lines = (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');
    let result = '';
    for (const line of lines) {
      const parsed = parseTime(line);
      if (parsed && this.wasRead(parsed.key)) continue;
      if (parsed) this.advance(parsed.key, line.slice(0, parsed.length).trimEnd());
      result += `${line.slice(parsed?.length ?? 0).replace(/\r$/, '').replace(ESCAPES, '')}\n`;
    }
    return result;
  }

  private wasRead(key: string): boolean {
    if (!this.skip) return false;
    if (key < this.skip.key) return true;
    if (key === this.skip.key && this.skip.count > 0) {
      this.skip.count--;
      return true;
    }
    this.skip = undefined;
    return false;
  }

  private advance(key: string, time: string): void {
    // The two outputs of a container can overtake each other a little.
    if (this.last && key < this.last.key) return;
    this.last = { key, time, count: key === this.last?.key ? this.last.count + 1 : 1 };
  }
}

/** A key that sorts by time, whatever the time zone and the number of digits. */
function parseTime(text: string): { key: string; length: number } | undefined {
  const match = TIME.exec(text);
  if (!match) return undefined;
  const seconds = Date.parse(`${match[1]}${match[3]}`) / 1000;
  return { key: `${String(seconds).padStart(12, '0')}.${(match[2] ?? '').padEnd(9, '0')}`, length: match[0].length };
}
