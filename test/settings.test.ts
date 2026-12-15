import { expect, it } from 'vitest';
import { DEFAULT_SETTINGS, parseSettings, serializeSettings } from '../src/settings';

it('reads what it writes', () => {
  const settings = { tabSize: 4, fontSize: 15, wordWrap: true };
  expect(parseSettings(serializeSettings(settings))).toEqual({ settings, problems: [] });
});

it('keeps valid values and reports invalid ones', () => {
  const { settings, problems } = parseSettings('{"tabSize":4,"fontSize":"big","wordWrap":true,"other":1}');
  expect(settings).toEqual({ tabSize: 4, fontSize: 13, wordWrap: true });
  expect(problems).toHaveLength(1);
});

it.each(['{', '[]', 'null'])('falls back for %j', (text) => {
  expect(parseSettings(text)).toMatchObject({ settings: DEFAULT_SETTINGS, problems: [expect.any(String)] });
});
