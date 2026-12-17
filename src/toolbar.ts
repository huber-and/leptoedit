import { t } from './i18n';
import { COMMANDS, isMac, type CommandId } from './commands';
import { element } from './statusbar';

interface Item {
  readonly id: CommandId;
  readonly icon: string;
}

const LEFT: ReadonlyArray<Item | '-'> = [
  { id: 'new', icon: 'new-file' },
  { id: 'open', icon: 'folder-opened' },
  { id: 'openKube', icon: 'cloud-download' },
  { id: 'save', icon: 'save' },
  { id: 'reload', icon: 'refresh' },
  '-',
  { id: 'undo', icon: 'discard' },
  { id: 'redo', icon: 'redo' },
  { id: 'find', icon: 'search' },
  '-',
  { id: 'format', icon: 'list-tree' },
  { id: 'minify', icon: 'fold' },
  { id: 'sortKeys', icon: 'sort-precedence' },
  '-',
  { id: 'filter', icon: 'filter' },
  { id: 'readableLog', icon: 'eye' },
  { id: 'foldTraces', icon: 'collapse-all' },
  { id: 'follow', icon: 'pulse' },
  '-',
  { id: 'compareTabs', icon: 'diff' },
  { id: 'compareClipboard', icon: 'clippy' },
  '-',
  { id: 'hex', icon: 'file-binary' },
];
const RIGHT: ReadonlyArray<Item> = [{ id: 'settings', icon: 'settings-gear' }];

export class Toolbar {
  private readonly buttons = new Map<CommandId, HTMLButtonElement>();

  constructor(root: HTMLElement, run: (id: CommandId) => void) {
    root.setAttribute('role', 'toolbar');
    root.setAttribute('aria-label', t('Symbolleiste', 'Toolbar'));
    const build = (item: Item | '-') => {
      if (item === '-') return element('span', 'toolbar-separator');
      const { label, keys } = COMMANDS[item.id];
      const button = element('button');
      button.dataset.command = item.id;
      button.append(element('span', `codicon codicon-${item.icon}`));
      const name = label.replace(' …', '');
      // Drawn by the stylesheet: quicker than a system tooltip, and it also works for disabled buttons.
      button.dataset.tip = keys ? `${name} (${displayKeys(keys)})` : name;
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
  if (!isMac) return keys.replace('CmdOrCtrl', t('Strg', 'Ctrl')).replace('Ctrl', t('Strg', 'Ctrl')).replace('Shift', t('Umschalt', 'Shift'));
  const symbols: Record<string, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', CmdOrCtrl: '⌘' };
  const parts = keys.split('+');
  const key = parts.pop()!;
  return Object.keys(symbols).filter((name) => parts.includes(name)).map((name) => symbols[name]).join('') + key;
}
