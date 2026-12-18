import { t } from '../core/i18n';
import { Menu, MenuItem, PredefinedMenuItem, Submenu } from '@tauri-apps/api/menu';
import { COMMANDS, isMac, type CommandId, type CommandStates } from './commands';

type Entry = CommandId | '-' | PredefinedMenuItem | Submenu;

/** Enables and disables the commands of the menu. Only what changes is sent to the system. */
export class MenuStates {
  private readonly items = new Map<CommandId, { item: MenuItem; enabled: boolean }>();
  private wanted: CommandStates = {};
  private update = Promise.resolve();

  add(id: CommandId, item: MenuItem): void {
    this.items.set(id, { item, enabled: true });
  }

  set(states: CommandStates): void {
    this.wanted = states;
    this.apply();
  }

  /** The menu is built after the first states are known. */
  apply(): void {
    for (const [id, entry] of this.items) {
      const enabled = this.wanted[id] !== false;
      if (entry.enabled === enabled) continue;
      entry.enabled = enabled;
      // One after the other, so that the last state wins.
      this.update = this.update.then(() => entry.item.setEnabled(enabled)).catch((error: unknown) => console.warn('menu', error));
    }
  }
}

export interface RecentMenu {
  show(files: ReadonlyArray<{ path: string; label: string }>): Promise<void>;
}

export async function installMenu(
  run: (id: CommandId) => void,
  states: MenuStates,
  recentHandlers: { onOpen: (path: string) => void; onClear: () => void },
): Promise<RecentMenu> {
  const submenu = async (text: string, entries: Entry[]) =>
    Submenu.new({
      text,
      items: await Promise.all(entries.map(async (entry) => {
        if (entry === '-') return { item: 'Separator' as const };
        if (typeof entry !== 'string') return entry;
        const { label, keys } = COMMANDS[entry];
        const item = await MenuItem.new({ id: entry, text: label, accelerator: keys, action: () => run(entry) });
        states.add(entry, item);
        return item;
      })),
    });
  type Predefined = NonNullable<Parameters<typeof PredefinedMenuItem.new>[0]>['item'];
  const predefined = (item: Predefined, text: string) => PredefinedMenuItem.new({ item, text });

  const about = await predefined({ About: { name: 'NabuEdit' } }, t('Über NabuEdit', 'About NabuEdit'));
  const clipboard: Entry[] = isMac
    ? // The WebView only receives these shortcuts on macOS when the menu carries them.
      [
        '-',
        await predefined('Cut', t('Ausschneiden', 'Cut')),
        await predefined('Copy', t('Kopieren', 'Copy')),
        await predefined('Paste', t('Einsetzen', 'Paste')),
        await predefined('SelectAll', t('Alles auswählen', 'Select All')),
      ]
    : [];

  const recent = await Submenu.new({ text: t('Zuletzt geöffnet', 'Open Recent'), enabled: false });
  const menus = [
    await submenu(t('Ablage', 'File'), [
      'new', 'open', recent, '-', 'close', 'closeOthers', 'closeAll', '-', 'save', 'saveAs', 'reload',
      ...(isMac ? [] : (['-', 'settings', '-', 'quit'] as const)),
    ]),
    await submenu(t('Bearbeiten', 'Edit'), ['undo', 'redo', ...clipboard, '-', 'find', 'replace', '-', 'format', 'minify']),
    await submenu(t('Umwandeln', 'Convert'), [
      'sortKeys', 'sortKeysBy', 'sortLevel', 'newSortFormat', 'convert', '-', 'base64Encode', 'base64Decode', 'urlEncode', 'urlDecode', '-', 'jwtDecode',
    ]),
    await submenu('Log', ['filter', 'readableLog', 'foldTraces', 'follow']),
    await submenu(t('Vergleichen', 'Compare'), [
      'compareTabs', 'compareClipboard', '-', 'nextDiff', 'previousDiff', '-', 'toggleLayout', 'formatBoth',
    ]),
    await submenu('Kubernetes', ['openKube', '-', 'editEntry', 'writeEntry', '-', 'kubeBackups']),
    await submenu(t('Darstellung', 'View'), ['hex', '-', 'toggleWrap', 'zoomIn', 'zoomOut', 'zoomReset', '-', 'palette']),
    await submenu(t('Fenster', 'Window'), [
      ...(isMac ? [await predefined('Minimize', t('Im Dock ablegen', 'Minimize')), '-' as const] : []),
      'nextTab', 'previousTab',
    ]),
  ];
  if (isMac) {
    // The predefined Quit item ends the app without a close request, so the app brings its own.
    menus.unshift(
      await submenu('NabuEdit', [
        about, 'checkUpdates', '-', 'settings', '-',
        await predefined('Hide', t('NabuEdit ausblenden', 'Hide NabuEdit')),
        await predefined('HideOthers', t('Andere ausblenden', 'Hide Others')),
        await predefined('ShowAll', t('Alle einblenden', 'Show All')),
        '-', 'quit',
      ]),
    );
  } else {
    menus.push(await submenu(t('Hilfe', 'Help'), ['checkUpdates', '-', about]));
  }
  await (await Menu.new({ items: menus })).setAsAppMenu();
  states.apply();

  let update = Promise.resolve();
  const fill: RecentMenu['show'] = async (files) => {
    for (const item of await recent.items()) await recent.remove(item);
    await recent.setEnabled(files.length > 0);
    if (files.length === 0) return;
    await recent.append([
      // A single ampersand would mark a keyboard shortcut.
      ...files.map(({ path, label }) => ({
        text: label.replace(/&/g, '&&'),
        action: () => recentHandlers.onOpen(path),
      })),
      { item: 'Separator' as const },
      { text: t('Liste leeren', 'Clear List'), action: recentHandlers.onClear },
    ]);
  };
  return {
    // One after the other, so that two updates do not mix their entries.
    show: (files) => (update = update.catch(() => undefined).then(() => fill(files))),
  };
}

/** The context menu of a tab. */
export async function showTabMenu(entries: ReadonlyArray<{ id: CommandId; enabled?: boolean; action: () => void }>): Promise<void> {
  const menu = await Menu.new({ items: entries.map(({ id, enabled = true, action }) => ({ text: COMMANDS[id].label, enabled, action })) });
  await menu.popup();
}
