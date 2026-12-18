import { expect, it } from 'vitest';
import { copyBlock, type LineBlock } from '../src/compare/copy-change';

const model = (text: string) => {
  const lines = text.split('\n');
  return {
    getLineCount: () => lines.length,
    getLineContent: (line: number) => lines[line - 1]!,
    getLineMaxColumn: (line: number) => lines[line - 1]!.length + 1,
  };
};

function copy(source: string, from: LineBlock, target: string, to: LineBlock): string {
  const { range, text } = copyBlock(model(source), from, model(target), to);
  const offset = (line: number, column: number) =>
    target.split('\n').slice(0, line - 1).reduce((sum, { length }) => sum + length + 1, 0) + column - 1;
  return target.slice(0, offset(range.startLineNumber, range.startColumn)) + text + target.slice(offset(range.endLineNumber, range.endColumn));
}

it.each([
  ['changes lines', 'a\nX\nY\nc', { start: 2, count: 2 }, 'a\nb\nc', { start: 2, count: 1 }],
  ['inserts in the middle', 'a\nb\nc', { start: 2, count: 1 }, 'a\nc', { start: 1, count: 0 }],
  ['inserts at the top', 'a\nb', { start: 1, count: 1 }, 'b', { start: 0, count: 0 }],
  ['inserts at the end', 'a\nb', { start: 2, count: 1 }, 'a', { start: 1, count: 0 }],
  ['removes in the middle', 'a\nc', { start: 1, count: 0 }, 'a\nb\nc', { start: 2, count: 1 }],
  ['removes at the top', 'b', { start: 0, count: 0 }, 'a\nb', { start: 1, count: 1 }],
  ['removes at the end', 'a', { start: 1, count: 0 }, 'a\nb\nc', { start: 2, count: 2 }],
])('%s', (_, source, from, target, to) => {
  expect(copy(source, from, target, to)).toBe(source);
});
