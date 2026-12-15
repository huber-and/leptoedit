import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { COMMANDS, Dispatcher, type CommandId } from './commands';
import { pickTabs } from './compare-picker';
import { confirmCloseTab, confirmDiscard } from './dialogs';
import { clipboardSource, Comparison, describeFormatError, DiffView, formatBothSides, tabSource } from './diff';
import type { CompareSource } from './diff';
import { detectLanguage, type LanguageId } from './detect';
import { loadFile, pickFiles, pickSavePath, readSettingsText, saveFile, writeSettings } from './files';
import { canFormat, minifyJson, type FormatError } from './format';
import { installMenu } from './menu';
import { modelText, monaco, replaceText, setupMonaco, textChunks } from './monaco-setup';
import { DEFAULT_SETTINGS, parseSettings, type Settings } from './settings';
import { editSettings } from './settings-dialog';
import { StatusBar } from './statusbar';
import { Toolbar } from './toolbar';
import { hasUnsavedText, Tabs, type DocumentTab, type Tab } from './tabs';

if (import.meta.env.DEV && !isTauri()) await import('../dev/mock-tauri');

const byId = (id: string) => document.getElementById(id)!;
const editorPane = byId('editor');
const diffPane = byId('diff');

let settings: Settings = { ...DEFAULT_SETTINGS };
let fontSize = settings.fontSize;

const statusBar = new StatusBar(byId('statusbar'), {
  onLanguage: (language) => {
    if (tabs.active.kind === 'document') tabs.setLanguage(tabs.active, language, true);
    editor.focus();
  },
  onToggleEol: () => {
    if (tabs.active.kind !== 'document') return;
    const { EndOfLineSequence } = monaco.editor;
    const { model } = tabs.active;
    model.pushEOL(model.getEOL() === '\n' ? EndOfLineSequence.CRLF : EndOfLineSequence.LF);
  },
});

const toolbar = new Toolbar(byId('toolbar'), run);

setupMonaco((error: FormatError) => statusBar.error(describeFormatError(error)));

const editorOptions = {
  automaticLayout: true,
  fontFamily: 'SF Mono, Menlo, Consolas, monospace',
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  quickSuggestions: false,
  wordBasedSuggestions: 'off',
  unicodeHighlight: { nonBasicASCII: false },
} satisfies monaco.editor.IEditorOptions & monaco.editor.IGlobalEditorOptions;

const editor = monaco.editor.create(editorPane, { ...editorOptions, model: null });
const diffView = new DiffView(diffPane, byId('comparebar'), editorOptions, {
  onCount: (count) => {
    if (tabs.active.kind === 'comparison') statusBar.showComparison(count);
  },
  onFormat: () => run('formatBoth'),
});

const tabs = new Tabs(byId('tabbar'), {
  onActivate: activateTab,
  onClose: (tab) => void closeTab(tab),
  onContentChange: () => {
    statusBar.clear();
    updateStatus();
  },
  onUnsavedChange: (unsaved) => void invoke('set_unsaved', { unsaved }),
});

function activateTab(tab: Tab, previous: Tab | undefined): void {
  if (previous?.kind === 'document') previous.viewState = editor.saveViewState();
  else if (previous) previous.viewState = diffView.editor.saveViewState();
  statusBar.clear();

  const isDocument = tab.kind === 'document';
  editorPane.hidden = !isDocument;
  diffPane.hidden = isDocument;
  if (isDocument) {
    diffView.hide();
    editor.setModel(tab.model);
    if (tab.viewState) editor.restoreViewState(tab.viewState);
    editor.focus();
  } else {
    editor.setModel(null);
    statusBar.showComparison(undefined);
    diffView.show(tab);
  }
  updateStatus();
}

function updateStatus(): void {
  const tab = tabs.active;
  const language = tab.kind === 'document' ? (tab.model.getLanguageId() as LanguageId) : undefined;
  toolbar.setEnabled({
    save: language !== undefined,
    format: language === undefined || canFormat(language),
    minify: language === 'json',
    compareTabs: tabs.documents.length > 1,
    compareClipboard: language !== undefined,
  });
  if (tab.kind !== 'document') return;
  const position = editor.getPosition() ?? { lineNumber: 1, column: 1 };
  statusBar.showDocument({
    language: tab.model.getLanguageId() as LanguageId,
    line: position.lineNumber,
    column: position.column,
    eol: tab.model.getEOL() === '\n' ? 'LF' : 'CRLF',
  });
}

editor.onDidChangeCursorPosition(updateStatus);
editor.onDidChangeModelLanguage(updateStatus);
editor.onDidPaste(({ range }) => {
  const tab = tabs.active;
  // The paste filled the whole document, so the tab was empty before (or fully replaced).
  if (tab.kind === 'document' && tab.model.getFullModelRange().equalsRange(range)) {
    tabs.setLanguage(tab, detectLanguage(modelText(tab.model)), false);
  }
});

// --- Files -------------------------------------------------------------------------------------

async function openPath(path: string): Promise<void> {
  const existing = tabs.documents.find((tab) => tab.path === path);
  if (existing) return tabs.activate(existing);
  const file = await loadFile(path);
  const replaced = tabs.active;
  const tab = tabs.addFile(path, file.name, file.text, file.bom);
  tabs.activate(tab);
  const isBlank = replaced.kind === 'document' && replaced.path === undefined && !hasUnsavedText(replaced);
  if (isBlank) tabs.remove(replaced);
  if (file.mixedEol) statusBar.info('Gemischte Zeilenenden werden beim Sichern vereinheitlicht.');
}

async function openPaths(paths: string[]): Promise<void> {
  const problems: string[] = [];
  for (const path of paths) {
    try {
      await openPath(path);
    } catch (error) {
      problems.push(`${path}: ${errorText(error)}`);
    }
  }
  if (problems.length) statusBar.error(`Öffnen fehlgeschlagen. ${problems.join(' ')}`);
}

/** Returns false when the user cancelled or writing failed. */
async function saveTab(tab: DocumentTab, askForPath: boolean): Promise<boolean> {
  const language = tab.model.getLanguageId() as LanguageId;
  const path = (!askForPath && tab.path) || (await pickSavePath(tab.title, language, tab.path));
  if (!path) return false;
  const version = tab.model.getAlternativeVersionId();
  try {
    tab.title = await saveFile(path, textChunks(tab.model), tab.bom);
  } catch (error) {
    statusBar.error(`Sichern fehlgeschlagen: ${errorText(error)}`);
    return false;
  }
  tab.path = path;
  tab.untitledNumber = undefined;
  tabs.markSaved(tab, version);
  statusBar.info('Gesichert');
  return true;
}

async function closeTab(tab: Tab): Promise<void> {
  if (hasUnsavedText(tab)) {
    if (tab.kind === 'comparison') {
      const text = 'Der geänderte Text aus der Zwischenablage geht verloren.';
      if (!(await confirmDiscard('Vergleich schließen', text))) return;
    } else {
      const choice = await confirmCloseTab(tab.title);
      if (choice === 'cancel') return;
      if (choice === 'save' && !(await saveTab(tab, false))) return;
    }
  }
  tabs.remove(tab);
}

// --- Settings ----------------------------------------------------------------------------------

async function loadSettings(): Promise<void> {
  try {
    const text = await readSettingsText();
    if (text === undefined) return applySettings({ ...DEFAULT_SETTINGS });
    const result = parseSettings(text);
    applySettings(result.settings);
    if (result.problems.length) statusBar.error(`Einstellungen ungültig: ${result.problems.join(', ')}`);
  } catch (error) {
    statusBar.error(`Einstellungen nicht lesbar: ${errorText(error)}`);
  }
}

async function changeSettings(): Promise<void> {
  const next = await editSettings(settings);
  if (next) {
    applySettings(next);
    await writeSettings(next);
    statusBar.info('Einstellungen gesichert');
  }
  focusedEditor().focus();
}

function applySettings(next: Settings): void {
  settings = next;
  setFontSize(next.fontSize);
  setWrap(next.wordWrap);
  // Monaco keeps these as global defaults for models created later. Existing models need a nudge.
  editor.updateOptions({ tabSize: next.tabSize, insertSpaces: true, detectIndentation: false });
  for (const model of monaco.editor.getModels()) model.updateOptions({ tabSize: next.tabSize, insertSpaces: true });
}

function setFontSize(size: number): void {
  fontSize = Math.min(40, Math.max(8, size));
  editor.updateOptions({ fontSize });
  diffView.editor.updateOptions({ fontSize });
}

function setWrap(wrap: boolean): void {
  settings.wordWrap = wrap;
  editor.updateOptions({ wordWrap: wrap ? 'on' : 'off' });
  diffView.editor.updateOptions({ diffWordWrap: wrap ? 'on' : 'off' });
}

// --- Formatting and comparing ------------------------------------------------------------------

async function formatActive(): Promise<void> {
  const tab = tabs.active;
  if (tab.kind === 'comparison') return formatComparison();
  statusBar.clear();
  if (!canFormat(tab.model.getLanguageId() as LanguageId)) {
    return statusBar.info('Formatieren ist für diese Sprache nicht verfügbar.');
  }
  await editor.getAction('editor.action.formatDocument')?.run();
}

function minifyActive(): void {
  const tab = tabs.active;
  if (tab.kind !== 'document' || tab.model.getLanguageId() !== 'json') {
    return statusBar.info('Minifizieren ist nur für JSON verfügbar.');
  }
  try {
    replaceText(tab.model, minifyJson(modelText(tab.model)));
  } catch (error) {
    statusBar.error(describeFormatError(error as FormatError));
  }
}

async function formatComparison(): Promise<void> {
  const tab = tabs.active;
  if (tab.kind !== 'comparison') return;
  const problems = await formatBothSides(tab.comparison, settings.tabSize);
  if (problems.length) statusBar.error(problems.join(' · '));
}

async function compareTabs(): Promise<void> {
  const { documents, active } = tabs;
  if (documents.length < 2) return statusBar.info('Zum Vergleichen werden zwei offene Tabs benötigt.');
  const picked = await pickTabs(documents, active.kind === 'document' ? active : undefined);
  if (picked) openComparison(tabSource(picked[0]), tabSource(picked[1]));
}

async function compareClipboard(): Promise<void> {
  const tab = tabs.active;
  if (tab.kind !== 'document') return statusBar.info('Bitte zuerst einen Text-Tab auswählen.');
  const clipboard = await clipboardSource();
  if (!clipboard) return statusBar.info('Die Zwischenablage enthält keinen Text.');
  openComparison(tabSource(tab), clipboard);
}

/** Monaco computes no differences beyond this size. */
const MAX_COMPARE_LENGTH = 50 * 1024 * 1024;

function openComparison(left: CompareSource, right: CompareSource): void {
  if ([left, right].some(({ model }) => model.getValueLength() > MAX_COMPARE_LENGTH)) {
    for (const source of [left, right]) if (source.ownedByComparison) source.model.dispose();
    return statusBar.info('Vergleichen ist nur bis 50 MB je Seite möglich.');
  }
  tabs.activate(tabs.addComparison(new Comparison(left, right)));
}

// --- Commands ----------------------------------------------------------------------------------

/** Undo and redo belong to a focused text field, for example in the find widget. */
function undoRedo(command: 'undo' | 'redo'): void {
  const focused = document.activeElement;
  if (focused?.closest('.find-widget, .quick-input-widget, dialog')) document.execCommand(command);
  else focusedEditor().trigger('menu', command, null);
}

function focusedEditor(): monaco.editor.ICodeEditor {
  if (tabs.active.kind === 'document') return editor;
  const original = diffView.editor.getOriginalEditor();
  return original.hasWidgetFocus() ? original : diffView.editor.getModifiedEditor();
}

function editorAction(id: string): void {
  const target = focusedEditor();
  target.focus();
  void target.getAction(id)?.run();
}

const ACTIONS: Record<CommandId, () => unknown> = {
  new: () => tabs.activate(tabs.addUntitled()),
  open: async () => openPaths(await pickFiles()),
  close: () => closeTab(tabs.active),
  save: () => (tabs.active.kind === 'document' ? saveTab(tabs.active, false) : undefined),
  saveAs: () => (tabs.active.kind === 'document' ? saveTab(tabs.active, true) : undefined),
  settings: changeSettings,
  quit: () => getCurrentWindow().close(),
  undo: () => undoRedo('undo'),
  redo: () => undoRedo('redo'),
  find: () => editorAction('actions.find'),
  replace: () => editorAction('editor.action.startFindReplaceAction'),
  format: formatActive,
  minify: minifyActive,
  compareTabs,
  compareClipboard,
  formatBoth: formatComparison,
  toggleLayout: () => tabs.active.kind === 'comparison' && diffView.toggleLayout(),
  nextDiff: () => tabs.active.kind === 'comparison' && diffView.go('next'),
  previousDiff: () => tabs.active.kind === 'comparison' && diffView.go('previous'),
  nextTab: () => tabs.step(1),
  previousTab: () => tabs.step(-1),
  toggleWrap: () => setWrap(!settings.wordWrap),
  zoomIn: () => setFontSize(fontSize + 1),
  zoomOut: () => setFontSize(fontSize - 1),
  zoomReset: () => setFontSize(settings.fontSize),
  palette: () => editorAction('editor.action.quickCommand'),
};

function run(id: CommandId): void {
  // Commands must not act on the page behind an open dialog.
  if (document.querySelector('dialog[open]') && id !== 'quit') return;
  Promise.resolve()
    .then(ACTIONS[id])
    .catch((error: unknown) => statusBar.error(errorText(error)));
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// --- Start -------------------------------------------------------------------------------------

tabs.activate(tabs.addUntitled());

const MONACO_OWN: ReadonlySet<CommandId> = new Set(['undo', 'redo', 'find', 'replace', 'format', 'palette']);
for (const [id, { label }] of Object.entries(COMMANDS) as [CommandId, { label: string }][]) {
  if (!MONACO_OWN.has(id)) editor.addAction({ id: `leptoedit.${id}`, label, run: () => run(id) });
}

const dispatcher = new Dispatcher(run);
const appWindow = getCurrentWindow();
let askingToQuit = false;
await appWindow.onCloseRequested(async (event) => {
  const unsaved = tabs.all.filter(hasUnsavedText);
  if (unsaved.length === 0) return;
  event.preventDefault();
  if (askingToQuit) return;
  askingToQuit = true;
  try {
    const text =
      unsaved.length === 1
        ? `„${unsaved[0]!.title}“ enthält nicht gesicherten Text. Verwerfen?`
        : `${unsaved.length} Tabs enthalten nicht gesicherten Text. Alle verwerfen?`;
    if (await confirmDiscard('Leptoedit beenden', text)) await appWindow.destroy();
  } finally {
    askingToQuit = false;
  }
});
await getCurrentWebview().onDragDropEvent(({ payload }) => {
  if (payload.type === 'over') return;
  const accepts = !document.querySelector('dialog[open]');
  document.body.classList.toggle('drop-target', accepts && payload.type === 'enter' && payload.paths.length > 0);
  // The backend adds dropped paths to the fs scope before this event arrives.
  if (accepts && payload.type === 'drop') void openPaths(payload.paths);
});
await loadSettings();
await installMenu((id) => dispatcher.fromMenu(id));
