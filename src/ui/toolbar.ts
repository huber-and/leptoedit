import { t } from '../core/i18n';
import { isMac, type Command, type CommandId, type CommandRegistry, type CommandStates } from './commands';
import { element } from './statusbar';

export class Toolbar {
  private readonly buttons = new Map<CommandId, HTMLButtonElement>();

  constructor(root: HTMLElement, registry: CommandRegistry, run: (id: CommandId) => void) {
    root.setAttribute('role', 'toolbar');
    root.setAttribute('aria-label', t('Symbolleiste', 'Toolbar'));
    const build = (item: Command | '-') => {
      if (item === '-') return element('span', 'toolbar-separator');
      const { id, label, keys } = item;
      const button = element('button');
      button.dataset.command = id;
      button.append(element('span', `codicon codicon-${item.toolbar!.icon}`));
      const name = label.replace(' …', '');
      // Drawn by the stylesheet: quicker than a system tooltip, and it also works for disabled buttons.
      button.dataset.tip = keys ? `${name} (${displayKeys(keys)})` : name;
      button.setAttribute('aria-label', name);
      // Keeps the focus, so undo and search act on the side the user is working in.
      button.addEventListener('mousedown', (event) => event.preventDefault());
      button.addEventListener('click', () => run(id));
      this.buttons.set(id, button);
      return button;
    };
    const left = registry.placed('toolbar', (place) => !place.right);
    const right = registry.placed('toolbar', (place) => place.right === true);
    root.append(...left.map(build), element('span', 'toolbar-space'), ...right.map(build));
  }

  setPressed(id: CommandId, pressed: boolean): void {
    this.buttons.get(id)!.setAttribute('aria-pressed', String(pressed));
  }

  setEnabled(states: CommandStates): void {
    for (const [id, button] of this.buttons) button.disabled = states[id] === false;
  }
}

function displayKeys(keys: string): string {
  if (!isMac) return keys.replace('CmdOrCtrl', t('Strg', 'Ctrl')).replace('Ctrl', t('Strg', 'Ctrl')).replace('Shift', t('Umschalt', 'Shift'));
  const symbols: Record<string, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', CmdOrCtrl: '⌘' };
  const parts = keys.split('+');
  const key = parts.pop()!;
  return Object.keys(symbols).filter((name) => parts.includes(name)).map((name) => symbols[name]).join('') + key;
}
