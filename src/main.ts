import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { COMMANDS, Dispatcher, type CommandId } from './commands';
import { pickTabs } from './compare-picker';
import { askEncodingUse, confirmCloseTab, confirmDiscard, confirmOverwrite } from './dialogs';
import { listen } from '@tauri-apps/api/event';
import { clipboardSource, Comparison, describeFormatError, DiffView, formatBothSides, hexSource, MAX_HEX_COMPARE_BYTES, tabSource } from './diff';
import type { CompareSource } from './diff';
import { detectLanguage, type LanguageId } from './detect';
import { HexDocument } from './hex-document';
import { HexView } from './hex-view';
import { loadFile, pickFiles, pickSavePath, readSettingsText, readStamp, sameStamp, saveFile, writeSettings } from './files';
import { Follower } from './follow';
import { canFormat, FormatError, minifyJson, type FormatOptions } from './format';
import { FilterBar, FilteredView, toLogFilter, type FilterInput } from './log-view';
import { RecentFiles } from './recent';
import { monospaceFonts } from './fonts';
import { installMenu } from './menu';
import { modelText, monaco, replaceText, setTheme, setupMonaco, textChunks } from './monaco-setup';
import { DEFAULT_SETTINGS, parseSettings, type Settings } from './settings';
import { editSettings } from './settings-dialog';
import { StatusBar } from './statusbar';
import { decodeBase64, decodeJwt, decodeUrl, encodeBase64, jsonToYaml, sortKeys, yamlToJson } from './transform';
import { Toolbar } from './toolbar';
import { currentVersion, hasUnsavedText, Tabs, type DocumentTab, type FileTab, type HexTab, type Tab } from './tabs';
import { decodeText, encodeText, ENCODINGS, type DecodedText, type Encoding } from './text-codec';

if (import.meta.env.DEV && !isTauri()) await import('../dev/mock-tauri');

const byId = (id: string) => document.getElementById(id)!;
const editorPane = byId('editor');
const diffPane = byId('diff');
const hexPane = byId('hex');

let settings: Settings = { ...DEFAULT_SETTINGS };
let fontSize = settings.fontSize;

const statusBar = new StatusBar(byId('statusbar'), {
  onLanguage: (language) => {
    if (tabs.active.kind === 'document') {
      tabs.setLanguage(tabs.active, language, true);
      if (tabs.active.filter?.view) monaco.editor.setModelLanguage(tabs.active.filter.view.model, language);
    }
    editor.focus();
  },
  onEncoding: (encoding) => {
    changeEncoding(encoding)
      .catch((error: unknown) => statusBar.error(errorText(error)))
      .finally(() => {
        // The list shows the picked entry even when nothing changed.
        updateStatus();
        if (tabs.active.kind === 'hex') hexView.focus();
        else editor.focus();
      });
  },
  onToggleEol: () => {
    if (tabs.active.kind !== 'document') return;
    const { EndOfLineSequence } = monaco.editor;
    const { model } = tabs.active;
    model.pushEOL(model.getEOL() === '\n' ? EndOfLineSequence.CRLF : EndOfLineSequence.LF);
  },
});

const toolbar = new Toolbar(byId('toolbar'), run);

const formatOptions = (): FormatOptions => ({
  tabSize: settings.tabSize,
  useTabs: settings.useTabs,
  width: settings.formatWidth,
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
const diffView = new DiffView(diffPane, byId('comparebar'), editorOptions, {
  onCount: (count) => {
    if (tabs.active.kind === 'comparison') statusBar.showComparison(count);
  },
  onFormat: () => run('formatBoth'),
});

const hexView = new HexView(hexPane, byId('hexbar'), {
  onCommand: (id) => dispatcher.fromKey(id),
  onStatus: () => {
    if (tabs.active.kind === 'hex') statusBar.showHex(hexView.describe());
  },
  onMessage: (text) => statusBar.info(text),
});

const filterBar = new FilterBar(byId('filterbar'), {
  onChange: (input) => {
    if (tabs.active.kind === 'document') applyFilter(tabs.active, input);
  },
  onClose: () => {
    if (tabs.active.kind === 'document') closeFilter(tabs.active);
  },
});

const tabs = new Tabs(byId('tabbar'), {
  onActivate: activateTab,
  onClose: (tab) => void closeTab(tab),
  onContentChange: () => {
    statusBar.clear();
    updateStatus();
  },
  onRemoved: (tab) => {
    if (tab.kind === 'comparison' || !tab.path) return;
    // Lets `leptoedit --wait` return, unless the file only moved to the other view.
    if (!tabs.files.some(({ path }) => path === tab.path)) void invoke('release_waiters', { path: tab.path });
  },
  mustConfirm,
  onUnsavedChange: (unsaved) => void invoke('set_unsaved', { unsaved }),
});

function newTab(): void {
  const tab = tabs.addUntitled();
  if (settings.newFileEol === 'crlf') tab.model.setEOL(monaco.editor.EndOfLineSequence.CRLF);
  tabs.activate(tab);
}

function activateTab(tab: Tab, previous: Tab | undefined): void {
  if (previous?.kind === 'document') previous.viewState = editor.saveViewState();
  else if (previous?.kind === 'comparison') previous.viewState = diffView.editor.saveViewState();
  statusBar.clear();

  editorPane.hidden = tab.kind !== 'document';
  diffPane.hidden = tab.kind !== 'comparison';
  hexPane.hidden = tab.kind !== 'hex';
  if (tab.kind !== 'comparison') diffView.hide();
  if (tab.kind !== 'hex') hexView.hide();
  if (tab.kind !== 'document' || !tab.filter) filterBar.hide();
  if (tab.kind === 'hex') {
    editor.setModel(null);
    hexView.show(tab);
  } else if (tab.kind === 'document') {
    showDocument(tab);
    if (tab.filter) filterBar.show(tab);
    if (tab.viewState) editor.restoreViewState(tab.viewState);
    else if (tab.tracesFolded) void foldTraces(true);
    editor.focus();
  } else {
    editor.setModel(null);
    statusBar.showComparison(undefined);
    diffView.show(tab);
  }
  updateStatus();
}

/** Shows the tab's text, or only the lines its filter lets through. */
function showDocument(tab: DocumentTab): void {
  const view = tab.filter?.view;
  editor.setModel(view?.model ?? tab.model);
  editor.updateOptions({
    readOnly: view !== undefined || tab.follower !== undefined,
    readOnlyMessage: { value: view ? 'Der gefilterte Text ist schreibgeschützt.' : 'Die Datei wird gerade live mitgelesen.' },
    lineNumbers: !settings.lineNumbers ? 'off' : view ? (line) => String(view.sourceLine(line)) : 'on',
  });
}

function updateStatus(): void {
  const tab = tabs.active;
  const language = tab.kind === 'document' ? (tab.model.getLanguageId() as LanguageId) : undefined;
  toolbar.setEnabled({
    save: tab.kind !== 'comparison',
    format: tab.kind === 'comparison' || (language !== undefined && canFormat(language)),
    hex: tab.kind !== 'comparison',
    minify: language === 'json',
    sortKeys: language === 'json' || language === 'yaml',
    filter: language !== undefined,
    foldTraces: language === 'log',
    follow: tab.kind === 'document' && tab.path !== undefined,
    compareTabs: tabs.files.length > 1,
    compareClipboard: language !== undefined,
  });
  toolbar.setPressed('hex', tab.kind === 'hex');
  toolbar.setPressed('filter', tab.kind === 'document' && tab.filter !== undefined);
  toolbar.setPressed('foldTraces', language === 'log' && tab.kind === 'document' && tab.tracesFolded === true);
  toolbar.setPressed('follow', tab.kind === 'document' && tab.follower !== undefined);
  if (tab.kind === 'hex') statusBar.showHex(hexView.describe());
  if (tab.kind !== 'document') return;
  const position = editor.getPosition() ?? { lineNumber: 1, column: 1 };
  statusBar.showDocument({
    language: tab.model.getLanguageId() as LanguageId,
    line: tab.filter?.view?.sourceLine(position.lineNumber) ?? position.lineNumber,
    column: position.column,
    encoding: tab.encoding,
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
  const existing = tabs.files.find((tab) => tab.path === path);
  if (existing) {
    tabs.activate(existing);
    return rememberFile(path);
  }
  const file = await loadFile(path);
  const replaced = tabs.active;
  let decoded: DecodedText | undefined;
  let notText = '';
  try {
    decoded = decodeText(file.bytes);
  } catch (error) {
    notText = errorText(error);
  }
  const opened = decoded
    ? tabs.addFile(path, file.name, decoded.text, decoded.encoding, file.stamp)
    : tabs.addHexFile(path, file.name, new HexDocument(file.bytes), file.stamp);
  if (opened.kind === 'document' && opened.model.getLanguageId() === 'log') opened.tracesFolded = settings.foldTraces;
  tabs.activate(opened);
  rememberFile(path);
  const isBlank = replaced.kind !== 'comparison' && replaced.path === undefined && !hasUnsavedText(replaced);
  if (isBlank) tabs.remove(replaced);
  if (notText) statusBar.info(`${notText} Sie wird als Hex angezeigt.`);
  if (decoded?.encoding === 'windows-1252') {
    statusBar.info('Die Datei ist nicht UTF-8 und wird als Windows-1252 gelesen. Die Kodierung lässt sich hier unten ändern.');
  }
  if (decoded?.mixedEol) statusBar.info('Gemischte Zeilenenden werden beim Sichern vereinheitlicht.');
}

/** Runs on the side: a problem with the list must not get in the way of the file itself. */
function rememberFile(path: string): void {
  recentFiles.remember(path).catch((error: unknown) => console.warn('recent files', error));
}

async function openRecent(path: string): Promise<void> {
  if (document.querySelector('dialog[open]')) return;
  if (await recentFiles.allow(path)) return openPath(path);
  statusBar.error(`Die Datei gibt es nicht mehr: ${path}`);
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
function contentBytes(tab: FileTab): Uint8Array {
  return tab.kind === 'hex' ? tab.document.bytes : encodeText(textChunks(tab.model), tab.encoding);
}

/** The clean-ups the user may have switched on. Each is one undoable edit. */
function tidyBeforeSave({ model }: DocumentTab): void {
  const edits: monaco.editor.IIdentifiedSingleEditOperation[] = [];
  if (settings.trimOnSave) {
    const matches = model.findMatches('[ \\t]+$', false, true, false, null, false, Number.MAX_SAFE_INTEGER);
    edits.push(...matches.map(({ range }) => ({ range, text: '' })));
  }
  const last = model.getLineCount();
  const end = model.getLineMaxColumn(last);
  const endsBlank = model.getLineContent(last).trim() === '';
  if (settings.finalNewline && end > 1 && !(settings.trimOnSave && endsBlank)) {
    edits.push({ range: new monaco.Range(last, end, last, end), text: model.getEOL() });
  }
  if (edits.length === 0) return;
  model.pushStackElement();
  model.pushEditOperations(editor.getSelections(), edits, () => null);
  model.pushStackElement();
}

async function saveTab(tab: FileTab, askForPath: boolean): Promise<boolean> {
  const language = tab.kind === 'document' ? (tab.model.getLanguageId() as LanguageId) : undefined;
  const path = (!askForPath && tab.path) || (await pickSavePath(tab.title, language, tab.path));
  if (!path) return false;
  if (tab.kind === 'document' && tab.follower) {
    statusBar.info('Während des Mitlesens wird nicht gesichert.');
    return false;
  }
  if (path === tab.path && (await changedOnDisk(tab))) {
    const choice = await confirmOverwrite(tab.title);
    if (choice === 'reload') await reloadTab(tab);
    if (choice !== 'overwrite') return false;
  }
  if (tab.kind === 'document') tidyBeforeSave(tab);
  const version = currentVersion(tab);
  try {
    tab.title = await saveFile(path, contentBytes(tab));
  } catch (error) {
    statusBar.error(`Sichern fehlgeschlagen: ${errorText(error)}`);
    return false;
  }
  if (path !== tab.path) rememberFile(path);
  tab.path = path;
  tab.stamp = await readStamp(path).catch(() => undefined);
  tab.untitledNumber = undefined;
  tabs.markSaved(tab, version);
  statusBar.info('Gesichert');
  return true;
}

// --- Changes made by other programs -------------------------------------------------------------

/** A file that cannot be read any more, for example because it was deleted, counts as unchanged. */
async function changedOnDisk(tab: FileTab): Promise<boolean> {
  if (!tab.path || !tab.stamp) return false;
  const current = await readStamp(tab.path).catch(() => undefined);
  return current !== undefined && !sameStamp(current, tab.stamp);
}

/** Replaces the tab's content with the file's. Throws when the file does not fit the view any more. */
async function reloadTab(tab: FileTab, encoding = tab.chosenEncoding): Promise<void> {
  const file = await loadFile(tab.path!);
  if (tab.kind === 'hex') {
    tab.document.reset(file.bytes);
    hexView.render();
  } else {
    const decoded = decodeText(file.bytes, encoding);
    const viewState = tab === tabs.active ? editor.saveViewState() : null;
    tab.model.setValue(decoded.text);
    tab.encoding = decoded.encoding;
    if (tab.filter) applyFilter(tab, tab.filter.input);
    if (viewState) editor.restoreViewState(viewState);
    if (viewState && tab.tracesFolded) void foldTraces(true);
  }
  tab.stamp = file.stamp;
  tabs.markSaved(tab, currentVersion(tab));
}

let checkingFiles = false;

/** Runs when the user comes back to the app. */
async function checkFiles(): Promise<void> {
  if (checkingFiles) return;
  checkingFiles = true;
  try {
    for (const tab of tabs.files) {
      if ((tab.kind === 'document' && tab.follower) || !(await changedOnDisk(tab)) || !tabs.all.includes(tab)) continue;
      if (hasUnsavedText(tab)) {
        statusBar.error(`„${tab.title}“ wurde von einem anderen Programm geändert. Beim Sichern wird nachgefragt.`);
      } else {
        await reloadTab(tab);
        statusBar.info(`„${tab.title}“ wurde neu geladen, weil sich die Datei geändert hat.`);
      }
    }
  } catch (error) {
    statusBar.error(`Neu laden fehlgeschlagen: ${errorText(error)}`);
  } finally {
    checkingFiles = false;
  }
}

async function reloadActive(): Promise<void> {
  const tab = tabs.active;
  if (tab.kind === 'comparison' || !tab.path) return statusBar.info('Dieser Tab gehört zu keiner Datei.');
  if (tab.kind === 'document' && tab.follower) return;
  const text = `Die Änderungen in „${tab.title}“ gehen verloren.`;
  if (hasUnsavedText(tab) && !(await confirmDiscard('Neu laden', text))) return;
  await reloadTab(tab);
  statusBar.info('Neu geladen');
}

/** Files handed over by the Finder, the Dock or the terminal command. */
async function openRequests(): Promise<void> {
  await openPaths(await invoke<string[]>('take_open_requests'));
}

// --- Logs --------------------------------------------------------------------------------------

function applyFilter(tab: DocumentTab, input: FilterInput): void {
  const old = tab.filter?.view;
  let view: FilteredView | undefined;
  statusBar.clear();
  try {
    const filter = toLogFilter(input);
    if (filter) view = new FilteredView(tab.model, filter, tab.follower !== undefined);
  } catch (error) {
    statusBar.error(error instanceof SyntaxError ? 'Ungültiger regulärer Ausdruck' : errorText(error));
  }
  tab.filter = { input, view };
  if (tab === tabs.active) {
    showDocument(tab);
    if (tab.tracesFolded) void foldTraces(true);
    filterBar.showCount(tab);
    updateStatus();
  } else {
    tab.viewState = null;
  }
  old?.model.dispose();
}

function toggleFilter(): void {
  const tab = tabs.active;
  if (tab.kind !== 'document') return;
  if (!tab.filter) {
    tab.filter = { input: { query: '', level: '' } };
    filterBar.show(tab);
    updateStatus();
  }
  filterBar.focus();
}

/** Returns to the complete text, at the line the cursor was on. */
function closeFilter(tab: DocumentTab): void {
  const view = tab.filter?.view;
  const line = view?.sourceLine(editor.getPosition()?.lineNumber ?? 1);
  tab.filter = undefined;
  filterBar.hide();
  showDocument(tab);
  const reveal = () => {
    if (line === undefined || tab !== tabs.active) return;
    editor.setPosition({ lineNumber: line, column: 1 });
    editor.revealLineInCenter(line);
  };
  if (tab.tracesFolded) void foldTraces(true).then(reveal);
  else reveal();
  view?.model.dispose();
  updateStatus();
  editor.focus();
}

function foldTraces(fold: boolean): Promise<void> {
  return editor.getAction(fold ? 'editor.foldAllMarkerRegions' : 'editor.unfoldAllMarkerRegions')?.run() ?? Promise.resolve();
}

function toggleTraces(): void {
  const tab = tabs.active;
  if (tab.kind !== 'document' || tab.model.getLanguageId() !== 'log') {
    return statusBar.info('Stacktraces lassen sich nur in Logs einklappen.');
  }
  tab.tracesFolded = !tab.tracesFolded;
  void foldTraces(tab.tracesFolded);
  updateStatus();
}

function toggleFollow(): void {
  const tab = tabs.active;
  if (tab.kind !== 'document') return;
  if (tab.follower) return stopFollowing(tab);
  if (!tab.path || !tab.stamp) return statusBar.info('Mitlesen geht nur bei Dateien.');
  if (hasUnsavedText(tab)) return statusBar.info('Bitte zuerst sichern oder neu laden.');
  startFollowing(tab);
  followChanged(tab);
  editor.revealLine(editor.getModel()!.getLineCount());
  statusBar.info('Neue Zeilen erscheinen automatisch.');
}

function startFollowing(tab: DocumentTab): void {
  tab.follower = new Follower(tab.path!, tab.stamp!.size, tab.encoding, {
    onText: (text, size) => {
      const isActive = tab === tabs.active;
      const atEnd = isActive && editor.getScrollTop() + editor.getLayoutInfo().height >= editor.getScrollHeight() - 30;
      const last = tab.model.getLineCount();
      const column = tab.model.getLineMaxColumn(last);
      tab.model.applyEdits([{ range: new monaco.Range(last, column, last, column), text }]);
      tab.stamp = { size, modified: tab.stamp!.modified };
      tabs.markSaved(tab, currentVersion(tab));
      tab.filter?.view?.update();
      if (!isActive) return;
      if (tab.filter) filterBar.showCount(tab);
      if (atEnd) editor.revealLine(editor.getModel()!.getLineCount());
    },
    onReset: () => {
      tab.follower?.stop();
      reloadTab(tab).then(
        () => {
          if (!tab.follower || !tabs.all.includes(tab)) return;
          startFollowing(tab);
          statusBar.info(`„${tab.title}“ wurde neu begonnen.`);
        },
        (error: unknown) => failed(error),
      );
    },
    onError: (error) => failed(error),
  });
  const failed = (error: unknown) => {
    if (!tabs.all.includes(tab)) return;
    stopFollowing(tab);
    statusBar.error(`Mitlesen beendet: ${errorText(error)}`);
  };
}

function stopFollowing(tab: DocumentTab): void {
  tab.follower?.stop();
  tab.follower = undefined;
  // The stamp still carries the old time. Without a fresh one the file would look changed.
  void readStamp(tab.path!).then(({ size, modified }) => {
    if (size === tab.stamp?.size) tab.stamp = { size, modified };
  }, () => undefined);
  followChanged(tab);
}

function followChanged(tab: DocumentTab): void {
  // The last line counts as complete or not depending on the mode.
  if (tab.filter?.view) applyFilter(tab, tab.filter.input);
  else if (tab === tabs.active) showDocument(tab);
  tabs.render();
  updateStatus();
}

// --- Converting --------------------------------------------------------------------------------

/** The tab whose whole text a command may change, or a hint why not. */
function editableDocument(): DocumentTab | undefined {
  const tab = tabs.active;
  if (tab.kind !== 'document') statusBar.info('Das geht nur in einem Text-Tab.');
  else if (tab.filter?.view) statusBar.info('Bitte zuerst den Filter ausschalten.');
  else if (tab.follower) statusBar.info('Bitte zuerst das Mitlesen beenden.');
  else return tab;
  return undefined;
}

function reportFormatError(error: unknown): void {
  statusBar.error(error instanceof FormatError ? describeFormatError(error) : errorText(error));
}

async function sortActive(): Promise<void> {
  const tab = editableDocument();
  if (!tab) return;
  try {
    const version = tab.model.getVersionId();
    const sorted = await sortKeys(tab.model.getLanguageId() as LanguageId, modelText(tab.model), formatOptions());
    if (!tab.model.isDisposed() && tab.model.getVersionId() === version) replaceText(tab.model, sorted);
  } catch (error) {
    reportFormatError(error);
  }
}

/** Opens the result as a new tab, because the conversion drops comments. */
async function convertActive(): Promise<void> {
  const tab = editableDocument();
  if (!tab) return;
  const language = tab.model.getLanguageId();
  if (language !== 'json' && language !== 'yaml') return statusBar.info('Umwandeln ist nur für JSON und YAML verfügbar.');
  try {
    const text = modelText(tab.model);
    if (language === 'json') openResult(await jsonToYaml(text, formatOptions()), 'yaml');
    else openResult(await yamlToJson(text, formatOptions()), 'json');
  } catch (error) {
    reportFormatError(error);
  }
}

function openResult(text: string, language: LanguageId): void {
  const tab = tabs.addUntitled(text);
  tabs.setLanguage(tab, language, true);
  tabs.activate(tab);
}

/** Changes the selection, or the whole text when nothing is selected. */
function replaceSelection(convert: (text: string) => string | Uint8Array): void {
  const tab = editableDocument();
  if (!tab) return;
  const selection = editor.getSelection();
  const range = selection && !selection.isEmpty() ? selection : tab.model.getFullModelRange();
  try {
    const result = convert(tab.model.getValueInRange(range));
    let text: string;
    if (typeof result === 'string') text = result;
    else {
      try {
        text = decodeText(result, 'utf-8').text;
      } catch {
        tabs.activate(tabs.addUntitledHex(new HexDocument(result)));
        return statusBar.info('Das Ergebnis ist kein Text und wird deshalb als Hex angezeigt.');
      }
    }
    editor.pushUndoStop();
    editor.executeEdits('convert', [{ range, text }]);
    editor.pushUndoStop();
  } catch (error) {
    reportFormatError(error);
  }
}

async function showJwt(): Promise<void> {
  const tab = tabs.active;
  if (tab.kind !== 'document') return statusBar.info('Das geht nur in einem Text-Tab.');
  const selection = editor.getSelection();
  const text = selection && !selection.isEmpty() ? editor.getModel()!.getValueInRange(selection) : modelText(tab.model);
  try {
    openResult(await decodeJwt(text, formatOptions()), 'json');
    statusBar.info('Die Signatur wurde nicht geprüft.');
  } catch (error) {
    reportFormatError(error);
  }
}

// --- Closing -----------------------------------------------------------------------------------

function mustConfirm(tab: Tab): boolean {
  if (tab.kind !== 'comparison' && tab.path === undefined && settings.confirmClose === 'files') return false;
  return hasUnsavedText(tab);
}

/** Switches the active tab between text and bytes. */
function toggleHex(): void {
  const tab = tabs.active;
  if (tab.kind === 'comparison') return;
  if (tabs.comparisonsOf(tab).length) {
    return statusBar.info('Der Tab wird gerade verglichen. Bitte zuerst den Vergleich schließen.');
  }
  if (tab.kind === 'document' && !editableDocument()) return;
  if (tab.kind === 'document') return tabs.convertToHex(tab, new HexDocument(contentBytes(tab)));
  showAsText(tab, tab.chosenEncoding);
}

function showAsText(tab: HexTab, wanted: Encoding | undefined): void {
  try {
    const { text, encoding, mixedEol } = decodeText(tab.document.bytes, wanted);
    tabs.convertToText(tab, text, encoding);
    if (mixedEol) statusBar.info('Gemischte Zeilenenden werden beim Sichern vereinheitlicht.');
  } catch (error) {
    statusBar.error(`Keine Textansicht möglich. ${errorText(error)}`);
  }
}

async function changeEncoding(encoding: Encoding): Promise<void> {
  const tab = tabs.active;
  if (tab.kind === 'comparison') return;
  if (tab.kind === 'hex') {
    tab.chosenEncoding = encoding;
    return showAsText(tab, encoding);
  }
  if (tab.follower) return statusBar.info('Bitte zuerst das Mitlesen beenden.');
  const use = tab.path ? await askEncodingUse(tab.title, ENCODINGS[encoding].label, hasUnsavedText(tab)) : 'convert';
  if (use === 'cancel' || !tabs.all.includes(tab)) return;
  if (use === 'reread') await reloadTab(tab, encoding);
  else {
    // Fails right here, and not only on saving, when the encoding lacks a character.
    encodeText(textChunks(tab.model), encoding);
    tab.encoding = encoding;
    tabs.render();
  }
  tab.chosenEncoding = tab.encoding;
}

async function closeTab(tab: Tab): Promise<void> {
  if (tabs.comparisonsOf(tab).some(mustConfirm)) {
    const text = 'Ein Vergleich mit diesem Tab enthält geänderten Text aus der Zwischenablage. Er geht verloren.';
    if (!(await confirmDiscard('Tab schließen', text))) return;
  }
  if (mustConfirm(tab)) {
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
  const next = await editSettings(settings, await monospaceFonts());
  if (next) {
    applySettings(next);
    await writeSettings(next);
    if (!next.recentFiles) await recentFiles.clear();
    statusBar.info('Einstellungen gesichert');
  }
  if (tabs.active.kind === 'hex') hexView.focus();
  else focusedEditor().focus();
}

const DEFAULT_FONT = "'SF Mono', Menlo, Consolas, monospace";

function applySettings(next: Settings): void {
  settings = next;
  setTheme(next.theme);
  setFontSize(next.fontSize);
  setWrap(next.wordWrap);
  // Monaco keeps the indentation as a global default for models created later. Existing models need a nudge.
  const indentation = { tabSize: next.tabSize, insertSpaces: !next.useTabs };
  editor.updateOptions({ ...indentation, detectIndentation: false });
  for (const model of monaco.editor.getModels()) model.updateOptions(indentation);

  const common: monaco.editor.IEditorOptions = {
    fontFamily: fontFamily(),
    renderWhitespace: next.whitespace,
    minimap: { enabled: next.minimap },
    stickyScroll: { enabled: next.stickyScroll },
    rulers: next.ruler ? [next.wrapColumn] : [],
  };
  editor.updateOptions(common);
  diffView.editor.updateOptions({ ...common, hideUnchangedRegions: { enabled: next.diffCollapse } });
  diffView.setLayout(next.diffLayout === 'side');
  diffView.setIgnoreTrim(next.diffIgnoreTrim);
  diffView.editor.updateOptions({ lineNumbers: next.lineNumbers ? 'on' : 'off' });
  if (tabs.active.kind === 'document') showDocument(tabs.active);
  tabs.render();
}

function fontFamily(): string {
  const custom = settings.fontFamily.replace(/["\\;{}]/g, '');
  return custom ? `"${custom}", ${DEFAULT_FONT}` : DEFAULT_FONT;
}

function setFontSize(size: number): void {
  fontSize = Math.min(40, Math.max(8, size));
  editor.updateOptions({ fontSize });
  diffView.editor.updateOptions({ fontSize });
  hexView.configure(Number(settings.hexColumns), fontSize, fontFamily());
}

const WRAP_MODES = { off: 'off', window: 'on', column: 'wordWrapColumn', bounded: 'bounded' } as const;
let wrap: Settings['wordWrap'] = settings.wordWrap;

function setWrap(next: Settings['wordWrap']): void {
  wrap = next;
  const options = { wordWrap: WRAP_MODES[next], wordWrapColumn: settings.wrapColumn };
  editor.updateOptions(options);
  // In the comparison only `inherit` passes the mode and the column through to both sides.
  diffView.editor.updateOptions({ ...options, diffWordWrap: 'inherit' });
}

/** Switches for this session only: off, or back to the configured kind of wrapping. */
function toggleWrap(): void {
  setWrap(wrap !== 'off' ? 'off' : settings.wordWrap === 'off' ? 'window' : settings.wordWrap);
}

// --- Formatting and comparing ------------------------------------------------------------------

async function formatActive(): Promise<void> {
  const tab = tabs.active;
  if (tab.kind === 'comparison') return formatComparison();
  statusBar.clear();
  if (tab.kind === 'document' && !editableDocument()) return;
  if (tab.kind === 'hex' || !canFormat(tab.model.getLanguageId() as LanguageId)) {
    return statusBar.info('Formatieren ist für diese Sprache nicht verfügbar.');
  }
  await editor.getAction('editor.action.formatDocument')?.run();
}

function minifyActive(): void {
  const tab = tabs.active;
  if (tab.kind !== 'document' || tab.model.getLanguageId() !== 'json') {
    return statusBar.info('Minifizieren ist nur für JSON verfügbar.');
  }
  if (!editableDocument()) return;
  try {
    replaceText(tab.model, minifyJson(modelText(tab.model)));
  } catch (error) {
    statusBar.error(describeFormatError(error as FormatError));
  }
}

async function formatComparison(): Promise<void> {
  const tab = tabs.active;
  if (tab.kind !== 'comparison' || tab.comparison.left.readOnly) return;
  const problems = await formatBothSides(tab.comparison, formatOptions());
  if (problems.length) statusBar.error(problems.join(' · '));
}

async function compareTabs(): Promise<void> {
  const { files, active } = tabs;
  if (files.length < 2) return statusBar.info('Zum Vergleichen werden zwei offene Tabs benötigt.');
  const picked = await pickTabs(files, active.kind === 'comparison' ? undefined : active);
  if (!picked) return;
  const [left, right] = picked;
  if (left.kind === 'document' && right.kind === 'document') return openComparison(tabSource(left), tabSource(right));
  // As soon as one side is binary, both are compared byte by byte.
  const [leftBytes, rightBytes] = [contentBytes(left), contentBytes(right)];
  if (Math.max(leftBytes.length, rightBytes.length) > MAX_HEX_COMPARE_BYTES) {
    return statusBar.info('Binärdateien lassen sich nur bis 10 MB vergleichen.');
  }
  openComparison(hexSource(left.title, leftBytes), hexSource(right.title, rightBytes));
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
  if (focused?.closest('.find-widget, .quick-input-widget, dialog, #hexbar, #filterbar')) document.execCommand(command);
  else if (tabs.active.kind === 'hex') hexView[command]();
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
  new: newTab,
  open: async () => openPaths(await pickFiles()),
  close: () => closeTab(tabs.active),
  save: () => (tabs.active.kind !== 'comparison' ? saveTab(tabs.active, false) : undefined),
  saveAs: () => (tabs.active.kind !== 'comparison' ? saveTab(tabs.active, true) : undefined),
  settings: changeSettings,
  quit: () => getCurrentWindow().close(),
  undo: () => undoRedo('undo'),
  redo: () => undoRedo('redo'),
  find: () => (tabs.active.kind === 'hex' ? hexView.focusSearch() : editorAction('actions.find')),
  replace: () => tabs.active.kind !== 'hex' && editorAction('editor.action.startFindReplaceAction'),
  format: formatActive,
  minify: minifyActive,
  sortKeys: sortActive,
  convert: convertActive,
  base64Encode: () => replaceSelection(encodeBase64),
  base64Decode: () => replaceSelection(decodeBase64),
  urlEncode: () => replaceSelection(encodeURIComponent),
  urlDecode: () => replaceSelection(decodeUrl),
  jwtDecode: showJwt,
  filter: toggleFilter,
  foldTraces: toggleTraces,
  follow: toggleFollow,
  reload: reloadActive,
  compareTabs,
  compareClipboard,
  formatBoth: formatComparison,
  toggleLayout: () => tabs.active.kind === 'comparison' && diffView.toggleLayout(),
  nextDiff: () => tabs.active.kind === 'comparison' && diffView.go('next'),
  previousDiff: () => tabs.active.kind === 'comparison' && diffView.go('previous'),
  nextTab: () => tabs.step(1),
  previousTab: () => tabs.step(-1),
  toggleWrap: toggleWrap,
  hex: toggleHex,
  zoomIn: () => setFontSize(fontSize + 1),
  zoomOut: () => setFontSize(fontSize - 1),
  zoomReset: () => setFontSize(settings.fontSize),
  palette: () => tabs.active.kind !== 'hex' && editorAction('editor.action.quickCommand'),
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

newTab();

const MONACO_OWN: ReadonlySet<CommandId> = new Set(['undo', 'redo', 'find', 'replace', 'format', 'palette']);
for (const [id, { label }] of Object.entries(COMMANDS) as [CommandId, { label: string }][]) {
  if (!MONACO_OWN.has(id)) editor.addAction({ id: `leptoedit.${id}`, label, run: () => run(id) });
}

const dispatcher = new Dispatcher(run);
const appWindow = getCurrentWindow();
let askingToQuit = false;
await appWindow.onCloseRequested(async (event) => {
  const unsaved = tabs.all.filter(mustConfirm);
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
const reportError = (error: unknown) => statusBar.error(errorText(error));
const recentFiles = new RecentFiles(
  await installMenu((id) => dispatcher.fromMenu(id), {
    onOpen: (path) => void openRecent(path).catch(reportError),
    onClear: () => void recentFiles.clear().catch(reportError),
  }),
  () => settings.recentFiles,
);
await recentFiles.load().catch(reportError);
await appWindow.onFocusChanged(({ payload: focused }) => {
  if (focused) void checkFiles();
});
await listen('open-requests', () => void openRequests());
await openRequests();
