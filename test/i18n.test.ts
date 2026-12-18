import { afterEach, expect, it, vi } from 'vitest';
import { chooseLocale } from '../src/core/i18n';

afterEach(() => vi.resetModules());

it('prefers the setting, then the system, then English', () => {
  expect(chooseLocale('en', ['de-DE'])).toBe('en');
  expect(chooseLocale('system', ['de-AT', 'en-US'])).toBe('de');
  expect(chooseLocale(undefined, ['fr-FR', 'de-CH', 'en'])).toBe('de');
  expect(chooseLocale(7, ['fr-FR'])).toBe('en');
});

it('uses English texts when the language is set before the modules load', async () => {
  vi.resetModules();
  (await import('../src/core/i18n')).setLocale('en');
  const { COMMANDS } = await import('../src/ui/commands');
  const { FIELDS, GROUP_LABELS } = await import('../src/settings/settings');
  const { ENCODINGS } = await import('../src/documents/text-codec');
  const texts = JSON.stringify([COMMANDS, FIELDS, GROUP_LABELS, ENCODINGS]).replace('Language (Sprache)', '');
  expect(COMMANDS.save.label).toBe('Save');
  expect(texts).not.toMatch(/[äöüß]|\b(?:und|mit|der|die|bei|Zeile|Datei|Sprache|Schriftart)\b/i);
});
