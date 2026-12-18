import { describe, expect, it } from 'vitest';
import { assertBalancedXml, formatText, minifyJson } from '../src/format/format';

const OPTIONS = { tabSize: 2, useTabs: false, width: 120 };

describe('JSON', () => {
  it('formats minified input and keeps numbers, duplicates and escapes', async () => {
    const text = '{"id":12345678901234567890,"a":1.0,"a":"\\u00e4","l":[1,{"x":null}]}';
    const formatted = await formatText('json', text, OPTIONS);
    expect(formatted).toBe(
      '{\n  "id": 12345678901234567890,\n  "a": 1.0,\n  "a": "\\u00e4",\n  "l": [\n    1,\n    {\n      "x": null\n    }\n  ]\n}',
    );
    expect(minifyJson(formatted)).toBe(text);
  });
  it('respects the indent size', async () => {
    expect(await formatText('json', '{"a":1}', { ...OPTIONS, tabSize: 4 })).toBe('{\n    "a": 1\n}');
  });
  it.each([
    ['{\n  "a": 1,\n  "b" 2\n}', 3, 7],
    ['{"a": 1,}', 1, 9],
    ['{"a": 1 // x\n}', 1, 9],
    ['{"a": 01}', 1, 8],
  ])('rejects %j with a position', async (text, line, column) => {
    await expect(formatText('json', text, OPTIONS)).rejects.toMatchObject({ line, column });
    expect(() => minifyJson(text)).toThrow();
  });
});

describe('YAML', () => {
  it('keeps comments', async () => {
    const text = '# head\na:   1 # inline\nlist:\n    - x\n    # inner\n    - y\n---\nb: 2\n';
    expect(await formatText('yaml', text, OPTIONS)).toBe(
      '# head\na: 1 # inline\nlist:\n  - x\n  # inner\n  - y\n---\nb: 2\n',
    );
  });
  it('reports a position', async () => {
    await expect(formatText('yaml', 'a: 1\nb: [1\nc: 2', OPTIONS)).rejects.toMatchObject({ line: 3, column: 1 });
  });
});

describe('XML', () => {
  it('formats minified input and keeps mixed content', async () => {
    expect(await formatText('xml', '<a><b x="1">t</b><c><d/></c></a>', OPTIONS)).toBe(
      '<a>\n  <b x="1">t</b>\n  <c>\n    <d />\n  </c>\n</a>\n',
    );
    expect(await formatText('xml', '<p>Hallo <b>Welt</b> da</p>', OPTIONS)).toBe('<p>Hallo <b>Welt</b> da</p>\n');
  });
  it.each([
    ['<a></b>', 1, 4],
    ['<a>\n<b></a>', 2, 4],
    ['<r>\n  <a>\n', 2, 3],
    ['<a/></a>', 1, 5],
    ['<a>\n<b x=></b></a>', 2, 6],
  ])('rejects %j with a position', async (text, line, column) => {
    await expect(formatText('xml', text, OPTIONS)).rejects.toMatchObject({ line, column });
  });
  it('ignores tags in comments, CDATA, attributes and the doctype', async () => {
    const body = '<a y="/>"><!-- <b> --><![CDATA[</c>]]></a>';
    expect(() => assertBalancedXml(`<!DOCTYPE a [<!ENTITY x "<b>">]>${body}`)).not.toThrow();
    await expect(formatText('xml', `<?xml version="1.0"?><!DOCTYPE a>${body}`, OPTIONS)).resolves.toContain('<![CDATA[</c>]]>');
  });
});

it('uses tabs and the line width where the language allows it', async () => {
  const tabs = { ...OPTIONS, useTabs: true };
  expect(await formatText('json', '{"a":1}', tabs)).toBe('{\n\t"a": 1\n}');
  expect(await formatText('yaml', 'a:\n    b: 1\n', tabs)).toBe('a:\n  b: 1\n');
  const flow = 'a: { first: 11111111, second: 22222222, third: 33333333 }\n';
  expect(await formatText('yaml', flow, OPTIONS)).toBe(flow);
  expect(await formatText('yaml', flow, { ...OPTIONS, width: 40 })).toContain('first: 11111111,\n');
});

it('expands JSON lines in logs and keeps the rest', async () => {
  expect(await formatText('log', '12:00:00 start\n{"a":1,"n":12345678901234567890}\n{broken}\n', OPTIONS)).toBe(
    '12:00:00 start\n{\n  "a": 1,\n  "n": 12345678901234567890\n}\n{broken}\n',
  );
  await expect(formatText('log', 'INFO x', OPTIONS)).rejects.toThrow('keine JSON-Zeilen');
});

it('leaves blank text alone and refuses unsupported languages', async () => {
  expect(await formatText('json', ' \n', OPTIONS)).toBe(' \n');
  await expect(formatText('markdown', '# x', OPTIONS)).rejects.toThrow('nicht verfügbar');
});
