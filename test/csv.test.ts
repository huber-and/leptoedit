import { describe, expect, it } from 'vitest';
import { fieldsOf, guessDelimiter } from '../src/languages/csv';

describe('guessDelimiter', () => {
  it.each([
    [['a,b,c', '1,2,3'], ','],
    [['Name;Preis', 'Brot;1,50', 'Milch;0,99'], ';'],
    [['a\tb', '1\t2'], '\t'],
    [['"x, y";z', '"1, 2";3'], ';'],
    [['nur Text'], ','],
  ])('%j', (lines, delimiter) => {
    expect(guessDelimiter(lines)).toBe(delimiter);
  });
});

describe('fieldsOf', () => {
  it('splits outside quotes and keeps doubled quotes inside', () => {
    expect(fieldsOf('a,"b,""c""",d', ',').fields).toEqual([{ start: 0, end: 1 }, { start: 2, end: 11 }, { start: 12, end: 13 }]);
  });

  it('carries a quoted field over to the next line', () => {
    const first = fieldsOf('1,"two', ',');
    expect(first.quoted).toBe(true);
    const second = fieldsOf('lines",3', ',', first.quoted);
    expect(second).toEqual({ fields: [{ start: 0, end: 6 }, { start: 7, end: 8 }], quoted: false });
  });

  it('takes a quote inside a field as text', () => {
    expect(fieldsOf('5" pipe,x', ',').fields).toHaveLength(2);
  });
});
