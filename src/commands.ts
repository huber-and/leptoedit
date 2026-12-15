export type CommandId =
  | 'new' | 'open' | 'close' | 'save' | 'saveAs' | 'settings' | 'quit'
  | 'undo' | 'redo' | 'find' | 'replace'
  | 'format' | 'minify' | 'sortKeys' | 'convert'
  | 'base64Encode' | 'base64Decode' | 'urlEncode' | 'urlDecode' | 'jwtDecode'
  | 'filter' | 'foldTraces' | 'follow' | 'reload'
  | 'compareTabs' | 'compareClipboard' | 'formatBoth' | 'toggleLayout' | 'nextDiff' | 'previousDiff'
  | 'nextTab' | 'previousTab' | 'toggleWrap' | 'hex' | 'zoomIn' | 'zoomOut' | 'zoomReset' | 'palette';

export interface Command {
  readonly label: string;
  /** Tauri accelerator syntax. */
  readonly keys?: string;
  /** Monaco handles these itself: shown in the menu, not bound a second time. */
  readonly nativeKeys?: boolean;
}

export const COMMANDS: Record<CommandId, Command> = {
  new: { label: 'Neuer Tab', keys: 'CmdOrCtrl+N' },
  open: { label: 'Öffnen …', keys: 'CmdOrCtrl+O' },
  close: { label: 'Tab schließen', keys: 'CmdOrCtrl+W' },
  save: { label: 'Sichern', keys: 'CmdOrCtrl+S' },
  saveAs: { label: 'Sichern unter …', keys: 'CmdOrCtrl+Shift+S' },
  settings: { label: 'Einstellungen …', keys: 'CmdOrCtrl+,' },
  quit: { label: 'Leptoedit beenden', keys: 'CmdOrCtrl+Q' },
  undo: { label: 'Rückgängig', keys: 'CmdOrCtrl+Z', nativeKeys: true },
  redo: { label: 'Wiederholen', keys: 'CmdOrCtrl+Shift+Z', nativeKeys: true },
  find: { label: 'Suchen …', keys: 'CmdOrCtrl+F', nativeKeys: true },
  replace: { label: 'Ersetzen …' },
  format: { label: 'Dokument formatieren', keys: 'Shift+Alt+F' },
  minify: { label: 'JSON minifizieren' },
  sortKeys: { label: 'Schlüssel sortieren (JSON, YAML)' },
  convert: { label: 'JSON ↔ YAML umwandeln' },
  base64Encode: { label: 'Base64 kodieren' },
  base64Decode: { label: 'Base64 dekodieren' },
  urlEncode: { label: 'URL kodieren' },
  urlDecode: { label: 'URL dekodieren' },
  jwtDecode: { label: 'JWT anzeigen' },
  filter: { label: 'Zeilen filtern …', keys: 'CmdOrCtrl+Shift+L' },
  foldTraces: { label: 'Stacktraces ein-/ausklappen' },
  follow: { label: 'Datei live mitlesen' },
  reload: { label: 'Neu von der Platte laden' },
  compareTabs: { label: 'Tabs vergleichen …', keys: 'CmdOrCtrl+Shift+D' },
  compareClipboard: { label: 'Mit Zwischenablage vergleichen', keys: 'CmdOrCtrl+Alt+D' },
  formatBoth: { label: 'Beide Seiten formatieren' },
  toggleLayout: { label: 'Nebeneinander / Inline umschalten' },
  nextDiff: { label: 'Nächster Unterschied', keys: 'F7' },
  previousDiff: { label: 'Vorheriger Unterschied', keys: 'Shift+F7' },
  nextTab: { label: 'Nächster Tab', keys: 'Ctrl+Tab' },
  previousTab: { label: 'Vorheriger Tab', keys: 'Ctrl+Shift+Tab' },
  toggleWrap: { label: 'Zeilenumbruch umschalten' },
  hex: { label: 'Hex-Ansicht umschalten', keys: 'CmdOrCtrl+Shift+H' },
  zoomIn: { label: 'Schrift vergrößern' },
  zoomOut: { label: 'Schrift verkleinern' },
  zoomReset: { label: 'Schriftgröße zurücksetzen' },
  palette: { label: 'Befehlspalette', keys: 'F1', nativeKeys: true },
};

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

  constructor(private readonly run: (id: CommandId) => void) {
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
    for (const [id, { keys, nativeKeys }] of Object.entries(COMMANDS) as [CommandId, Command][]) {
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
