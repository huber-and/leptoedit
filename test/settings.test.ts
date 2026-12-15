import { expect, it } from 'vitest';
import { DEFAULT_SETTINGS, DEFAULT_SETTINGS_TEXT, parseSettings } from '../src/settings';

it('reads the default file', () => {
  expect(parseSettings(DEFAULT_SETTINGS_TEXT)).toEqual({ settings: DEFAULT_SETTINGS, problems: [] });
});

it('keeps valid values and reports invalid ones', () => {
  const { settings, problems } = parseSettings('{"tabSize":4,"fontSize":"big","wordWrap":true,"other":1}');
  expect(settings).toEqual({ tabSize: 4, fontSize: 13, wordWrap: true });
  expect(problems).toHaveLength(1);
});

it.each(['{', '[]', 'null'])('falls back for %j', (text) => {
  expect(parseSettings(text)).toMatchObject({ settings: DEFAULT_SETTINGS, problems: [expect.any(String)] });
});
