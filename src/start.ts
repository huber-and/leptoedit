import { isTauri } from '@tauri-apps/api/core';
import { appConfigDir, join } from '@tauri-apps/api/path';
import { exists, readFile } from '@tauri-apps/plugin-fs';
import { chooseLocale, locale, setLocale } from './core/i18n';

if (import.meta.env.DEV && !isTauri()) await import('../dev/mock-tauri');

/** Problems with the file are reported later, when the app reads all settings. */
async function storedLanguage(): Promise<unknown> {
  try {
    const path = await join(await appConfigDir(), 'settings.json');
    if (!(await exists(path))) return undefined;
    return (JSON.parse(new TextDecoder().decode(await readFile(path))) as { language?: unknown } | null)?.language;
  } catch {
    return undefined;
  }
}

setLocale(chooseLocale(await storedLanguage(), navigator.languages));
document.documentElement.lang = locale();
// Monaco looks up its texts while its modules load, so the translation has to be complete before.
// A plain import in main.ts is not enough: the bundler moves Monaco into chunks that run earlier.
if (locale() === 'de') await import('monaco-editor/nls/lang/de');

await import('./main');
