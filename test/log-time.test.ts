import { expect, it } from 'vitest';
import { boundText, parseBound, stampOf, timeRange } from '../src/logs/log-time';

it('reads the time of the usual log lines', () => {
  expect(stampOf('2026-12-17T10:15:30.123Z INFO x')).toEqual({ year: 2026, month: 12, day: 17, ms: 36930123, offset: 0 });
  expect(stampOf('2026-12-17 10:15:30,5 WARN x')).toMatchObject({ day: 17, ms: 36930500, offset: undefined });
  expect(stampOf('17-Dec-2026 10:15:30.123 INFO')).toMatchObject({ year: 2026, month: 12, ms: 36930123 });
  expect(stampOf('17.12.2026 10:15:30 x')).toMatchObject({ year: 2026, month: 12, day: 17 });
  expect(stampOf('Dec 17 10:15:30 host sshd')).toEqual({ month: 12, day: 17, ms: 36930000 });
  expect(stampOf('E1217 10:15:30.980209 1 a.go:1] x')).toEqual({ month: 12, day: 17, ms: 36930980 });
  expect(stampOf('10:15:30 x')).toEqual({ ms: 36930000 });
  expect(stampOf('1.2.3.4 - - [17/Dec/2026:10:15:30 +0100] "GET /"')).toMatchObject({ month: 12, offset: 60 });
  expect(stampOf('pod-a │ 2026-12-17 10:15:30 INFO x')).toMatchObject({ day: 17 });
  expect(stampOf('{"level":"info","@timestamp":"2026-12-17T10:15:30.1Z"}')).toMatchObject({ day: 17, ms: 36930100 });
  expect(stampOf('{"asctime": "2026-12-17 10:15:30,123", "msg": "x"}')).toMatchObject({ ms: 36930123 });
  expect(stampOf('time="2026-12-17T10:15:30Z" level=warn msg=x')).toMatchObject({ day: 17 });
  expect(stampOf('{"time":1797502530000,"msg":"x"}')).toMatchObject({ year: 2026, offset: 0 });
  expect(stampOf('\tat a.B.c(B.java:1)')).toBeUndefined();
});

it('reads what is typed', () => {
  expect(parseBound('')).toBeUndefined();
  expect(parseBound('10:15')).toEqual({ stamp: { ms: 36900000 }, last: 60000 });
  expect(parseBound('2026-12-17')).toEqual({ stamp: { year: 2026, month: 12, day: 17, ms: 0 }, last: 86400000 });
  expect(parseBound('17.12.2026 10:15:30')).toEqual({ stamp: { year: 2026, month: 12, day: 17, ms: 36930000 }, last: 1000 });
  expect(parseBound('-15m', new Date(1_000_000_000))).toEqual({ instant: 1_000_000_000 - 900_000 });
  expect(() => parseBound('gestern')).toThrow();
  expect(() => parseBound('25:00')).toThrow();
});

it('keeps lines in the range', () => {
  const inRange = (from: string, to: string, line: string, now = new Date(2026, 11, 17, 12)) => timeRange(parseBound(from, now), parseBound(to, now), now)!(line);
  expect(inRange('10:15', '10:20', '2026-12-17 10:20:59.999 x')).toBe(true);
  expect(inRange('10:15', '10:20', '2026-12-17 10:21:00 x')).toBe(false);
  expect(inRange('10:15', '', '2026-12-17 10:14:59 x')).toBe(false);
  expect(inRange('2026-12-17 10:00', '', '2026-12-16 23:00 x')).toBe(false);
  expect(inRange('', '2026-12-16', '2026-12-16 23:00 x')).toBe(true);
  expect(inRange('2026-12-17', '', 'Dec 17 01:00:00 host x')).toBe(true);
  expect(inRange('-1h', '', '2026-12-17 11:30:00 x')).toBe(true);
  expect(inRange('-1h', '', '2026-12-17 10:59:00 x')).toBe(false);
  expect(inRange('10:00', '', 'no time')).toBe(false);
  expect(timeRange(undefined, undefined)).toBeUndefined();
});

it('writes a stamp so that it reads back', () => {
  const stamp = stampOf('2026-12-17T10:15:30.123Z x')!;
  expect(boundText(stamp)).toBe('2026-12-17 10:15:30.123');
  expect(boundText({ ms: 5 })).toBe('00:00:00.005');
  expect(parseBound(boundText(stamp))).toEqual({ stamp: { year: 2026, month: 12, day: 17, ms: 36930123 }, last: 1 });
});
