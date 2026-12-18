// @vitest-environment jsdom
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
  // Stands in for every part the commands need; only their texts matter here.
  const parts: any = new Proxy(() => parts, { get: () => parts, apply: () => parts });
  const COMMANDS = Object.fromEntries(
    [
      (await import('../src/core/app-commands')).appCommands(parts, parts),
      (await import('../src/documents/document-commands')).documentCommands(parts),
      (await import('../src/format/format-commands')).formatCommands(parts),
      (await import('../src/logs/log-commands')).logCommands(parts, parts),
      (await import('../src/compare/compare-commands')).compareCommands(parts, parts),
      (await import('../src/kube/kube-commands')).kubeCommands(parts, parts),
    ].flat().map(({ id, label }) => [id, { label }]),
  );
  const { FIELDS, GROUP_LABELS } = await import('../src/settings/settings');
  const { ENCODINGS } = await import('../src/documents/text-codec');
  const texts = JSON.stringify([COMMANDS, FIELDS, GROUP_LABELS, ENCODINGS]).replace('Language (Sprache)', '');
  expect(COMMANDS.save.label).toBe('Save');
  expect(texts).not.toMatch(/[äöüß]|\b(?:und|mit|der|die|bei|Zeile|Datei|Sprache|Schriftart)\b/i);
});
