import { expect, it } from 'vitest';
import { PodLogReader } from '../src/pod-log';

it('takes off the times and the colours and leaves other lines alone', () => {
  const reader = new PodLogReader();
  expect(reader.read('2026-12-16T10:00:00.12Z a\n2026-12-16T11:00:00.5+01:00 \x1b[32mINFO\x1b[0m  b\r\nnote from the cluster\n2026-12-16T10:00:00.5Z \n')).toBe('a\nINFO  b\nnote from the cluster\n\n');
  // Both zones mean the same moment.
  expect(reader.position).toEqual({ time: '2026-12-16T10:00:00.5Z', count: 2 });
  expect(reader.read('')).toBe('');
});

it('goes on after the last line, also within one moment', () => {
  const log = ['00.1Z a', '00.12Z b', '00.12Z c', '00.12Z d', '01Z e'].map((line) => `2026-12-16T10:00:${line}\n`);
  const first = new PodLogReader();
  first.read(log.slice(0, 3).join(''));
  const next = new PodLogReader(first.position);
  // The server starts with the whole second, in pieces of any size.
  expect(log.map((line) => next.read(line)).join('')).toBe('d\ne\n');
  expect(next.position).toEqual({ time: '2026-12-16T10:00:01Z', count: 1 });
  expect(new PodLogReader(next.position).read(log.join(''))).toBe('');
});

it('does not lose a line that was overtaken', () => {
  const reader = new PodLogReader({ time: '2026-12-16T10:00:00Z', count: 1 });
  expect(reader.read('2026-12-16T10:00:02Z late\n2026-12-16T10:00:01Z early\n')).toBe('late\nearly\n');
  expect(reader.position?.time).toBe('2026-12-16T10:00:02Z');
});
