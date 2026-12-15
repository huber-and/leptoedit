import { appConfigDir, basename, join } from '@tauri-apps/api/path';
import { open, save } from '@tauri-apps/plugin-dialog';
import { exists, mkdir, readFile, writeFile } from '@tauri-apps/plugin-fs';
import { LANGUAGES, type LanguageId } from './detect';
import { DEFAULT_SETTINGS_TEXT } from './settings';
import { decodeUtf8, encodeUtf8, type DecodedText } from './text-codec';

export interface LoadedFile extends DecodedText {
  path: string;
  name: string;
}

export async function pickFiles(): Promise<string[]> {
  return (await open({ multiple: true, title: 'Öffnen' })) ?? [];
}

export async function pickSavePath(title: string, language: LanguageId, path?: string): Promise<string | undefined> {
  const { label, extension } = LANGUAGES.find(({ id }) => id === language)!;
  const defaultPath = path ?? `${title}.${extension}`;
  return (
    (await save({
      title: 'Sichern unter',
      defaultPath,
      filters: [
        { name: label, extensions: [extension] },
        { name: 'Alle Dateien', extensions: ['*'] },
      ],
    })) ?? undefined
  );
}

export async function loadFile(path: string): Promise<LoadedFile> {
  return { path, name: await basename(path), ...decodeUtf8(await readFile(path)) };
}

export async function saveFile(path: string, text: string, bom: boolean): Promise<string> {
  await writeFile(path, encodeUtf8(text, bom));
  return basename(path);
}

export async function settingsPath(): Promise<string> {
  return join(await appConfigDir(), 'settings.json');
}

/** Undefined when the user has never created the file. */
export async function readSettingsText(): Promise<string | undefined> {
  const path = await settingsPath();
  return (await exists(path)) ? decodeUtf8(await readFile(path)).text : undefined;
}

export async function ensureSettingsFile(): Promise<string> {
  const path = await settingsPath();
  if (!(await exists(path))) {
    await mkdir(await appConfigDir(), { recursive: true });
    await writeFile(path, encodeUtf8(DEFAULT_SETTINGS_TEXT, false));
  }
  return path;
}
