import { COMMANDS, isMac, type CommandId } from './commands';
import { element } from './statusbar';

interface Item {
  readonly id: CommandId;
  readonly icon: string;
  /** Shown next to the icon for commands an icon alone does not explain. */
  readonly text?: string;
}

const LEFT: ReadonlyArray<Item | '-'> = [
  { id: 'new', icon: 'new-file' },
  { id: 'open', icon: 'folder-opened' },
  { id: 'save', icon: 'save' },
  '-',
  { id: 'undo', icon: 'discard' },
  { id: 'redo', icon: 'redo' },
  { id: 'find', icon: 'search' },
  '-',
  { id: 'format', icon: 'list-tree', text: 'Formatieren' },
  { id: 'minify', icon: 'fold', text: 'Minifizieren' },
  { id: 'sortKeys', icon: 'sort-precedence' },
  '-',
  { id: 'filter', icon: 'filter' },
  { id: 'follow', icon: 'pulse' },
  '-',
  { id: 'compareTabs', icon: 'diff', text: 'Tabs vergleichen' },
  { id: 'compareClipboard', icon: 'clippy', text: 'Mit Zwischenablage' },
  '-',
  { id: 'hex', icon: 'file-binary', text: 'Hex' },
];
const RIGHT: ReadonlyArray<Item> = [{ id: 'settings', icon: 'settings-gear' }];

export class Toolbar {
  private readonly buttons = new Map<CommandId, HTMLButtonElement>();

  constructor(root: HTMLElement, run: (id: CommandId) => void) {
    root.setAttribute('role', 'toolbar');
    root.setAttribute('aria-label', 'Symbolleiste');
    const build = (item: Item | '-') => {
      if (item === '-') return element('span', 'toolbar-separator');
      const { label, keys } = COMMANDS[item.id];
      const button = element('button');
      button.append(element('span', `codicon codicon-${item.icon}`));
      if (item.text) button.append(element('span', 'toolbar-text', item.text));
      const name = label.replace(' …', '');
      button.title = keys ? `${name} (${displayKeys(keys)})` : name;
      button.setAttribute('aria-label', name);
      // Keeps the focus, so undo and search act on the side the user is working in.
      button.addEventListener('mousedown', (event) => event.preventDefault());
      button.addEventListener('click', () => run(item.id));
      this.buttons.set(item.id, button);
      return button;
    };
    root.append(...LEFT.map(build), element('span', 'toolbar-space'), ...RIGHT.map(build));
  }

  setPressed(id: CommandId, pressed: boolean): void {
    this.buttons.get(id)!.setAttribute('aria-pressed', String(pressed));
  }

  setEnabled(states: Partial<Record<CommandId, boolean>>): void {
    for (const [id, enabled] of Object.entries(states)) this.buttons.get(id as CommandId)!.disabled = !enabled;
  }
}

function displayKeys(keys: string): string {
  if (!isMac) return keys.replace('CmdOrCtrl', 'Strg').replace('Ctrl', 'Strg').replace('Shift', 'Umschalt');
  const symbols: Record<string, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', CmdOrCtrl: '⌘' };
  const parts = keys.split('+');
  const key = parts.pop()!;
  return Object.keys(symbols).filter((name) => parts.includes(name)).map((name) => symbols[name]).join('') + key;
}
