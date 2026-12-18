import { call } from './platform/backend';
import { join } from '@tauri-apps/api/path';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { errorText, type App } from './core/app';
import { createAppearance } from './core/appearance';
import { CommandRegistry, Dispatcher, type CommandContext, type CommandId } from './ui/commands';
import { appCommands } from './core/app-commands';
import { documentCommands } from './documents/document-commands';
import { formatCommands } from './format/format-commands';
import { logCommands } from './logs/log-commands';
import { compareCommands } from './compare/compare-commands';
import { kubeCommands } from './kube/kube-commands';
import { createComparing } from './compare/comparing';
import { detectLanguage, type LanguageId } from './languages/detect';
import { askUpdateCheck, confirmDiscard } from './ui/dialogs';
import { CompareDialog, describeFormatError } from './compare/diff';
import { createDocumentView } from './core/document-view';
import { createDocuments, type Documents } from './documents/documents';
import { readSettingsText, writeSettings } from './documents/files';
import { monospaceFonts } from './platform/fonts';
import type { FormatError, FormatOptions } from './format/format';
import { HexView } from './hex/hex-view';
import { chooseLocale, locale, t } from './core/i18n';
import { FilterBar } from './logs/log-view';
import { Kube } from './kube/kube';
import { createKubeEdit } from './kube/kube-edit';
import { createKubeTabs } from './kube/kube-tabs';
import { createLogs, isLog } from './logs/logs';
import { installMenu, MenuStates, showTabMenu } from './ui/menu';
import { modelText, monaco, setupMonaco } from './core/monaco-setup';
import { RecentFiles } from './documents/recent';
import { DEFAULT_SETTINGS, parseSettings, type Settings } from './settings/settings';
import { editSettings } from './settings/settings-dialog';
import { StatusBar } from './ui/statusbar';
import { Tabs, type FileTab } from './core/tabs';
import { isLocked } from './kube/kube-state';
import { describeObject } from './kube/kube-text';
import { createTextActions } from './format/text-actions';
import { formatFileName, loadSortLibrary, moveOldSortOrders, openSortFolder, templateText, type SortLibrary } from './sort/sort-library';
import { createSortPanel } from './sort/sort-panel';
import { pickTemplate } from './sort/sort-picker';
import { Toolbar } from './ui/toolbar';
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

const commands = new CommandRegistry();
const menuStates = new MenuStates();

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
    showTabMenu(commands, [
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
    if (!tabs.all.some(({ path }) => path === tab.path)) void call('release_waiters', { path: tab.path });
  },
  mustConfirm: (tab) => documents.mustConfirm(tab),
  unsavedElsewhere: () => (comparing.current?.hasUnsavedText() ?? false) || kubeEdit.hasBackups(),
  onUnsavedChange: (unsaved) => void call('set_unsaved', { unsaved }),
  onDispose: (tab) => {
    tab.follower?.stop();
    tab.lens?.view.model.dispose();
  },
  decorate: (tab) => ({
    classes: { live: tab.kind === 'document' && tab.follower !== undefined, 'cluster-edit': tab.kind === 'document' && tab.editing !== undefined },
    description: tab.kind === 'document' && tab.origin ? describeObject(tab.origin) : undefined,
  }),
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

/** What the commands look at to tell whether they can do something. */
function commandContext(): CommandContext {
  const tab = tabs.active;
  const document = tab.kind === 'document' ? tab : undefined;
  return {
    tab,
    document,
    language: document?.model.getLanguageId() as LanguageId | undefined,
    editable: document !== undefined && !isLocked(document),
    tabCount: tabs.all.length,
  };
}

function updateStatus(): void {
  const tab = tabs.active;
  kubeEdit.updateBar();
  const context = commandContext();
  const states = commands.states(context);
  toolbar.setEnabled(states);
  menuStates.set(comparing.current ? commands.comparisonStates(comparing.current) : states);
  for (const { id, pressed, toolbar: place } of commands.all) if (pressed && place) toolbar.setPressed(id, pressed(context));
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
  else editor.focus();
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

function run(id: CommandId): void {
  const command = commands.get(id);
  // Commands must not act on the page behind an open dialog.
  if (!command.overDialogs && document.querySelector('dialog[open]:not(#compare)')) return;
  if (comparing.current && !command.inComparison) return;
  Promise.resolve()
    .then(command.run)
    .catch((error: unknown) => statusBar.error(errorText(error)));
}

const CHECK_INTERVAL_MS = 2000;

// --- Start -------------------------------------------------------------------------------------

commands.add(
  ...appCommands(app, {
    comparing: () => comparing, compareDialog, hexView, appearance, settings: changeSettings,
    checkUpdates: () => updates.checkNow(), quit: () => getCurrentWindow().close(),
  }),
  ...documentCommands({ tabs, documents, comparing: () => comparing, newTab }),
  ...formatCommands({ textActions, comparing: () => comparing, cursor: () => editor.getPosition() ?? undefined, newSortFormat }),
  ...logCommands(app, logs),
  ...compareCommands(comparing, compareDialog),
  ...kubeCommands(kubeTabs, kubeEdit),
);
const toolbar = new Toolbar(byId('toolbar'), commands, run);
for (const { id, label, editorAction } of commands.all) {
  if (editorAction === false) continue;
  const inContextMenu = editorAction?.contextMenu && { contextMenuGroupId: '1_modification', precondition: editorAction.contextMenu.precondition };
  editor.addAction({ id: `nabuedit.${id}`, label, run: () => run(id), ...inContextMenu });
}
newTab();

const dispatcher = new Dispatcher(commands, run);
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
  await installMenu(commands, (id) => dispatcher.fromMenu(id), menuStates, {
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
