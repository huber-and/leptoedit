import { startsLogEntry } from '../languages/detect';

/** How far a log has been read. Several lines can carry the same time. */
export interface LogPosition {
  readonly time: string;
  readonly count: number;
  /** For several containers in one log: how far each has been read. `time` is then the latest of them. */
  readonly sources?: Readonly<Record<string, LogPosition>>;
}

export interface LogReader {
  readonly position: LogPosition | undefined;
  /** How many lines with a time were new. */
  readonly timed: number;
  read(text: string): string;
}

const TIME = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d:\d\d) ?/;
/** Colours and other orders to a terminal. */
// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

/**
 * Takes the times from the lines that kubectl puts them in front of. They tell where to go on after a pause: the
 * server only knows whole seconds, so what was already read of that second is left out here.
 */
export class PodLogReader implements LogReader {
  timed = 0;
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
    let result = '';
    for (const line of linesOf(text)) {
      const added = this.take(line);
      if (added) result += `${added.text}\n`;
    }
    return result;
  }

  /** One line without its time, or undefined if it was read before. The key sorts by time. */
  take(line: string): { text: string; key: string | undefined } | undefined {
    const parsed = parseTime(line);
    if (parsed && this.wasRead(parsed.key)) return undefined;
    if (parsed) {
      this.timed++;
      this.advance(parsed.key, line.slice(0, parsed.length).trimEnd());
    }
    return { text: line.slice(parsed?.length ?? 0).replace(/\r$/, '').replace(ESCAPES, ''), key: parsed?.key };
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

const SOURCE = /^\[pod\/([^/\]]+)\/([^\]]+)\] /;

/** The name of a source stands in front of each entry, see `startsLogEntry`. */
export const SOURCE_MARK = ' │ ';

interface Line {
  readonly source: string;
  readonly text: string;
  readonly key: string;
  readonly starts: boolean;
}

/**
 * Merges the logs of all pods of a deployment by time. Each entry begins with the part of the pod's name that
 * tells it from the others. A stack trace stays in one piece, without the name in front, so it looks as usual.
 */
export class GroupLogReader implements LogReader {
  private readonly sources = new Map<string, { reader: PodLogReader; key: string; sawStart: boolean }>();
  private lastSource = '';

  constructor(
    private readonly workload: string,
    /** Pods have more than one container, so the name of the container is shown as well. */
    private readonly showContainer: boolean,
    position?: LogPosition,
  ) {
    for (const [source, start] of Object.entries(position?.sources ?? {})) this.add(source, start);
  }

  get timed(): number {
    return [...this.sources.values()].reduce((sum, { reader }) => sum + reader.timed, 0);
  }

  get position(): LogPosition | undefined {
    const sources: Record<string, LogPosition> = {};
    let latest: { key: string; time: string } | undefined;
    for (const [source, { reader }] of this.sources) {
      const { position } = reader;
      if (!position) continue;
      sources[source] = position;
      const { key } = parseTime(position.time)!;
      if (!latest || key > latest.key) latest = { key, time: position.time };
    }
    return latest && { time: latest.time, count: 0, sources };
  }

  read(text: string): string {
    const lines: Line[] = [];
    for (const raw of linesOf(text)) {
      const match = SOURCE.exec(raw);
      if (!match) {
        // A note of the cluster stays where it came.
        lines.push({ source: '', text: raw, key: lines.at(-1)?.key ?? '', starts: false });
        continue;
      }
      const source = `${match[1]}/${match[2]}`;
      const state = this.sources.get(source) ?? this.add(source);
      const line = state.reader.take(raw.slice(match[0].length));
      if (!line) continue;
      const recognised = startsLogEntry(line.text);
      state.sawStart ||= recognised;
      // The same rule as in the filter.
      const starts = state.sawStart ? recognised : !/^(?:\s|Caused by:|Suppressed:)/.test(line.text);
      // The rest of an entry takes the time of its first line, so nothing gets in between.
      if (starts || state.key === '') state.key = line.key ?? state.key;
      lines.push({ source, text: line.text, key: state.key, starts });
    }
    lines.sort((a, b) => compare(a.key, b.key) || (a.source && b.source ? compare(a.source, b.source) : 0));
    let result = '';
    for (const line of lines) {
      const named = line.source !== '' && (line.starts || line.source !== this.lastSource);
      result += `${named ? `${this.shortName(line.source)}${SOURCE_MARK}` : ''}${line.text}\n`;
      this.lastSource = line.source;
    }
    return result;
  }

  private add(source: string, position?: LogPosition) {
    const state = { reader: new PodLogReader(position), key: '', sawStart: false };
    this.sources.set(source, state);
    return state;
  }

  private shortName(source: string): string {
    const [pod, container] = source.split('/') as [string, string];
    const short = pod.startsWith(`${this.workload}-`) ? pod.slice(this.workload.length + 1) : pod;
    return this.showContainer ? `${short}/${container}` : short;
  }
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function linesOf(text: string): string[] {
  if (text === '') return [];
  return (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');
}

/**
 * From when on the server has to send lines again. Several containers are not equally far, and their clocks may
 * differ, so it starts a little earlier. What was read already is left out by the reader.
 */
export function sinceOf(position: LogPosition): string {
  if (!position.sources) return position.time;
  return new Date(Date.parse(position.time.replace(/\.\d+/, '')) - 60_000).toISOString();
}

/** A key that sorts by time, whatever the time zone and the number of digits. */
function parseTime(text: string): { key: string; length: number } | undefined {
  const match = TIME.exec(text);
  if (!match) return undefined;
  const seconds = Date.parse(`${match[1]}${match[3]}`) / 1000;
  return { key: `${String(seconds).padStart(12, '0')}.${(match[2] ?? '').padEnd(9, '0')}`, length: match[0].length };
}
