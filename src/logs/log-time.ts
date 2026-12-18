import { t } from '../core/i18n';
import { SOURCE_NAME } from '../languages/detect';

/** A time as a log writes it. Parts it leaves out stay undefined. */
export interface Stamp {
  readonly year?: number;
  readonly month?: number;
  readonly day?: number;
  /** Milliseconds since midnight. */
  readonly ms: number;
  /** Minutes east of UTC, when the log says so. */
  readonly offset?: number;
}

/** One end of a time range: a time as the log writes it, or a moment counted back from now. */
export type Bound = { readonly stamp: Stamp; readonly last: number } | { readonly instant: number };

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

const CLOCK = String.raw`(\d\d):(\d\d)(?::(\d\d)(?:[.,](\d{1,9}))?)?`;
const ZONE = String.raw`\s?(Z|[+-]\d\d:?\d\d)?`;

const ms = (h: string, m: string, s = '0', fraction = '') => ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(fraction.slice(0, 3).padEnd(3, '0'));
const offsetOf = (zone: string | undefined) => {
  if (!zone) return undefined;
  if (zone === 'Z') return 0;
  const [, sign, h, m] = /([+-])(\d\d):?(\d\d)/.exec(zone)!;
  return (sign === '-' ? -1 : 1) * (Number(h) * 60 + Number(m));
};

/** The ways a time stands at the start of a line, from the most to the least complete. */
const AT_START: Array<[RegExp, (match: string[]) => Stamp]> = [
  // 2026-12-17T10:15:30.123Z, 2026-12-17 10:15:30,123, 2026/12/17 10:15
  [new RegExp(String.raw`^\[?(\d{4})[-/.](\d\d)[-/.](\d\d)[T ]${CLOCK}${ZONE}`), ([, y, mo, d, h, m, s, f, z]) => ({ year: +y!, month: +mo!, day: +d!, ms: ms(h!, m!, s, f), offset: offsetOf(z) })],
  // 17-Dec-2026 10:15:30.123 (Tomcat)
  [new RegExp(String.raw`^\[?(\d\d)-([A-Za-z]{3})-(\d{4}) ${CLOCK}`), ([, d, mo, y, h, m, s, f]) => ({ year: +y!, month: month(mo!), day: +d!, ms: ms(h!, m!, s, f) })],
  // 17.12.2026 10:15:30
  [new RegExp(String.raw`^\[?(\d\d)\.(\d\d)\.(\d{4}) ${CLOCK}`), ([, d, mo, y, h, m, s, f]) => ({ year: +y!, month: +mo!, day: +d!, ms: ms(h!, m!, s, f) })],
  // Dec 17 10:15:30 (syslog)
  [new RegExp(String.raw`^([A-Z][a-z]{2}) +(\d{1,2}) ${CLOCK}`), ([, mo, d, h, m, s, f]) => ({ month: month(mo!), day: +d!, ms: ms(h!, m!, s, f) })],
  // I1217 10:15:30.123456 (klog)
  [new RegExp(String.raw`^[IWEF](\d\d)(\d\d) ${CLOCK}`), ([, mo, d, h, m, s, f]) => ({ month: +mo!, day: +d!, ms: ms(h!, m!, s, f) })],
  // 10:15:30.123
  [new RegExp(String.raw`^\[?${CLOCK}`), ([, h, m, s, f]) => ({ ms: ms(h!, m!, s, f) })],
];

/** 1.2.3.4 - - [17/Dec/2026:10:15:30 +0100] (access logs) */
const ACCESS = /^\S+ \S+ \S+ \[(\d\d)\/([A-Za-z]{3})\/(\d{4}):(\d\d):(\d\d):(\d\d) ([+-]\d{4})\]/;
/** The time field of logfmt and JSON. */
const FIELD = /(?:^|[\s{,])"?(?:@timestamp|timestamp|time|ts|t|datetime|asctime|date)"?\s*[:=]\s*(?:"([^"]+)"|([^\s,}]+))/;

/** Where a line says when it was written. Undefined for a line without a time. */
export function stampOf(text: string): Stamp | undefined {
  const line = text.replace(SOURCE_NAME, '');
  for (const [pattern, read] of AT_START) {
    const match = pattern.exec(line);
    if (match) return read(match as string[]);
  }
  const access = ACCESS.exec(line);
  if (access) {
    const [, d, mo, y, h, m, s, z] = access;
    return { year: +y!, month: month(mo!), day: +d!, ms: ms(h!, m!, s), offset: offsetOf(z) };
  }
  const found = FIELD.exec(line.slice(0, 2000));
  const field = found?.[1] ?? found?.[2];
  if (field === undefined) return undefined;
  if (/^\d{9,19}(?:\.\d+)?$/.test(field)) return fromInstant(epoch(field), 0);
  const [pattern, read] = AT_START[0]!;
  const match = pattern.exec(field);
  return match ? read(match as string[]) : undefined;
}

/** A number counts from 1970, in seconds, milli-, micro- or nanoseconds. */
function epoch(value: string): number {
  const digits = value.split('.')[0]!.length;
  return Number(value) * (digits > 17 ? 1e-6 : digits > 14 ? 1e-3 : digits > 11 ? 1 : 1000);
}

function fromInstant(instant: number, offset: number | undefined): Stamp {
  const date = new Date(instant + (offset ?? -new Date(instant).getTimezoneOffset()) * 60_000);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    ms: date.getTime() % 86_400_000,
    offset,
  };
}

/** The moment a stamp means. What the log leaves out is taken from today and from the local time zone. */
function instantOf(stamp: Stamp, now: Date): number {
  const year = stamp.year ?? now.getFullYear();
  const month = (stamp.month ?? now.getMonth() + 1) - 1;
  const day = stamp.day ?? now.getDate();
  if (stamp.offset === undefined) return new Date(year, month, day).getTime() + stamp.ms;
  return Date.UTC(year, month, day) + stamp.ms - stamp.offset * 60_000;
}

/**
 * Compares two times as they are written. Only what both of them say counts: a time without a date fits every day.
 * Time zones are left aside, so both should come from the same log.
 */
function compareStamps(a: Stamp, b: Stamp): number {
  for (const part of ['year', 'month', 'day'] as const) {
    const [x, y] = [a[part], b[part]];
    if (x === undefined || y === undefined) {
      if (part !== 'year') break;
      continue;
    }
    if (x !== y) return x - y;
  }
  return a.ms - b.ms;
}

const DAY = 86_400_000;

/**
 * Reads what was typed for one end of the range. Empty text gives undefined, text that is no time throws.
 * `-15m`, `-2h`, `-1d` and `-30s` count back from now. A time of day fits every day, and a time without seconds
 * reaches up to the end of its minute, a date alone to the end of its day.
 */
export function parseBound(text: string, now = new Date()): Bound | undefined {
  const value = text.trim();
  if (!value) return undefined;
  const back = /^-\s*(\d+(?:[.,]\d+)?)\s*(s|m|min|h|d)$/i.exec(value);
  if (back) {
    const unit = { s: 1000, m: 60_000, min: 60_000, h: 3_600_000, d: DAY }[back[2]!.toLowerCase() as 's']!;
    return { instant: now.getTime() - Number(back[1]!.replace(',', '.')) * unit };
  }
  const clock = String.raw`(?:[T ](\d\d?):(\d\d)(?::(\d\d)(?:[.,](\d{1,3}))?)?)?`;
  const iso = new RegExp(String.raw`^(\d{4})-(\d\d?)-(\d\d?)${clock}$`).exec(value);
  const german = new RegExp(String.raw`^(\d\d?)\.(\d\d?)\.(\d{4})${clock}$`).exec(value);
  const time = /^(\d\d?):(\d\d)(?::(\d\d)(?:[.,](\d{1,3}))?)?$/.exec(value);
  let date: Pick<Stamp, 'year' | 'month' | 'day'> = {};
  let parts: Array<string | undefined>;
  if (iso) [date, parts] = [{ year: +iso[1]!, month: +iso[2]!, day: +iso[3]! }, iso.slice(4)];
  else if (german) [date, parts] = [{ year: +german[3]!, month: +german[2]!, day: +german[1]! }, german.slice(4)];
  else if (time) parts = time.slice(1);
  else throw new Error(t(`„${value}“ ist keine Zeit. Möglich sind etwa 10:15, 2026-12-17 10:15 oder -15m.`, `"${value}" is not a time. Try 10:15, 2026-12-17 10:15 or -15m.`));
  const [h, m, s, f] = parts;
  if ((h !== undefined && (+h > 23 || +m! > 59 || +(s ?? 0) > 59)) || (date.month !== undefined && (date.month < 1 || date.month > 12 || date.day! < 1 || date.day! > 31))) {
    throw new Error(t(`„${value}“ ist keine gültige Zeit.`, `"${value}" is not a valid time.`));
  }
  const last = h === undefined ? DAY : f !== undefined ? 1 : s !== undefined ? 1000 : 60_000;
  return { stamp: { ...date, ms: h === undefined ? 0 : ms(h, m!, s, f) }, last };
}

/** Whether a line lies in the range. A line without a time does not. */
export function timeRange(from: Bound | undefined, to: Bound | undefined, now = new Date()): ((line: string) => boolean) | undefined {
  if (!from && !to) return undefined;
  return (line) => {
    const stamp = stampOf(line);
    if (!stamp) return false;
    if (from && ('instant' in from ? instantOf(stamp, now) < from.instant : compareStamps(stamp, from.stamp) < 0)) return false;
    if (to && ('instant' in to ? instantOf(stamp, now) > to.instant : compareStamps(stamp, { ...to.stamp, ms: to.stamp.ms + to.last - 1 }) > 0)) return false;
    return true;
  };
}

/** How a stamp is typed into the filter, down to the millisecond. */
export function boundText(stamp: Stamp): string {
  const pad = (value: number, width = 2) => String(value).padStart(width, '0');
  const { ms: total } = stamp;
  const clock = `${pad(Math.floor(total / 3_600_000))}:${pad(Math.floor(total / 60_000) % 60)}:${pad(Math.floor(total / 1000) % 60)}.${pad(total % 1000, 3)}`;
  if (stamp.year === undefined || stamp.month === undefined || stamp.day === undefined) return clock;
  return `${stamp.year}-${pad(stamp.month)}-${pad(stamp.day)} ${clock}`;
}
