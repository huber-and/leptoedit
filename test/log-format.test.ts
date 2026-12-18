import { describe, expect, it } from 'vitest';
import { DEFAULT_PATTERN, createLogFormatter, type LogFormat } from '../src/logs/log-format';
import { LogFilterRun } from '../src/logs/log-filter';
import { detectLanguage } from '../src/languages/detect';

const formatter = (format: Partial<LogFormat> = {}) => createLogFormatter({ pattern: DEFAULT_PATTERN, hidden: '', names: '', ...format });
const show = (line: string, format?: Partial<LogFormat>) => formatter(format)(line)?.lines.join('\n');

describe('formats', () => {
  it('reads logfmt', () => {
    expect(show('time="2026-12-17T10:35:39Z" level=warn msg="slow \\"query\\"" duration=2.3s db="a b" cached')).toBe('2026-12-17 10:35:39.000 WARN   slow "query"  duration=2.3s db="a b" cached=true');
  });

  it('reads JSON with inner objects, long numbers and a stack trace', () => {
    expect(show('{"@timestamp":"2026-12-17T10:35:39.1204Z","level":"ERROR","thread_name":"http-1","logger_name":"shop.Order","message":"failed","http":{"status":500},"id":12345678901234567890,"none":null,"stack_trace":"a.B: x\\n\\tat a.b(C.java:1)\\n"}')).toBe(
      '2026-12-17 10:35:39.120 ERROR [http-1] shop.Order  failed  http.status=500 id=12345678901234567890\na.B: x\n\tat a.b(C.java:1)',
    );
  });

  it('reads klog, structured and plain', () => {
    expect(show('E1217 10:35:39.980209       1 server.go:42] "Failed" err="time out" n=2')).toBe('12-17 10:35:39.980 ERROR server.go:42  Failed  err="time out" n=2');
    expect(show('I1217 10:35:39.980209       1 server.go:42] Serving on [::]:443')).toBe('12-17 10:35:39.980 INFO  server.go:42  Serving on [::]:443');
  });

  it('knows numbers as time and level', () => {
    expect(show('{"level":30,"time":1797503739120,"msg":"up"}')).toBe('2026-12-17 10:35:39.120 INFO   up');
    expect(show('{"level":"info","ts":1797503739.12,"msg":"up"}')).toMatch(/^2026-12-17 10:35:39\.1[12]\d? INFO/);
  });

  it('leaves every other line alone', () => {
    for (const line of ['', 'plain text', '2026-12-17 10:35:39 INFO [main] a=b', 'a=b', 'x=1 y=2', '{"a":1}', '{"level":"info"', '\tat a.b(C.java:1)', 'level=info "broken']) expect(show(line), line).toBeUndefined();
  });

  it('keeps the name of the pod in front', () => {
    expect(show('7d9f-x2k4 │ level=info msg=hello')).toBe('7d9f-x2k4 │ INFO   hello');
  });
});

describe('pattern', () => {
  const line = 'level=info msg=hello trace_id=4f2a pid=7 component=db';
  it('shows the named fields in their order and drops what is missing', () => {
    expect(show(line, { pattern: '{message} ({trace_id}) [{thread}] | {nothing} {level}' })).toBe('hello (4f2a) | INFO');
  });
  it('leaves out hidden fields and takes more names', () => {
    expect(show(line, { hidden: 'pid, trace_id', names: 'logger = component\nunknown = x' })).toBe('INFO  db  hello');
  });
  it('uses the default for an empty pattern and is not misled by odd names', () => {
    expect(show(line, { pattern: '' })).toBe(show(line));
    expect(show(line, { pattern: '{constructor}{message}' })).toBe('hello');
  });
  it('treats values as plain text', () => {
    expect(show('level=info msg="$& {level}"', { pattern: '{message}' })).toBe('$& {level}');
  });
});

describe('together with the filter', () => {
  const text = ['level=info msg=start', 'plain', '{"level":"error","msg":"bad","stack":"E: x\\n\\tat a.b"}', 'level=info msg=end'];
  const run = (filter: ConstructorParameters<typeof LogFilterRun>[0]) => {
    const result = new LogFilterRun(filter, formatter());
    for (const line of text) result.add(line);
    result.finish();
    return result;
  };
  it('counts lines of the source and knows where they come from', () => {
    const all = run({ minLevel: undefined, matches: undefined });
    expect(all.numbers).toEqual([1, 2, 3, 3, 3, 4]);
    expect(all.kept).toBe(4);
  });
  it('filters by level and by text', () => {
    expect(run({ minLevel: 'ERROR', matches: undefined }).lines).toEqual(['ERROR  bad', 'E: x', '\tat a.b']);
    expect(run({ minLevel: undefined, matches: (line) => line.includes('end') }).lines).toEqual(['INFO   end']);
  });
});

it('recognises logfmt and klog as a log', () => {
  expect(detectLanguage('time=2026-12-17T10:00:00Z level=info msg=a\ntime=2026-12-17T10:00:01Z level=info msg=b\n')).toBe('log');
  expect(detectLanguage('I1217 10:35:39.980209       1 a.go:42] x\nI1217 10:35:40.980209       1 a.go:42] y\n')).toBe('log');
  expect(detectLanguage('t=1\nlevel=2\n')).not.toBe('log');
});
