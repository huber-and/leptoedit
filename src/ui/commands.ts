import type { Comparison } from '../compare/diff';
import type { DocumentTab, FileTab } from '../core/tabs';
import type { LanguageId } from '../languages/detect';

export type CommandId = string;

/** The menus of the app, in this order. `app` exists on macOS only, `help` elsewhere. */
export type MenuId = 'app' | 'file' | 'edit' | 'convert' | 'log' | 'compare' | 'kube' | 'view' | 'window' | 'help';

/** What a command can look at to tell whether it can do something. */
export interface CommandContext {
  readonly tab: FileTab;
  readonly document: DocumentTab | undefined;
  readonly language: LanguageId | undefined;
  /** A text tab whose text may change. */
  readonly editable: boolean;
  readonly tabCount: number;
}

/** A place in a menu or the toolbar. Groups are separated by a line, `order` sorts within a group. */
export interface Place {
  readonly group: number;
  readonly order: number;
}

/** One command, brought by the part of the app it belongs to. */
export interface Command {
  readonly id: CommandId;
  readonly label: string;
  /** Tauri accelerator syntax. */
  readonly keys?: string;
  /** Monaco handles the keys itself: shown in the menu, not bound a second time, and no editor action of ours. */
  readonly nativeKeys?: boolean;
  readonly run: () => unknown;
  /** Without it, the command can always do something. */
  readonly enabled?: (context: CommandContext) => boolean;
  /** Shows a toolbar button as pressed. */
  readonly pressed?: (context: CommandContext) => boolean;
  /** Works while the comparison is open; a function tells whether it can do something there. */
  readonly inComparison?: true | ((comparison: Comparison) => boolean);
  /** Also runs while a dialog is open. */
  readonly overDialogs?: true;
  readonly menu?: Place & { readonly in: MenuId };
  readonly toolbar?: Place & { readonly icon: string; readonly right?: true };
  /** Listed in the command palette unless false; `contextMenu` adds it to the editor's context menu as well. */
  readonly editorAction?: false | { readonly contextMenu: { readonly precondition: string } };
}

/** Which commands can do something right now. Those that are missing always can. */
export type CommandStates = Partial<Record<CommandId, boolean>>;

/** All commands of the app. The parts add theirs at the start; menu, toolbar, keys and palette are built from it. */
export class CommandRegistry {
  private readonly commands = new Map<CommandId, Command>();

  add(...commands: readonly Command[]): void {
    for (const command of commands) {
      if (this.commands.has(command.id)) throw new Error(`Command ${command.id} is there twice`);
      this.commands.set(command.id, command);
    }
  }

  get(id: CommandId): Command {
    const command = this.commands.get(id);
    if (!command) throw new Error(`No command ${id}`);
    return command;
  }

  get all(): Command[] {
    return [...this.commands.values()];
  }

  states(context: CommandContext): CommandStates {
    return Object.fromEntries(this.all.map(({ id, enabled }) => [id, enabled?.(context) ?? true]));
  }

  /** In the comparison only its own commands work. */
  comparisonStates(comparison: Comparison): CommandStates {
    return Object.fromEntries(this.all.map(({ id, inComparison }) => [id, typeof inComparison === 'function' ? inComparison(comparison) : inComparison === true]));
  }

  /** Commands of a menu or the toolbar, sorted, with '-' between groups. */
  placed<T extends 'menu' | 'toolbar'>(where: T, filter: (place: NonNullable<Command[T]>) => boolean): Array<Command | '-'> {
    const found = this.all
      .filter((command) => command[where] && filter(command[where] as NonNullable<Command[T]>))
      .sort((a, b) => a[where]!.group - b[where]!.group || a[where]!.order - b[where]!.order);
    return found.flatMap((command, index) => (index > 0 && found[index - 1]![where]!.group !== command[where]!.group ? ['-' as const, command] : [command]));
  }
}

export const isMac = navigator.userAgent.includes('Mac');

export function matchesKeys(event: KeyboardEvent, keys: string): boolean {
  const parts = keys.split('+');
  const key = parts.pop()!;
  const cmdOrCtrl = parts.includes('CmdOrCtrl');
  if (event.metaKey !== (cmdOrCtrl && isMac)) return false;
  if (event.ctrlKey !== (parts.includes('Ctrl') || (cmdOrCtrl && !isMac))) return false;
  if (event.shiftKey !== parts.includes('Shift') || event.altKey !== parts.includes('Alt')) return false;
  if (event.key.toLowerCase() === key.toLowerCase()) return true;
  // With Alt held, macOS reports a special character instead of the letter.
  return event.altKey && event.code === `Key${key}`;
}

/**
 * Shortcuts are bound in the page and shown in the native menu. WebViews differ in which of the
 * two sees a key first, and some report it to both, so a second report from the other side is dropped.
 */
export class Dispatcher {
  private last?: { id: CommandId; origin: 'menu' | 'key'; time: number };

  constructor(
    private readonly registry: CommandRegistry,
    private readonly run: (id: CommandId) => void,
  ) {
    window.addEventListener('keydown', (event) => this.onKey(event), true);
  }

  fromMenu(id: CommandId): void {
    this.dispatch(id, 'menu');
  }

  /** For views that handle a key themselves but must not collide with the menu. */
  fromKey(id: CommandId): void {
    this.dispatch(id, 'key');
  }

  private onKey(event: KeyboardEvent): void {
    for (const { id, keys, nativeKeys } of this.registry.all) {
      if (!keys || nativeKeys || !matchesKeys(event, keys)) continue;
      event.preventDefault();
      event.stopPropagation();
      this.dispatch(id, 'key');
      return;
    }
  }

  private dispatch(id: CommandId, origin: 'menu' | 'key'): void {
    const now = performance.now();
    if (this.last && this.last.id === id && this.last.origin !== origin && now - this.last.time < 250) return;
    this.last = { id, origin, time: now };
    this.run(id);
  }
}
