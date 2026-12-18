import { t } from '../core/i18n';
import { Menu, MenuItem, PredefinedMenuItem, Submenu } from '@tauri-apps/api/menu';
import { isMac, type CommandId, type CommandRegistry, type CommandStates, type MenuId } from './commands';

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

/** A menu entry the system brings, at a place like that of a command. */
interface Special {
  readonly in: MenuId;
  readonly group: number;
  readonly order: number;
  readonly item: PredefinedMenuItem | Submenu;
}

const MENUS: ReadonlyArray<{ id: MenuId; label: string }> = [
  { id: 'app', label: 'NabuEdit' },
  { id: 'file', label: t('Ablage', 'File') },
  { id: 'edit', label: t('Bearbeiten', 'Edit') },
  { id: 'convert', label: t('Umwandeln', 'Convert') },
  { id: 'log', label: 'Log' },
  { id: 'compare', label: t('Vergleichen', 'Compare') },
  { id: 'kube', label: 'Kubernetes' },
  { id: 'view', label: t('Darstellung', 'View') },
  { id: 'window', label: t('Fenster', 'Window') },
  { id: 'help', label: t('Hilfe', 'Help') },
];

/** Builds the menu of the app from the places the commands name. */
export async function installMenu(
  registry: CommandRegistry,
  run: (id: CommandId) => void,
  states: MenuStates,
  recentHandlers: { onOpen: (path: string) => void; onClear: () => void },
): Promise<RecentMenu> {
  type Predefined = NonNullable<Parameters<typeof PredefinedMenuItem.new>[0]>['item'];
  const predefined = (item: Predefined, text: string) => PredefinedMenuItem.new({ item, text });
  const recent = await Submenu.new({ text: t('Zuletzt geöffnet', 'Open Recent'), enabled: false });
  const about = await predefined({ About: { name: 'NabuEdit' } }, t('Über NabuEdit', 'About NabuEdit'));
  const specials: Special[] = [
    { in: 'file', group: 0, order: 25, item: recent },
    { in: isMac ? 'app' : 'help', group: isMac ? 0 : 1, order: 0, item: about },
  ];
  if (isMac) {
    // The WebView only receives these shortcuts on macOS when the menu carries them.
    const clipboard: Array<[Predefined, string]> = [
      ['Cut', t('Ausschneiden', 'Cut')], ['Copy', t('Kopieren', 'Copy')], ['Paste', t('Einsetzen', 'Paste')], ['SelectAll', t('Alles auswählen', 'Select All')],
    ];
    for (const [index, [item, text]] of clipboard.entries()) specials.push({ in: 'edit', group: 1, order: index, item: await predefined(item, text) });
    const hiding: Array<[Predefined, string]> = [
      ['Hide', t('NabuEdit ausblenden', 'Hide NabuEdit')], ['HideOthers', t('Andere ausblenden', 'Hide Others')], ['ShowAll', t('Alle einblenden', 'Show All')],
    ];
    for (const [index, [item, text]] of hiding.entries()) specials.push({ in: 'app', group: 2, order: index, item: await predefined(item, text) });
    specials.push({ in: 'window', group: 0, order: 0, item: await predefined('Minimize', t('Im Dock ablegen', 'Minimize')) });
  }

  const menus: Submenu[] = [];
  for (const { id, label } of MENUS) {
    const entries: Array<{ group: number; order: number; make: () => Promise<PredefinedMenuItem | Submenu | MenuItem> }> = [
      ...specials.filter((special) => special.in === id).map((special) => ({ ...special, make: async () => special.item })),
      ...registry.all
        .filter(({ menu }) => menu?.in === id)
        .map(({ id: command, label: text, keys, menu }) => ({
          group: menu!.group,
          order: menu!.order,
          make: async () => {
            const item = await MenuItem.new({ id: command, text, accelerator: keys, action: () => run(command) });
            states.add(command, item);
            return item;
          },
        })),
    ];
    if (entries.length === 0) continue;
    entries.sort((a, b) => a.group - b.group || a.order - b.order);
    const items = await Promise.all(entries.map(({ make }) => make()));
    menus.push(await Submenu.new({
      text: label,
      items: items.flatMap((item, index) => (index > 0 && entries[index - 1]!.group !== entries[index]!.group ? [{ item: 'Separator' as const }, item] : [item])),
    }));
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
export async function showTabMenu(registry: CommandRegistry, entries: ReadonlyArray<{ id: CommandId; enabled?: boolean; action: () => void }>): Promise<void> {
  const menu = await Menu.new({ items: entries.map(({ id, enabled = true, action }) => ({ text: registry.get(id).label, enabled, action })) });
  await menu.popup();
}
