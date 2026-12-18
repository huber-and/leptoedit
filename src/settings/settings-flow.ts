import { errorText, type App } from '../core/app';
import type { Appearance } from '../core/appearance';
import { chooseLocale, locale, t } from '../core/i18n';
import type { RecentFiles } from '../documents/recent';
import { readSettingsText, writeSettings } from '../documents/files';
import { monospaceFonts } from '../platform/fonts';
import type { SortFormats } from '../sort/sort-formats';
import { DEFAULT_SETTINGS, parseSettings, type Settings } from './settings';
import { editSettings } from './settings-dialog';

/** Reading, changing and storing the settings. */
export function createSettingsFlow(app: App, parts: { appearance: Appearance; sortFormats: SortFormats; recentFiles: () => RecentFiles; focus: () => void }) {
  const { statusBar } = app;
  const { appearance } = parts;

  async function load(): Promise<void> {
    try {
      const text = await readSettingsText();
      if (text === undefined) return appearance.applySettings({ ...DEFAULT_SETTINGS });
      const result = parseSettings(text);
      appearance.applySettings(result.settings);
      if (result.problems.length) statusBar.error(`${t('Einstellungen ungültig', 'Invalid settings')}: ${result.problems.join(', ')}`);
    } catch (error) {
      statusBar.error(t(`Einstellungen nicht lesbar: ${errorText(error)}`, `Settings cannot be read: ${errorText(error)}`));
    }
  }

  async function change(): Promise<void> {
    const next = await editSettings(app.settings, await monospaceFonts(), { sorting: await parts.sortFormats.panel() });
    if (next) {
      const newLanguage = chooseLocale(next.language, navigator.languages) !== locale();
      appearance.applySettings(next);
      await writeSettings(next);
      if (!next.recentFiles) await parts.recentFiles().clear();
      statusBar.info(
        newLanguage
          ? t('Die Sprache wechselt beim nächsten Start.', 'The language changes at the next start.')
          : t('Einstellungen gesichert', 'Settings saved'),
      );
    }
    parts.focus();
  }

  /** Changes settings and stores them. */
  function remember(change: Partial<Settings>): void {
    app.settings = { ...app.settings, ...change };
    writeSettings(app.settings).catch((error: unknown) => statusBar.error(errorText(error)));
  }

  return { load, change, remember };
}
