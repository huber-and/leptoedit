import { describe, expect, it } from 'vitest';
import { GroupLogReader, PodLogReader, sinceOf } from '../src/logs/pod-log';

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

describe('GroupLogReader', () => {
  const line = (pod: string, time: string, text: string, container = 'app') => `[pod/shop-${pod}/${container}] 2026-12-16T10:00:${time}Z ${text}\n`;

  it('names the container when there are several, and every line of an unknown format', () => {
    const reader = new GroupLogReader('shop', true);
    expect(reader.read(line('a', '02', 'two') + line('a', '01', 'one', 'proxy') + line('a', '03', '  more'))).toBe('a/proxy │ one\na/app │ two\n  more\n');
  });

  it('keeps an entry in one piece, also when another pod writes in between', () => {
    const reader = new GroupLogReader('shop', false);
    const text = line('a', '01', 'ERROR x') + line('a', '03', '\tat a.b') + line('b', '02', 'INFO y');
    expect(reader.read(text)).toBe('a │ ERROR x\n\tat a.b\nb │ INFO y\n');
    // Too late to put it in order, so the line says where it belongs.
    expect(reader.read(line('a', '03', '\tat c.d'))).toBe('a │ \tat c.d\n');
  });

  it('goes on separately for each container', () => {
    const first = new GroupLogReader('shop', false);
    first.read(line('a', '01', 'INFO 1') + line('b', '09.5', 'INFO 2'));
    const { position } = first;
    expect(sinceOf(position!)).toBe('2026-12-16T09:59:09.000Z');
    const next = new GroupLogReader('shop', false, position);
    expect(next.read(line('a', '01', 'INFO 1') + line('a', '05', 'INFO late') + line('b', '09.5', 'INFO 2') + line('c', '00', 'INFO new pod'))).toBe('c │ INFO new pod\na │ INFO late\n');
    expect(next.timed).toBe(2);
  });

  it('leaves notes of the cluster where they are', () => {
    expect(new GroupLogReader('shop', false).read(`${line('a', '01', 'INFO 1')}error: container "x" is waiting to start\n`)).toBe('a │ INFO 1\nerror: container "x" is waiting to start\n');
    expect(new GroupLogReader('shop', false).position).toBeUndefined();
  });
});
