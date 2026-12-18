import { expect, it } from 'vitest';
import { LogFilterRun, parseQuery, severityOf, type LogFilter } from '../src/logs/log-filter';
import { parseBound, timeRange } from '../src/logs/log-time';

const LOG = `2026-12-15 10:00:00 INFO start
2026-12-15 10:00:01 ERROR failed
java.lang.IllegalStateException: boom
\tat a.B.c(B.java:1)
Caused by: java.io.IOException: disk
2026-12-15 10:00:02 WARN slow
2026-12-15 10:00:03 no level`;

function run(text: string, filter: Partial<LogFilter>): [string, number[]] {
  const result = new LogFilterRun({ minLevel: undefined, matches: undefined, ...filter });
  text.split('\n').forEach((line) => result.add(line));
  result.finish();
  return [result.lines.join('\n'), result.numbers];
}

it('keeps stack traces with their entry', () => {
  expect(run(LOG, { minLevel: 'ERROR' })[1]).toEqual([2, 3, 4, 5]);
  expect(run(LOG, { minLevel: 'WARN' })[1]).toEqual([2, 3, 4, 5, 6]);
  expect(run(LOG, { matches: parseQuery('DISK') })[1]).toEqual([2, 3, 4, 5]);
  expect(run(LOG, {})[0]).toBe(LOG);
});

it('keeps entries in a time range with their stack traces', () => {
  expect(run(LOG, { inTime: timeRange(parseBound('10:00:01'), parseBound('10:00:02')) })[1]).toEqual([2, 3, 4, 5, 6]);
});

it('adds late lines of an entry that was already decided', () => {
  const live = new LogFilterRun({ minLevel: 'ERROR', matches: undefined });
  for (const line of LOG.split('\n')) {
    live.add(line);
    live.finish();
  }
  expect(live.numbers).toEqual([2, 3, 4, 5]);
});

it('filters plain text line by line', () => {
  expect(run('foo\nbar\n  detail\nfoobar', { matches: parseQuery('/^bar/') })[1]).toEqual([2, 3]);
});

it('reads levels from words and fields', () => {
  expect(severityOf('{"msg":"ERROR in text","level":"info"}')).toBe(2);
  expect(severityOf('ts=1 level=warn msg=x')).toBe(3);
  expect(severityOf('02-Dec-2026 15:16:45.966 WARNUNG [main] a.B.c ERROR in text')).toBe(3);
  expect(severityOf('02-Dec-2026 15:16:45.966 SCHWERWIEGEND [main] a.B.c x')).toBe(4);
  expect(severityOf('10:00:00 information only')).toBeUndefined();
});
