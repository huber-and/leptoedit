import { parseTree, type Node } from 'jsonc-parser';
import { SOURCE_NAME } from '../languages/detect';

/** How structured lines are shown. */
export interface LogFormat {
  /** Text with fields in braces, see `createLogFormatter`. */
  readonly pattern: string;
  /** Fields that `{rest}` leaves out, separated by commas. */
  readonly hidden: string;
  /** More names for the standard fields, one per line: `message = text, event`. */
  readonly names: string;
}

export const DEFAULT_PATTERN = '{time} {level} [{thread}] {logger}  {message}  {rest}';

export interface FormattedLine {
  /** What is shown for the line. A stack trace adds lines. */
  readonly lines: readonly string[];
  readonly level: string | undefined;
}
export type LogFormatter = (line: string) => FormattedLine | undefined;

/** The names under which programs write the standard fields. Earlier ones win. */
const STANDARD = {
  time: ['time', 'timestamp', '@timestamp', 'ts', 't', 'datetime', 'asctime', 'date'],
  level: ['level', 'lvl', 'severity', 'log.level', 'levelname', 'loglevel'],
  thread: ['thread', 'thread_name', 'threadName', 'process.thread.name'],
  logger: ['logger', 'logger_name', 'loggerName', 'log.logger', 'caller', 'module'],
  message: ['message', 'msg', 'event'],
  stack: ['stack_trace', 'stackTrace', 'stacktrace', 'error.stack_trace', 'error.stack', 'err.stack', 'exception', 'exc_info', 'stack'],
} as const;
type Standard = keyof typeof STANDARD;

type Fields = Map<string, string>;

/**
 * Turns a line in logfmt, JSON or klog into a readable one. Any other line gives undefined and stays as it is.
 *
 * `{time}`, `{level}`, `{thread}`, `{logger}`, `{message}` and `{stack}` stand for the usual names of these fields, any
 * other name for the field itself, and `{rest}` for all fields that are not in the pattern. A word of the pattern whose
 * fields are all missing disappears, brackets included.
 */
export function createLogFormatter({ pattern: given, hidden, names }: LogFormat): LogFormatter {
  const pattern = given.trim() || DEFAULT_PATTERN;
  const aliases = withOwnNames(names);
  const leftOut = new Set(split(hidden));
  // Words and the spaces between them in turn.
  const parts = pattern.split(/(\s+)/);

  return (line) => {
    const source = SOURCE_NAME.exec(line)?.[0] ?? '';
    const fields = parseFields(line.slice(source.length));
    if (!fields) return undefined;
    const find = (name: string) => (Object.hasOwn(aliases, name) ? aliases[name as Standard].find((alias) => fields.has(alias)) : fields.has(name) ? name : undefined);
    if (!(['time', 'level', 'message'] as const).some(find)) return undefined;

    const used = new Set<string>();
    const stackName = find('stack');
    const stack = stackName !== undefined && fields.get(stackName)!.includes('\n') ? fields.get(stackName)!.trimEnd() : '';
    if (stack) used.add(stackName!);
    for (const [, name] of pattern.matchAll(PLACEHOLDER)) {
      const found = find(name!);
      if (found !== undefined) used.add(found);
    }
    const valueOf = (name: string): string => {
      if (name === 'rest') return [...fields].filter(([key]) => !used.has(key) && !leftOut.has(key)).map(([key, value]) => `${key}=${quoted(value)}`).join(' ');
      const found = find(name);
      if (found === undefined || (stack && found === stackName)) return '';
      const value = fields.get(found)!;
      return name === 'time' ? readableTime(value) : name === 'level' ? levelName(value).padEnd(5) : value;
    };

    let text = '';
    let gap = '';
    parts.forEach((part, index) => {
      if (index % 2) {
        // Of the spaces around a word that disappears, the wider ones stay.
        if (part.length > gap.length) gap = part;
        return;
      }
      let filled = false;
      let placeholders = 0;
      const word = part.replace(PLACEHOLDER, (_match, name: string) => {
        placeholders++;
        const value = valueOf(name);
        if (value.trim()) filled = true;
        return value;
      });
      if (word === '' || (placeholders > 0 && !filled)) return;
      text += (text ? gap : '') + word;
      gap = '';
    });
    const level = find('level');
    return {
      lines: `${source}${text.trimEnd()}${stack ? `\n${stack}` : ''}`.replace(/\r/g, '').split('\n'),
      level: level && levelName(fields.get(level)!),
    };
  };
}

const PLACEHOLDER = /\{([^{}\s]+)\}/g;
const split = (text: string) => text.split(',').map((part) => part.trim()).filter(Boolean);

function withOwnNames(names: string): Record<Standard, readonly string[]> {
  const result: Record<Standard, readonly string[]> = { ...STANDARD };
  for (const line of names.split('\n')) {
    const [standard, own] = line.split(/=(.*)/s);
    const name = standard!.trim();
    if (own !== undefined && Object.hasOwn(STANDARD, name)) result[name as Standard] = [...split(own), ...STANDARD[name as Standard]];
  }
  return result;
}

const quoted = (value: string) => (value === '' || /[\s"]/.test(value) ? JSON.stringify(value) : value);

function parseFields(line: string): Fields | undefined {
  if (line.startsWith('{')) return parseJson(line);
  return parseKlog(line) ?? parseLogfmt(line);
}

/** Fields of inner objects get names such as `http.status`. */
function parseJson(line: string): Fields | undefined {
  const text = line.trimEnd();
  if (!text.endsWith('}')) return undefined;
  const errors: Parameters<typeof parseTree>[1] = [];
  // The tree keeps the place of each value, so that long numbers do not lose digits.
  const root = parseTree(text, errors);
  if (errors.length || root?.type !== 'object') return undefined;
  const fields: Fields = new Map();
  const add = (node: Node, prefix: string) => {
    for (const { children } of node.children ?? []) {
      const [key, value] = children!;
      const name = `${prefix}${key!.value}`;
      if (value!.type === 'object' && value!.children?.length) add(value!, `${name}.`);
      else if (value!.type !== 'null') fields.set(name, value!.type === 'string' ? (value!.value as string) : text.slice(value!.offset, value!.offset + value!.length));
    }
  };
  add(root, '');
  return fields;
}

const PAIR = /\s*([^\s="]+)(?:=("(?:[^"\\]|\\.)*"|[^\s"]*))?(?=\s|$)/y;

/** Undefined as soon as something does not fit, so ordinary sentences are left alone. */
function parseLogfmt(line: string): Fields | undefined {
  const text = line.trimEnd();
  if (!/^[^\s="]+=/.test(text)) return undefined;
  const fields: Fields = new Map();
  PAIR.lastIndex = 0;
  while (PAIR.lastIndex < text.length) {
    const match = PAIR.exec(text);
    if (!match) return undefined;
    // A key alone stands for true.
    fields.set(match[1]!, match[2] === undefined ? 'true' : unquote(match[2]));
  }
  return fields.size > 1 ? fields : undefined;
}

function unquote(value: string): string {
  if (!value.startsWith('"')) return value;
  try {
    return JSON.parse(value) as string;
  } catch {
    return value.slice(1, -1);
  }
}

const KLOG = /^([IWEF])(\d\d)(\d\d) (\d\d:\d\d:\d\d\.\d+)\s+(\d+) ([^\s\]]+:\d+)\] (.*)$/;
const KLOG_LEVELS: Record<string, string> = { I: 'INFO', W: 'WARN', E: 'ERROR', F: 'FATAL' };

/** The format of the programs of Kubernetes itself. */
function parseKlog(line: string): Fields | undefined {
  const match = KLOG.exec(line);
  if (!match) return undefined;
  const [, letter, month, day, time, , place, message] = match;
  const fields: Fields = new Map([
    ['time', `${month}-${day} ${time!.slice(0, 12)}`],
    ['level', KLOG_LEVELS[letter!]!],
    ['logger', place!],
  ]);
  const structured = /^("(?:[^"\\]|\\.)*")(?:\s+(.*))?$/.exec(message!);
  const more = structured?.[2] ? parseLogfmt(`${structured[2]} _=`) : undefined;
  if (structured && (more || !structured[2])) {
    fields.set('message', unquote(structured[1]!));
    for (const [key, value] of more ?? []) if (key !== '_') fields.set(fields.has(key) ? `${key}_` : key, value);
  } else fields.set('message', message!);
  return fields;
}

/** In the time zone of the log, with milliseconds. A number counts from 1970 and is shown in UTC. */
function readableTime(value: string): string {
  const iso = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)(?:[.,](\d+))?/.exec(value);
  if (iso) return `${iso[1]} ${iso[2]}.${(iso[3] ?? '').slice(0, 3).padEnd(3, '0')}`;
  if (!/^\d{9,19}(?:\.\d+)?$/.test(value)) return value;
  const digits = value.split('.')[0]!.length;
  const unit = digits > 17 ? 1e-6 : digits > 14 ? 1e-3 : digits > 11 ? 1 : 1000;
  const date = new Date(Number(value) * unit);
  return Number.isNaN(date.getTime()) ? value : date.toISOString().replace('T', ' ').slice(0, 23);
}

/** Pino and Bunyan write numbers. */
const NUMBERED: Record<string, string> = { '10': 'TRACE', '20': 'DEBUG', '30': 'INFO', '40': 'WARN', '50': 'ERROR', '60': 'FATAL' };
const levelName = (value: string) => NUMBERED[value] ?? value.toUpperCase();
