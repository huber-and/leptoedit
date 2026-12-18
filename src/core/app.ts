import type { monaco } from './monaco-setup';
import type { Settings } from '../settings/settings';
import type { StatusBar } from '../ui/statusbar';
import type { Tabs } from './tabs';

/** What the parts of the page share. */
export interface App {
  settings: Settings;
  readonly editor: monaco.editor.IStandaloneCodeEditor;
  readonly statusBar: StatusBar;
  readonly tabs: Tabs;
  /** Brings the toolbar and the status bar in line with the active tab. */
  updateStatus(): void;
  /** Changes settings and stores them. */
  remember(change: Partial<Settings>): void;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
