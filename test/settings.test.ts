import { expect, it } from 'vitest';
import { DEFAULT_SETTINGS, parseSettings, serializeSettings } from '../src/settings';

it('reads what it writes', () => {
  const settings = { ...DEFAULT_SETTINGS, tabSize: 4, wordWrap: 'column', wrapColumn: 100, fontFamily: 'Menlo', sortOrders: [{ name: 'A', files: [], order: ['b', '*'] }] } as const;
  expect(parseSettings(serializeSettings(settings))).toEqual({ settings, problems: [] });
});

it('keeps valid values and reports invalid ones', () => {
  const { settings, problems } = parseSettings('{"tabSize":4,"fontSize":"big","theme":"pink","wrapColumn":5,"sortOrders":[{"name":"A"}],"other":1}');
  expect(settings).toEqual({ ...DEFAULT_SETTINGS, tabSize: 4 });
  expect(problems).toEqual(['theme', 'fontSize (8 bis 40)', 'wrapColumn (20 bis 500)', 'sortOrders']);
});

it('reads the wrap switch of version 0.1', () => {
  expect(parseSettings('{"wordWrap":true}')).toMatchObject({ settings: { wordWrap: 'window' }, problems: [] });
  expect(parseSettings('{"wordWrap":false}')).toMatchObject({ settings: { wordWrap: 'off' }, problems: [] });
});

it.each(['{', '[]', 'null'])('falls back for %j', (text) => {
  expect(parseSettings(text)).toMatchObject({ settings: DEFAULT_SETTINGS, problems: [expect.any(String)] });
});
