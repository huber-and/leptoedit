import { t } from './i18n';
import { Menu, PredefinedMenuItem, Submenu } from '@tauri-apps/api/menu';
import { COMMANDS, isMac, type CommandId } from './commands';

type Entry = CommandId | '-' | PredefinedMenuItem | Submenu;

export interface RecentMenu {
  show(files: ReadonlyArray<{ path: string; label: string }>): Promise<void>;
}

export async function installMenu(
  run: (id: CommandId) => void,
  recentHandlers: { onOpen: (path: string) => void; onClear: () => void },
): Promise<RecentMenu> {
  const submenu = (text: string, entries: Entry[]) =>
    Submenu.new({
      text,
      items: entries.map((entry) => {
        if (entry === '-') return { item: 'Separator' as const };
        if (typeof entry !== 'string') return entry;
        const { label, keys } = COMMANDS[entry];
        return { id: entry, text: label, accelerator: keys, action: () => run(entry) };
      }),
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
      'sortKeys', 'sortKeysBy', 'sortLevel', 'convert', '-', 'base64Encode', 'base64Decode', 'urlEncode', 'urlDecode', '-', 'jwtDecode',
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
