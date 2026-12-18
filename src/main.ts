import { invoke } from '@tauri-apps/api/core';
import { join } from '@tauri-apps/api/path';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { errorText, type App } from './core/app';
import { createAppearance } from './core/appearance';
import { COMMANDS, Dispatcher, type CommandId, type CommandStates } from './ui/commands';
import { createComparing } from './compare/comparing';
import { detectLanguage, type LanguageId } from './languages/detect';
import { askUpdateCheck, confirmDiscard } from './ui/dialogs';
import { CompareDialog, type Comparison, describeFormatError } from './compare/diff';
import { createDocumentView } from './core/document-view';
import { createDocuments, type Documents } from './documents/documents';
import { pickFiles, readSettingsText, writeSettings } from './documents/files';
import { monospaceFonts } from './platform/fonts';
import { canFormat, type FormatError, type FormatOptions } from './format/format';
import { HexView } from './hex/hex-view';
import { chooseLocale, locale, t } from './core/i18n';
import { FilterBar } from './logs/log-view';
import { Kube } from './kube/kube';
import { createKubeEdit } from './kube/kube-edit';
import { createKubeTabs } from './kube/kube-tabs';
import { canFollow, createLogs, isLog } from './logs/logs';
import { installMenu, MenuStates, showTabMenu } from './ui/menu';
import { modelText, monaco, setupMonaco } from './core/monaco-setup';
import { RecentFiles } from './documents/recent';
import { DEFAULT_SETTINGS, parseSettings, type Settings } from './settings/settings';
import { editSettings } from './settings/settings-dialog';
import { StatusBar } from './ui/statusbar';
import { hasUnsavedText, isLocked, Tabs, type FileTab } from './core/tabs';
import { createTextActions } from './format/text-actions';
import { formatFileName, loadSortLibrary, moveOldSortOrders, openSortFolder, templateText, type SortLibrary } from './sort/sort-library';
import { createSortPanel } from './sort/sort-panel';
import { pickTemplate } from './sort/sort-picker';
import { Toolbar } from './ui/toolbar';
import { decodeBase64, decodeUrl, encodeBase64 } from './format/transform';
import { Updates } from './platform/updates';

const byId = (id: string) => document.getElementById(id)!;
const editorPane = byId('editor');
const hexPane = byId('hex');

const statusBar = new StatusBar(byId('statusbar'), {
  onLanguage: (language) => {
    if (tabs.active.kind === 'document') {
      tabs.setLanguage(tabs.active, language, true);
      if (tabs.active.lens) monaco.editor.setModelLanguage(tabs.active.lens.view.model, language);
      logs.applyLogSwitches(tabs.active);
    }
    editor.focus();
  },
  onEncoding: (encoding) => {
    documents.changeEncoding(encoding)
      .catch((error: unknown) => statusBar.error(errorText(error)))
      .finally(() => {
        // The list shows the picked entry even when nothing changed.
        updateStatus();
        if (tabs.active.kind === 'hex') hexView.focus();
        else editor.focus();
      });
  },
  onUpdate: () => void updates.install().catch((error: unknown) => statusBar.error(errorText(error))),
  onToggleEol: () => {
    if (tabs.active.kind !== 'document') return;
    const { EndOfLineSequence } = monaco.editor;
    const { model } = tabs.active;
    if (isLocked(tabs.active)) return;
    model.pushEOL(model.getEOL() === '\n' ? EndOfLineSequence.CRLF : EndOfLineSequence.LF);
  },
});

const toolbar = new Toolbar(byId('toolbar'), run);
const menuStates = new MenuStates();
/** The commands that work while the comparison is open. */
const IN_COMPARISON: ReadonlySet<CommandId> = new Set([
  'close', 'save', 'undo', 'redo', 'find', 'replace', 'format', 'formatBoth', 'toggleLayout', 'nextDiff', 'previousDiff',
  'toggleWrap', 'zoomIn', 'zoomOut', 'zoomReset', 'palette',
]);

const formatOptions = (): FormatOptions => ({
  tabSize: app.settings.tabSize,
  useTabs: app.settings.useTabs,
  width: app.settings.formatWidth,
});

setupMonaco(formatOptions, (error: FormatError) => statusBar.error(describeFormatError(error)));

const editorOptions = {
  automaticLayout: true,
  scrollBeyondLastLine: false,
  // A long log has more stack traces than the default of 5000 allows.
  foldingMaximumRegions: 65000,
  quickSuggestions: false,
  wordBasedSuggestions: 'off',
  unicodeHighlight: { nonBasicASCII: false },
} satisfies monaco.editor.IEditorOptions & monaco.editor.IGlobalEditorOptions;

const editor = monaco.editor.create(editorPane, { ...editorOptions, model: null });
const compareDialog = new CompareDialog(byId('compare') as HTMLDialogElement, byId('comparebar'), byId('diff'), editorOptions, {
  onCount: (count) => {
    if (comparing.current) statusBar.showComparison(count);
  },
  onFormat: () => run('formatBoth'),
  onSave: () => run('save'),
  onClose: () => run('close'),
  onHint: (text) => statusBar.info(text),
});

const hexView = new HexView(hexPane, byId('hexbar'), {
  onCommand: (id) => dispatcher.fromKey(id),
  onStatus: () => {
    if (tabs.active.kind === 'hex' && !comparing.current) statusBar.showHex(hexView.describe());
  },
  onMessage: (text) => statusBar.info(text),
});

const filterBar = new FilterBar(byId('filterbar'), {
  onChange: (input) => {
    if (tabs.active.kind === 'document') logs.applyFilter(tabs.active, input);
  },
  onClose: () => {
    if (tabs.active.kind === 'document') logs.closeFilter(tabs.active);
  },
});

const tabs = new Tabs(byId('tabbar'), byId('tablist') as HTMLSelectElement, {
  onActivate: activateTab,
  onClose: (tab) => void documents.closeTab(tab),
  onMenu: (tab) => {
    const others = () => tabs.all.filter((other) => other !== tab);
    showTabMenu([
      { id: 'close', action: () => void documents.closeTab(tab) },
      { id: 'closeOthers', enabled: others().length > 0, action: () => void documents.closeTabs(others()) },
      { id: 'closeAll', action: () => void documents.closeTabs([...tabs.all]) },
    ]).catch((error: unknown) => statusBar.error(errorText(error)));
  },
  onContentChange: () => {
    statusBar.clear();
    updateStatus();
  },
  onRemoved: (tab) => {
    updateStatus();
    if (!tab.path) return;
    // Lets `nabuedit --wait` return, unless the file only moved to the other view.
    if (!tabs.all.some(({ path }) => path === tab.path)) void invoke('release_waiters', { path: tab.path });
  },
  mustConfirm: (tab) => documents.mustConfirm(tab),
  unsavedElsewhere: () => (comparing.current?.hasUnsavedText() ?? false) || kubeEdit.hasBackups(),
  onUnsavedChange: (unsaved) => void invoke('set_unsaved', { unsaved }),
});

const app: App = { settings: { ...DEFAULT_SETTINGS }, editor, statusBar, tabs, updateStatus, remember };
const view = createDocumentView(app);
const kube = new Kube(() => app.settings);
const logs = createLogs(app, view, filterBar, kube, (tab) => documents.reloadTab(tab));
let sortLibrary: SortLibrary | undefined;
const textActions = createTextActions(app, formatOptions, () => sortLibrary?.orders ?? []);
const documents: Documents = createDocuments(app, {
  logs, textActions, hexView, view, kube, recentFiles: () => recentFiles, comparing: () => comparing,
  saved: (path) => {
    if (sortLibrary?.folder && path.startsWith(sortLibrary.folder)) void readSortFormats(true);
  },
});
const comparing = createComparing(app, { dialog: compareDialog, logs, documents, hexView, formatOptions });
const kubeEdit = createKubeEdit(app, { kube, documents, view, bar: byId('clusterbar') });
const kubeTabs = createKubeTabs(app, kube, documents);
const appearance = createAppearance(app, { compareDialog, hexView, view, logs });

function newTab(): void {
  const tab = tabs.addUntitled();
  if (app.settings.newFileEol === 'crlf') tab.model.setEOL(monaco.editor.EndOfLineSequence.CRLF);
  tabs.activate(tab);
}

function activateTab(tab: FileTab, previous: FileTab | undefined): void {
  if (previous?.kind === 'document') {
    previous.viewState = editor.saveViewState();
    previous.leftAtEnd = isLog(previous) && view.isAtEnd();
    logs.stopFollowing(previous);
  }
  statusBar.clear();

  editorPane.hidden = tab.kind !== 'document';
  hexPane.hidden = tab.kind !== 'hex';
  if (tab.kind !== 'hex') hexView.hide();
  if (tab.kind !== 'document' || !tab.filter) filterBar.hide();
  if (tab.kind === 'hex') {
    editor.setModel(null);
    hexView.show(tab);
  } else {
    const fold = isLog(tab) && app.settings.foldTraces;
    const foldChanged = fold !== (tab.tracesFolded ?? false);
    tab.tracesFolded = fold;
    if (logs.shouldFollow(tab)) logs.startFollowing(tab);
    logs.refreshView(tab);
    view.showDocument(tab);
    if (tab.filter) filterBar.show(tab);
    let atEnd: boolean | undefined;
    if (tab.viewState) {
      editor.restoreViewState(tab.viewState);
      atEnd = tab.leftAtEnd;
      if (atEnd) view.scrollToEnd();
    } else {
      atEnd = isLog(tab) && (tab.path !== undefined || tab.origin !== undefined);
      if (atEnd) view.goToEnd();
    }
    // At the end, traces that came in meanwhile may still be open. Elsewhere the ones opened by hand stay open.
    if (foldChanged || (fold && atEnd)) void view.foldTraces(fold).then(() => atEnd && tab === tabs.active && view.scrollToEnd());
    editor.focus();
  }
  updateStatus();
}

/** Commands that do nothing in the active tab, for the toolbar and the menu alike. */
function commandStates(): CommandStates {
  const tab = tabs.active;
  const document = tab.kind === 'document' ? tab : undefined;
  const language = document?.model.getLanguageId() as LanguageId | undefined;
  const fromCluster = document?.origin !== undefined;
  const editable = document !== undefined && !isLocked(document);
  const structured = (language === 'json' || language === 'yaml') && editable;
  return {
    save: !fromCluster && !document?.follower,
    reload: tab.outdated === true || fromCluster,
    closeOthers: tabs.all.length > 1,
    replace: document !== undefined,
    palette: document !== undefined,
    format: language !== undefined && canFormat(language) && editable,
    minify: language === 'json' && editable,
    sortKeys: structured,
    sortKeysBy: structured,
    sortLevel: structured,
    convert: structured,
    base64Encode: editable,
    base64Decode: editable,
    urlEncode: editable,
    urlDecode: editable,
    jwtDecode: document !== undefined,
    filter: document !== undefined,
    foldTraces: language === 'log',
    readableLog: language === 'log',
    follow: document !== undefined && canFollow(document),
    compareTabs: tabs.all.length > 1,
    compareClipboard: document !== undefined,
    formatBoth: false,
    toggleLayout: false,
    nextDiff: false,
    previousDiff: false,
    editEntry: document?.origin?.key !== undefined,
    writeEntry: document?.editing !== undefined && hasUnsavedText(document),
  };
}

/** The comparison has its own set of commands, see `run`. */
function comparisonStates({ canFormat, canSave }: Comparison): CommandStates {
  const ids = Object.keys(COMMANDS) as CommandId[];
  return { ...Object.fromEntries(ids.map((id) => [id, id === 'quit' || IN_COMPARISON.has(id)])), save: canSave, format: canFormat, formatBoth: canFormat };
}

function updateStatus(): void {
  const tab = tabs.active;
  const language = tab.kind === 'document' ? (tab.model.getLanguageId() as LanguageId) : undefined;
  kubeEdit.updateBar();
  const states = commandStates();
  toolbar.setEnabled(states);
  menuStates.set(comparing.current ? comparisonStates(comparing.current) : states);
  toolbar.setPressed('hex', tab.kind === 'hex');
  toolbar.setPressed('filter', tab.kind === 'document' && tab.filter !== undefined);
  toolbar.setPressed('foldTraces', language === 'log' && tab.kind === 'document' && tab.tracesFolded === true);
  toolbar.setPressed('readableLog', language === 'log' && app.settings.readableLogs);
  toolbar.setPressed('follow', tab.kind === 'document' && tab.follower !== undefined);
  if (comparing.current) return;
  if (tab.kind === 'hex') statusBar.showHex(hexView.describe());
  if (tab.kind !== 'document') return;
  const position = editor.getPosition() ?? { lineNumber: 1, column: 1 };
  statusBar.showDocument({
    language: tab.model.getLanguageId() as LanguageId,
    line: tab.lens?.view.sourceLine(position.lineNumber) ?? position.lineNumber,
    column: position.column,
    encoding: tab.encoding,
    eol: tab.model.getEOL() === '\n' ? 'LF' : 'CRLF',
  });
}

// A context menu of the comparison lies in this editor and leaves the focus here when it closes.
editor.onDidFocusEditorText(() => comparing.current && compareDialog.focus());
editor.onDidChangeCursorPosition(updateStatus);
editor.onDidChangeModelLanguage(updateStatus);
editor.onDidPaste(({ range }) => {
  const tab = tabs.active;
  // The paste filled the whole document, so the tab was empty before (or fully replaced).
  if (tab.kind === 'document' && tab.model.getFullModelRange().equalsRange(range)) {
    tabs.setLanguage(tab, detectLanguage(modelText(tab.model)), false);
  }
});

// --- Settings ----------------------------------------------------------------------------------

async function loadSettings(): Promise<void> {
  try {
    const text = await readSettingsText();
    if (text === undefined) return appearance.applySettings({ ...DEFAULT_SETTINGS });
    const result = parseSettings(text);
    appearance.applySettings(result.settings);
    if (result.problems.length) statusBar.error(`${t('Einstellungen ungültig', 'Invalid settings')}: ${result.problems.join(', ')}`);
  } catch (error) {
    statusBar.error(t(`Einstellungen nicht lesbar: ${errorText(error)}`, `Settings cannot be read: ${errorText(error)}`));
  }
}

async function changeSettings(): Promise<void> {
  await readSortFormats(false);
  const sorting = sortLibrary && createSortPanel(sortLibrary, {
    openFolder: () => void openSortFolder().catch(reportError),
    newFormat: () => void newSortFormat().catch(reportError),
  });
  const next = await editSettings(app.settings, await monospaceFonts(), { sorting });
  if (next) {
    const newLanguage = chooseLocale(next.language, navigator.languages) !== locale();
    appearance.applySettings(next);
    await writeSettings(next);
    if (!next.recentFiles) await recentFiles.clear();
    statusBar.info(
      newLanguage
        ? t('Die Sprache wechselt beim nächsten Start.', 'The language changes at the next start.')
        : t('Einstellungen gesichert', 'Settings saved'),
    );
  }
  if (tabs.active.kind === 'hex') hexView.focus();
  else focusedEditor().focus();
}

// --- Sort formats ------------------------------------------------------------------------------

/** Reads the built-in and own formats again. After saving one, says whether it was taken. */
async function readSortFormats(announce: boolean): Promise<void> {
  sortLibrary = await loadSortLibrary();
  if (sortLibrary.problems.length) statusBar.error(`${t('Sortierformate', 'Sort formats')}: ${sortLibrary.problems.join('; ')}`);
  else if (announce) statusBar.info(t(`Sortierformate gelesen: ${sortLibrary.own.length} eigene`, `Sort formats read: ${sortLibrary.own.length} of your own`));
}

/** Opens a new format in a tab, from a template. Saving it in the folder makes it apply. */
async function newSortFormat(): Promise<void> {
  if (!sortLibrary) await readSortFormats(false);
  const library = sortLibrary!;
  const chosen = await pickTemplate(library.orders);
  if (chosen === null) return;
  const tab = tabs.addUntitled(templateText(chosen && library.texts.get(chosen)));
  tabs.setLanguage(tab, 'yaml', true);
  if (library.folder) tab.suggestedPath = await join(library.folder, formatFileName(chosen?.name ?? t('Mein Format', 'My format')));
  tabs.activate(tab);
}

/** Version 0.2 kept the orders in the settings. */
async function moveSortOrdersOutOfSettings(): Promise<void> {
  const text = await readSettingsText().catch(() => undefined);
  const raw = text && ((JSON.parse(text) as { sortOrders?: unknown } | null)?.sortOrders);
  if (raw === undefined || !sortLibrary?.folder) return;
  const moved = await moveOldSortOrders(raw, sortLibrary);
  // Writing the settings again drops the old entry.
  await writeSettings(app.settings);
  if (moved.length === 0) return;
  await readSortFormats(false);
  statusBar.info(t(`Sortierungen jetzt als Dateien: ${moved.join(', ')}`, `Sort orders are files now: ${moved.join(', ')}`));
}

function remember(change: Partial<Settings>): void {
  app.settings = { ...app.settings, ...change };
  writeSettings(app.settings).catch((error: unknown) => statusBar.error(errorText(error)));
}

// --- Commands ----------------------------------------------------------------------------------

/** Undo and redo belong to a focused text field, for example in the find widget. */
function undoRedo(command: 'undo' | 'redo'): void {
  const focused = document.activeElement;
  if (focused?.closest('.find-widget, .quick-input-widget, dialog form, #hexbar, #filterbar')) document.execCommand(command);
  else if (tabs.active.kind === 'hex' && !comparing.current) hexView[command]();
  else focusedEditor().trigger('menu', command, null);
}

function focusedEditor(): monaco.editor.ICodeEditor {
  return comparing.current ? compareDialog.sideEditor(compareDialog.focusedSide) : editor;
}

function editorAction(id: string): void {
  const target = focusedEditor();
  target.focus();
  void target.getAction(id)?.run();
}

const ACTIONS: Record<CommandId, () => unknown> = {
  new: newTab,
  openKube: kubeTabs.openKube,
  open: async () => documents.openPaths(await pickFiles()),
  close: () => (comparing.current ? comparing.closeComparison() : documents.closeTab(tabs.active)),
  closeOthers: () => documents.closeTabs(tabs.all.filter((tab) => tab !== tabs.active)),
  closeAll: () => documents.closeTabs([...tabs.all]),
  save: () => (comparing.current ? comparing.saveCompared() : documents.saveTab(tabs.active, false)),
  saveAs: () => documents.saveTab(tabs.active, true),
  settings: changeSettings,
  checkUpdates: () => updates.checkNow(),
  quit: () => getCurrentWindow().close(),
  undo: () => undoRedo('undo'),
  redo: () => undoRedo('redo'),
  find: () => (tabs.active.kind === 'hex' && !comparing.current ? hexView.focusSearch() : editorAction('actions.find')),
  replace: () => (comparing.current || tabs.active.kind !== 'hex') && editorAction('editor.action.startFindReplaceAction'),
  format: () => (comparing.current ? comparing.formatComparison() : textActions.formatActive()),
  minify: textActions.minifyActive,
  sortKeys: () => textActions.sortActive(),
  sortLevel: () => textActions.sortActive({ position: editor.getPosition() ?? undefined }),
  sortKeysBy: textActions.sortBy,
  newSortFormat: newSortFormat,
  convert: textActions.convertActive,
  base64Encode: () => textActions.replaceSelection(encodeBase64),
  base64Decode: () => textActions.replaceSelection(decodeBase64),
  urlEncode: () => textActions.replaceSelection(encodeURIComponent),
  urlDecode: () => textActions.replaceSelection(decodeUrl),
  jwtDecode: textActions.showJwt,
  filter: logs.toggleFilter,
  foldTraces: logs.toggleTraces,
  readableLog: logs.toggleReadable,
  follow: logs.toggleFollow,
  reload: documents.reloadActive,
  compareTabs: comparing.compareTabs,
  compareClipboard: comparing.compareClipboard,
  formatBoth: comparing.formatComparison,
  toggleLayout: () => comparing.current && compareDialog.toggleLayout(),
  nextDiff: () => comparing.current && compareDialog.go('next'),
  previousDiff: () => comparing.current && compareDialog.go('previous'),
  editEntry: kubeEdit.toggleEdit,
  writeEntry: kubeEdit.writeActive,
  kubeBackups: kubeEdit.showBackups,
  nextTab: () => tabs.step(1),
  previousTab: () => tabs.step(-1),
  toggleWrap: appearance.toggleWrap,
  hex: documents.toggleHex,
  zoomIn: () => appearance.zoom(1),
  zoomOut: () => appearance.zoom(-1),
  zoomReset: () => appearance.resetZoom(),
  palette: () => (comparing.current || tabs.active.kind !== 'hex') && editorAction('editor.action.quickCommand'),
};

function run(id: CommandId): void {
  // Commands must not act on the page behind an open dialog.
  if (id !== 'quit' && document.querySelector('dialog[open]:not(#compare)')) return;
  if (id !== 'quit' && comparing.current && !IN_COMPARISON.has(id)) return;
  Promise.resolve()
    .then(ACTIONS[id])
    .catch((error: unknown) => statusBar.error(errorText(error)));
}

const CHECK_INTERVAL_MS = 2000;

// --- Start -------------------------------------------------------------------------------------

newTab();

const MONACO_OWN: ReadonlySet<CommandId> = new Set(['undo', 'redo', 'find', 'replace', 'format', 'palette']);
for (const [id, { label }] of Object.entries(COMMANDS) as [CommandId, { label: string }][]) {
  if (MONACO_OWN.has(id)) continue;
  const inContextMenu = id === 'sortLevel' && {
    contextMenuGroupId: '1_modification',
    precondition: '!editorReadonly && (editorLangId == json || editorLangId == yaml)',
  };
  editor.addAction({ id: `nabuedit.${id}`, label, run: () => run(id), ...inContextMenu });
}

const dispatcher = new Dispatcher(run);
const appWindow = getCurrentWindow();
/** Asks once for all unsaved text. Returns false when the user wants to keep it. */
async function mayDiscardAll(title: string): Promise<boolean> {
  const unsaved = unsavedTitles();
  if (unsaved.length === 0) return true;
  const text =
    unsaved.length === 1
      ? t(`„${unsaved[0]}“ enthält nicht gesicherten Text. Verwerfen?`, `“${unsaved[0]}” contains unsaved text. Discard it?`)
      : t(`${unsaved.length} Tabs enthalten nicht gesicherten Text. Alle verwerfen?`, `${unsaved.length} tabs contain unsaved text. Discard all?`);
  return confirmDiscard(title, text);
}

function unsavedTitles(): string[] {
  const unsaved = tabs.all.filter(documents.mustConfirm).map(({ title }) => title);
  if (comparing.current?.hasUnsavedText()) unsaved.push(t('Zwischenablage', 'Clipboard'));
  return unsaved;
}

const updates = new Updates(statusBar, () => mayDiscardAll(t('Update installieren', 'Install Update')));
let askingToQuit = false;
await appWindow.onCloseRequested(async (event) => {
  if (unsavedTitles().length === 0 && !kubeEdit.hasBackups()) return;
  event.preventDefault();
  if (askingToQuit) return;
  askingToQuit = true;
  try {
    if ((await mayDiscardAll(t('NabuEdit beenden', 'Quit NabuEdit'))) && (await kubeEdit.mayQuit())) await appWindow.destroy();
  } catch (error) {
    statusBar.error(errorText(error));
  } finally {
    askingToQuit = false;
  }
});
await getCurrentWebview().onDragDropEvent(({ payload }) => {
  if (payload.type === 'over') return;
  const accepts = !document.querySelector('dialog[open]');
  document.body.classList.toggle('drop-target', accepts && payload.type === 'enter' && payload.paths.length > 0);
  // The backend adds dropped paths to the fs scope before this event arrives.
  if (accepts && payload.type === 'drop') void documents.openPaths(payload.paths);
});
await loadSettings();
const reportError = (error: unknown) => statusBar.error(errorText(error));
await readSortFormats(false).catch(reportError);
await moveSortOrdersOutOfSettings().catch(reportError);
const recentFiles = new RecentFiles(
  await installMenu((id) => dispatcher.fromMenu(id), menuStates, {
    onOpen: (path) => void documents.openRecent(path).catch(reportError),
    onClear: () => void recentFiles.clear().catch(reportError),
  }),
  () => app.settings.recentFiles,
);
await recentFiles.load().catch(reportError);
await kubeEdit.listBackups().catch(reportError);
await appWindow.onFocusChanged(({ payload: focused }) => {
  if (focused) void documents.checkFiles();
});
window.setInterval(() => void documents.checkFiles(), CHECK_INTERVAL_MS);
await listen('open-requests', () => void documents.openRequests());
await documents.openRequests();
if (app.settings.updateCheck === 'ask') remember({ updateCheck: (await askUpdateCheck()) ? 'on' : 'off' });
// Without a connection there is simply nothing to offer.
if (app.settings.updateCheck === 'on') void offerUpdate();

/** Asks right away while nothing but an empty tab is open; otherwise the status bar offers it. */
async function offerUpdate(): Promise<void> {
  const found = await updates.check().catch((error: unknown) => console.warn('updates', error));
  if (found && nothingOpen()) await updates.install().catch((error: unknown) => statusBar.error(errorText(error)));
}

function nothingOpen(): boolean {
  return !comparing.current && tabs.all.every((tab) => tab.kind === 'document' && !tab.path && !tab.origin && tab.model.getValueLength() === 0);
}
