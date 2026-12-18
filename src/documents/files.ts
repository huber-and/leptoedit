import { t } from '../core/i18n';
import { invoke } from '@tauri-apps/api/core';
import { appConfigDir, basename, join } from '@tauri-apps/api/path';
import { open, save } from '@tauri-apps/plugin-dialog';
import { exists, mkdir, readFile, stat } from '@tauri-apps/plugin-fs';
import { languageFromFileName, LANGUAGES, type LanguageId } from '../languages/detect';
import { serializeSettings, type Settings } from '../settings/settings';
import { decodeText, encodeText } from './text-codec';

export interface LoadedFile {
  path: string;
  name: string;
  bytes: Uint8Array;
  stamp: FileStamp;
}

/** What tells whether another program changed the file. */
export interface FileStamp {
  size: number;
  modified: number;
}

export async function readStamp(path: string): Promise<FileStamp> {
  const { size, mtime } = await stat(path);
  return { size, modified: mtime?.getTime() ?? 0 };
}

export function sameStamp(a: FileStamp, b: FileStamp): boolean {
  return a.size === b.size && a.modified === b.modified;
}

export async function pickFiles(): Promise<string[]> {
  return (await open({ multiple: true, title: t('Öffnen', 'Open') })) ?? [];
}

export function pickPath(title: string): Promise<string | null> {
  return open({ title });
}

export async function pickSavePath(title: string, language: LanguageId | undefined, path?: string): Promise<string | undefined> {
  const { label, extension } = LANGUAGES.find(({ id }) => id === language) ?? { label: t('Binärdatei', 'Binary file'), extension: 'bin' };
  const defaultPath = path ?? (languageFromFileName(title) ? title : `${title}.${extension}`);
  return (
    (await save({
      title: t('Sichern unter', 'Save As'),
      defaultPath,
      filters: [
        { name: label, extensions: [extension] },
        { name: t('Alle Dateien', 'All files'), extensions: ['*'] },
      ],
    })) ?? undefined
  );
}

export async function loadFile(path: string): Promise<LoadedFile> {
  // Taken before reading, so a change in between shows up at the next check.
  const { modified } = await readStamp(path);
  const bytes = await readFile(path);
  return { path, name: await basename(path), bytes, stamp: { size: bytes.length, modified } };
}

/** The backend exchanges the file only once the new content is complete. */
async function writeBytes(path: string, bytes: Uint8Array): Promise<void> {
  await invoke('save_file', bytes, { headers: { path: encodeURIComponent(path) } });
}

export async function saveFile(path: string, bytes: Uint8Array): Promise<string> {
  await writeBytes(path, bytes);
  return basename(path);
}

async function settingsPath(): Promise<string> {
  return join(await appConfigDir(), 'settings.json');
}

/** Undefined when the user has never changed a setting. */
export async function readSettingsText(): Promise<string | undefined> {
  const path = await settingsPath();
  return (await exists(path)) ? decodeText(await readFile(path)).text : undefined;
}

export async function writeSettings(settings: Settings): Promise<void> {
  await mkdir(await appConfigDir(), { recursive: true });
  await writeBytes(await settingsPath(), encodeText([serializeSettings(settings)], 'utf-8'));
}
