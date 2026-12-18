import { join } from '@tauri-apps/api/path';
import { errorText, type App } from '../core/app';
import { t } from '../core/i18n';
import { readSettingsText, writeSettings } from '../documents/files';
import { formatFileName, loadSortLibrary, moveOldSortOrders, openSortFolder, templateText, type SortLibrary } from './sort-library';
import type { SortOrder } from './sort-orders';
import { createSortPanel } from './sort-panel';
import { pickTemplate } from './sort-picker';

/** The sort formats while the app runs: reading them, making new ones and showing them in the settings. */
export function createSortFormats(app: App) {
  const { statusBar, tabs } = app;
  const reportError = (error: unknown) => statusBar.error(errorText(error));
  let library: SortLibrary | undefined;

  /** Reads the built-in and own formats again. After saving one, says whether it was taken. */
  async function read(announce: boolean): Promise<SortLibrary> {
    library = await loadSortLibrary();
    if (library.problems.length) statusBar.error(`${t('Sortierformate', 'Sort formats')}: ${library.problems.join('; ')}`);
    else if (announce) statusBar.info(t(`Sortierformate gelesen: ${library.own.length} eigene`, `Sort formats read: ${library.own.length} of your own`));
    return library;
  }

  /** Opens a new format in a tab, from a template. Saving it in the folder makes it apply. */
  async function newFormat(): Promise<void> {
    const current = library ?? (await read(false));
    const chosen = await pickTemplate(current.orders);
    if (chosen === null) return;
    const tab = tabs.addUntitled(templateText(chosen && current.texts.get(chosen)));
    tabs.setLanguage(tab, 'yaml', true);
    if (current.folder) tab.suggestedPath = await join(current.folder, formatFileName(chosen?.name ?? t('Mein Format', 'My format')));
    tabs.activate(tab);
  }

  /** Version 0.2 kept the orders in the settings. */
  async function moveOutOfSettings(): Promise<void> {
    const text = await readSettingsText().catch(() => undefined);
    const raw = text && (JSON.parse(text) as { sortOrders?: unknown } | null)?.sortOrders;
    if (raw === undefined || !library?.folder) return;
    const moved = await moveOldSortOrders(raw, library);
    // Writing the settings again drops the old entry.
    await writeSettings(app.settings);
    if (moved.length === 0) return;
    await read(false);
    statusBar.info(t(`Sortierungen jetzt als Dateien: ${moved.join(', ')}`, `Sort orders are files now: ${moved.join(', ')}`));
  }

  /** Reads the formats at the start, and those of older settings once. */
  async function start(): Promise<void> {
    await read(false).catch(reportError);
    await moveOutOfSettings().catch(reportError);
  }

  /** A format file was saved: it applies at once. */
  function saved(path: string): void {
    if (library?.folder && path.startsWith(library.folder)) void read(true).catch(reportError);
  }

  /** The part of the settings dialog, with the formats as they are now. */
  async function panel(): Promise<HTMLElement> {
    return createSortPanel(await read(false), {
      openFolder: () => void openSortFolder().catch(reportError),
      newFormat: () => void newFormat().catch(reportError),
    });
  }

  return { orders: (): readonly SortOrder[] => library?.orders ?? [], newFormat, start, saved, panel };
}

export type SortFormats = ReturnType<typeof createSortFormats>;
