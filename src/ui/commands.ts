import { t } from '../core/i18n';

export type CommandId =
  | 'new' | 'open' | 'openKube' | 'close' | 'closeOthers' | 'closeAll' | 'save' | 'saveAs' | 'settings' | 'checkUpdates' | 'quit'
  | 'undo' | 'redo' | 'find' | 'replace'
  | 'format' | 'minify' | 'sortKeys' | 'sortKeysBy' | 'sortLevel' | 'newSortFormat' | 'convert'
  | 'base64Encode' | 'base64Decode' | 'urlEncode' | 'urlDecode' | 'jwtDecode'
  | 'filter' | 'readableLog' | 'foldTraces' | 'follow' | 'reload'
  | 'compareTabs' | 'compareClipboard' | 'formatBoth' | 'toggleLayout' | 'nextDiff' | 'previousDiff'
  | 'editEntry' | 'writeEntry' | 'kubeBackups'
  | 'nextTab' | 'previousTab' | 'toggleWrap' | 'hex' | 'zoomIn' | 'zoomOut' | 'zoomReset' | 'palette';

/** Which commands can do something right now. Those that are missing always can. */
export type CommandStates = Partial<Record<CommandId, boolean>>;

export interface Command {
  readonly label: string;
  /** Tauri accelerator syntax. */
  readonly keys?: string;
  /** Monaco handles these itself: shown in the menu, not bound a second time. */
  readonly nativeKeys?: boolean;
}

export const COMMANDS: Record<CommandId, Command> = {
  new: { label: t('Neuer Tab', 'New Tab'), keys: 'CmdOrCtrl+N' },
  open: { label: t('Öffnen …', 'Open …'), keys: 'CmdOrCtrl+O' },
  openKube: { label: t('Aus Kubernetes öffnen …', 'Open from Kubernetes …') },
  close: { label: t('Tab schließen', 'Close Tab'), keys: 'CmdOrCtrl+W' },
  closeOthers: { label: t('Andere Tabs schließen', 'Close Other Tabs') },
  closeAll: { label: t('Alle Tabs schließen', 'Close All Tabs') },
  save: { label: t('Sichern', 'Save'), keys: 'CmdOrCtrl+S' },
  saveAs: { label: t('Sichern unter …', 'Save As …'), keys: 'CmdOrCtrl+Shift+S' },
  settings: { label: t('Einstellungen …', 'Settings …'), keys: 'CmdOrCtrl+,' },
  checkUpdates: { label: t('Nach Updates suchen …', 'Check for Updates …') },
  quit: { label: t('NabuEdit beenden', 'Quit NabuEdit'), keys: 'CmdOrCtrl+Q' },
  undo: { label: t('Rückgängig', 'Undo'), keys: 'CmdOrCtrl+Z', nativeKeys: true },
  redo: { label: t('Wiederholen', 'Redo'), keys: 'CmdOrCtrl+Shift+Z', nativeKeys: true },
  find: { label: t('Suchen …', 'Find …'), keys: 'CmdOrCtrl+F', nativeKeys: true },
  replace: { label: t('Ersetzen …', 'Replace …') },
  format: { label: t('Dokument formatieren', 'Format Document'), keys: 'Shift+Alt+F' },
  minify: { label: t('JSON minifizieren', 'Minify JSON') },
  sortKeys: { label: t('Schlüssel sortieren (JSON, YAML)', 'Sort Keys (JSON, YAML)') },
  sortKeysBy: { label: t('Schlüssel sortieren nach …', 'Sort Keys by …') },
  sortLevel: { label: t('Ebene am Cursor sortieren (JSON, YAML)', 'Sort Level at the Cursor (JSON, YAML)') },
  newSortFormat: { label: t('Neues Sortierformat …', 'New Sort Format …') },
  convert: { label: t('JSON ↔ YAML umwandeln', 'Convert JSON ↔ YAML') },
  base64Encode: { label: t('Base64 kodieren', 'Encode Base64') },
  base64Decode: { label: t('Base64 dekodieren', 'Decode Base64') },
  urlEncode: { label: t('URL kodieren', 'Encode URL') },
  urlDecode: { label: t('URL dekodieren', 'Decode URL') },
  jwtDecode: { label: t('JWT anzeigen', 'Show JWT') },
  filter: { label: t('Zeilen filtern …', 'Filter Lines …'), keys: 'CmdOrCtrl+Shift+L' },
  readableLog: { label: t('Lesbare Ansicht (logfmt, JSON, klog)', 'Readable View (logfmt, JSON, klog)') },
  foldTraces: { label: t('Stacktraces ein-/ausklappen', 'Fold/Unfold Stack Traces') },
  follow: { label: t('Live mitlesen', 'Follow') },
  reload: { label: t('Neu laden', 'Reload') },
  compareTabs: { label: t('Tabs vergleichen …', 'Compare Tabs …'), keys: 'CmdOrCtrl+Shift+D' },
  compareClipboard: { label: t('Mit Zwischenablage vergleichen', 'Compare with Clipboard'), keys: 'CmdOrCtrl+Alt+D' },
  formatBoth: { label: t('Beide Seiten formatieren', 'Format Both Sides') },
  toggleLayout: { label: t('Nebeneinander / Inline umschalten', 'Toggle Side by Side / Inline') },
  nextDiff: { label: t('Nächster Unterschied', 'Next Difference'), keys: 'F7' },
  previousDiff: { label: t('Vorheriger Unterschied', 'Previous Difference'), keys: 'Shift+F7' },
  editEntry: { label: t('Eintrag bearbeiten / Bearbeiten beenden', 'Edit Entry / Stop Editing') },
  writeEntry: { label: t('In den Cluster schreiben …', 'Write to Cluster …') },
  kubeBackups: { label: t('Cluster-Backups …', 'Cluster Backups …') },
  nextTab: { label: t('Nächster Tab', 'Next Tab'), keys: 'Ctrl+Tab' },
  previousTab: { label: t('Vorheriger Tab', 'Previous Tab'), keys: 'Ctrl+Shift+Tab' },
  toggleWrap: { label: t('Zeilenumbruch umschalten', 'Toggle Line Wrapping') },
  hex: { label: t('Hex-Ansicht umschalten', 'Toggle Hex View'), keys: 'CmdOrCtrl+Shift+H' },
  zoomIn: { label: t('Schrift vergrößern', 'Increase Font Size') },
  zoomOut: { label: t('Schrift verkleinern', 'Decrease Font Size') },
  zoomReset: { label: t('Schriftgröße zurücksetzen', 'Reset Font Size') },
  palette: { label: t('Befehlspalette', 'Command Palette'), keys: 'F1', nativeKeys: true },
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
