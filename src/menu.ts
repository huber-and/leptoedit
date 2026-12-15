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

  const about = await predefined({ About: { name: 'Leptoedit' } }, 'Über Leptoedit');
  const clipboard: Entry[] = isMac
    ? // The WebView only receives these shortcuts on macOS when the menu carries them.
      [
        '-',
        await predefined('Cut', 'Ausschneiden'),
        await predefined('Copy', 'Kopieren'),
        await predefined('Paste', 'Einsetzen'),
        await predefined('SelectAll', 'Alles auswählen'),
      ]
    : [];

  const recent = await Submenu.new({ text: 'Zuletzt geöffnet', enabled: false });
  const menus = [
    await submenu('Ablage', [
      'new', 'open', recent, '-', 'close', 'save', 'saveAs', 'reload',
      ...(isMac ? [] : (['-', 'settings', '-', 'quit'] as const)),
    ]),
    await submenu('Bearbeiten', ['undo', 'redo', ...clipboard, '-', 'find', 'replace', '-', 'format', 'minify']),
    await submenu('Umwandeln', [
      'sortKeys', 'convert', '-', 'base64Encode', 'base64Decode', 'urlEncode', 'urlDecode', '-', 'jwtDecode',
    ]),
    await submenu('Log', ['filter', 'foldTraces', 'follow']),
    await submenu('Vergleichen', [
      'compareTabs', 'compareClipboard', '-', 'nextDiff', 'previousDiff', '-', 'toggleLayout', 'formatBoth',
    ]),
    await submenu('Darstellung', ['hex', '-', 'toggleWrap', 'zoomIn', 'zoomOut', 'zoomReset', '-', 'palette']),
    await submenu('Fenster', [
      ...(isMac ? [await predefined('Minimize', 'Im Dock ablegen'), '-' as const] : []),
      'nextTab', 'previousTab',
    ]),
  ];
  if (isMac) {
    // The predefined Quit item ends the app without a close request, so the app brings its own.
    menus.unshift(
      await submenu('Leptoedit', [
        about, '-', 'settings', '-',
        await predefined('Hide', 'Leptoedit ausblenden'),
        await predefined('HideOthers', 'Andere ausblenden'),
        await predefined('ShowAll', 'Alle einblenden'),
        '-', 'quit',
      ]),
    );
  } else {
    menus.push(await submenu('Hilfe', [about]));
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
      { text: 'Liste leeren', action: recentHandlers.onClear },
    ]);
  };
  return {
    // One after the other, so that two updates do not mix their entries.
    show: (files) => (update = update.catch(() => undefined).then(() => fill(files))),
  };
}
