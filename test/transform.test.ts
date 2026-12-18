import { expect, it } from 'vitest';
import {
  decodeBase64, decodeJwt, decodeUrl, encodeBase64, jsonToYaml, sortKeys, yamlToJson,
} from '../src/format/transform';

const OPTIONS = { tabSize: 2, useTabs: false, width: 120 };
const compact = async (json: Promise<string>) => (await json).replace(/\s+/g, '');
const utf8 = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

it('sorts JSON keys at every level and keeps values as written', async () => {
  const text = '{"b":[{"z":1.0,"a":12345678901234567890}],"a":"\\u00e4","B":null}';
  expect(await compact(sortKeys('json', text, OPTIONS))).toBe('{"B":null,"a":"\\u00e4","b":[{"a":12345678901234567890,"z":1.0}]}');
  await expect(sortKeys('json', '{"a":1,}', OPTIONS)).rejects.toMatchObject({ line: 1 });
});

it('sorts YAML keys and keeps comments, big numbers and document breaks', async () => {
  const text = '# top\nb: 12345678901234567890 # big\n# about a\na:\n  d: "1"\n  c: 0x1F\n---\nz: 1\ny: 2\n';
  const sorted = await sortKeys('yaml', text, OPTIONS);
  expect(sorted).toContain('b: 12345678901234567890 # big');
  expect(sorted).toContain('# about a\na:\n  c: 0x1F\n  d: "1"\n');
  expect(sorted.indexOf('a:\n')).toBeLessThan(sorted.indexOf('b: 123'));
  expect(sorted).toMatch(/---\ny: 2\nz: 1\n$/);
  await expect(sortKeys('yaml', 'b: &x 1\na: *x\n', OPTIONS)).rejects.toThrow('Ankern');
});

it('leaves the spelling of YAML values alone while sorting', async () => {
  const text = 'a:\nb: ~\nc: 1.10\nd: 1e3\ne: TRUE\nf: \'x\'\ng: |\n  l1\n  l2\nh: !!str 5\ni: ""\n';
  const reversed = `j: 1\n${text}`;
  expect(await sortKeys('yaml', reversed, OPTIONS)).toBe(`${text.replace("'x'", '"x"')}j: 1\n`);
});

it('keeps comments and blank lines at their keys while sorting', async () => {
  const text = '# head\n\n# about z\nz: 1\n\n# about m\nm:\n  # about q\n  q: 1\n  # about c\n  c: 2\nl:\n  # item\n  - y: 1\n    b: 2\n';
  expect(await sortKeys('yaml', text, OPTIONS)).toBe(
    '# head\n\nl:\n  # item\n  - b: 2\n    y: 1\n\n# about m\nm:\n  # about c\n  c: 2\n  # about q\n  q: 1\n# about z\nz: 1\n',
  );
});

it('asks for the orders once per document and sorts each map by its place', async () => {
  const asked: string[][] = [];
  const order = (keys: readonly string[]) => (asked.push([...keys]), (path: readonly string[]) => (path.length === 0 ? ['kind', '*', 'a'] : path.at(-1) === 'k' ? 'keep' as const : []));
  expect(await sortKeys('yaml', 'a: 1\nb:\n  kind: 1\n  a: 2\nk:\n  z: 1\n  y: 2\nkind: x\n---\na: 1\nkind: y\n', OPTIONS, { order })).toBe(
    'kind: x\nb:\n  a: 2\n  kind: 1\nk:\n  z: 1\n  y: 2\na: 1\n---\nkind: y\na: 1\n',
  );
  expect(await compact(sortKeys('json', '{"a":1,"b":{"kind":1,"a":2},"k":[{"z":1,"y":2}],"kind":3}', OPTIONS, { order }))).toBe('{"kind":3,"b":{"a":2,"kind":1},"k":[{"z":1,"y":2}],"a":1}');
  expect(asked).toEqual([['a', 'b', 'k', 'kind'], ['a', 'kind'], ['a', 'b', 'k', 'kind']]);
});

it('sorts only the level at a place', async () => {
  const text = 'z:\n  y: 1\n  x:\n    d: 1\n    c: 2\nl:\n  - n: 1\n    m: 2\n  - n: 3\n    m: 4\na: 1\n';
  const at = (line: number, column = 1) => sortKeys('yaml', text, OPTIONS, { at: { line, column } });
  const root = 'a: 1\nl:\n  - n: 1\n    m: 2\n  - n: 3\n    m: 4\nz:\n  y: 1\n  x:\n    d: 1\n    c: 2\n';
  const inner = text.replace('    d: 1\n    c: 2\n', '    c: 2\n    d: 1\n');
  expect(await at(1)).toBe(root);
  expect(await at(1, 3)).toBe(root);
  expect(await at(11)).toBe(root);
  expect(await at(4)).toBe(inner);
  expect(await at(5, 9)).toBe(inner);
  expect(await at(3)).toBe(text.replace('  y: 1\n  x:\n    d: 1\n    c: 2\n', '  x:\n    d: 1\n    c: 2\n  y: 1\n'));
  expect(await at(9)).toBe(text.replace('n: 3\n    m: 4', 'm: 4\n    n: 3'));

  const json = '{\n  "z": {\n    "b": 1,\n    "a": 2\n  },\n  "c": 1\n}';
  const jsonAt = (line: number, column: number) => compact(sortKeys('json', json, OPTIONS, { at: { line, column } }));
  expect(await jsonAt(2, 1)).toBe('{"c":1,"z":{"b":1,"a":2}}');
  expect(await jsonAt(3, 1)).toBe('{"z":{"a":2,"b":1},"c":1}');
});

it('converts JSON to YAML that YAML 1.1 readers understand', async () => {
  const yaml = await jsonToYaml('{"a":"yes","b":"1","c":"x\\ny\\n","n":12345678901234567890,"e":[],"l":[{"k":true}]}', OPTIONS);
  expect(yaml).toBe('a: "yes"\nb: "1"\nc: |\n  x\n  y\n"n": 12345678901234567890\ne: []\nl:\n  - k: true\n');
  expect(await compact(yamlToJson(yaml, OPTIONS))).toBe(
    '{"a":"yes","b":"1","c":"x\\ny\\n","n":12345678901234567890,"e":[],"l":[{"k":true}]}',
  );
});

it('converts several YAML documents to an array and resolves aliases', async () => {
  expect(await compact(yamlToJson('a: &x {b: 1}\nc: *x\n---\nd: 2\n', OPTIONS))).toBe('[{"a":{"b":1},"c":{"b":1}},{"d":2}]');
  await expect(yamlToJson('a: .inf\n', OPTIONS)).rejects.toThrow('JSON kennt');
  await expect(yamlToJson('a: [1\nb: 2', OPTIONS)).rejects.toMatchObject({ line: 2 });
});

it('encodes and decodes Base64 and URLs', () => {
  expect(utf8(decodeBase64(encodeBase64('Grüße 😀')))).toBe('Grüße 😀');
  expect(utf8(decodeBase64('YWJj\nZA'))).toBe('abcd');
  expect([...decodeBase64('_-8=')]).toEqual([0xff, 0xef]);
  expect(() => decodeBase64('abc!')).toThrow('Base64');
  expect(decodeUrl('a%20%C3%A4')).toBe('a ä');
  expect(() => decodeUrl('%E4')).toThrow('URL');
});

it('decodes a JWT', async () => {
  const part = (value: object) => encodeBase64(JSON.stringify(value)).replace(/=+$/, '');
  const token = `Bearer ${part({ alg: 'HS256' })}.${part({ sub: 'x', exp: 0 })}.sig`;
  expect(await compact(decodeJwt(token, OPTIONS))).toBe(
    '{"header":{"alg":"HS256"},"payload":{"sub":"x","exp":0},"times":{"exp":"1970-01-01T00:00:00.000Z"}}',
  );
  await expect(decodeJwt('a.b', OPTIONS)).rejects.toThrow('kein JWT');
});

it('sorts JSONC keys and moves each comment with its key', async () => {
  const text = '{\n  // about b\n  "b": 1, // after b\n  /* about a */ "a": [3, // three\n 1,],\n  // at the end\n}';
  expect(await sortKeys('jsonc', text, OPTIONS)).toBe(
    '{\n  /* about a */\n  "a": [\n    3, // three\n    1\n  ],\n  // about b\n  "b": 1 // after b\n  // at the end\n}',
  );
});
