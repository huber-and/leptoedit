import { expect, it } from 'vitest';
import { logFoldRanges } from '../src/logs/log-folding';

function ranges(text: string): string[] {
  const lines = text.split('\n');
  return logFoldRanges(lines.length, (line) => lines[line - 1]!).map(
    ({ start, end, trace }) => `${start}-${end}${trace ? ' trace' : ''}`,
  );
}

it('folds stack frames but keeps the causes visible', () => {
  const log = `02-Dec-2026 15:51:07.259 WARNUNG [main] a.B.run failed
\tx.YException: boom
\t\tat a.B.c(B.java:1)
\t\tat a.B.d(B.java:2)
\tCaused by: java.io.IOException: disk
\t\tat a.B.e(B.java:3)
\t\t... 1 more

02-Dec-2026 15:51:08.000 INFORMATION [main] a.B.run next`;
  expect(ranges(log)).toEqual(['1-7', '2-4 trace', '5-7 trace']);
});

it('offers one range when only frames follow the entry', () => {
  expect(ranges('2026-12-15 10:00:00 ERROR x\n\tat a.B.c(B.java:1)')).toEqual(['1-2 trace']);
});

it('folds expanded JSON entries', () => {
  expect(ranges('{\n  "a": 1\n}\n{\n  "a": 2\n}')).toEqual(['1-3', '4-6']);
});
