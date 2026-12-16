import { chooseLocale, locale, t } from './i18n';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { COMMANDS, Dispatcher, type CommandId } from './commands';
import { pickTabs } from './compare-picker';
import { askEncodingUse, askUpdateCheck, confirmCloseTab, confirmDiscard, confirmOverwrite } from './dialogs';
import { listen } from '@tauri-apps/api/event';
import { clipboardSource, CompareDialog, Comparison, describeFormatError, formatBothSides, hexSource, MAX_HEX_COMPARE_BYTES, tabSource } from './diff';
import type { CompareSource } from './diff';
import { detectLanguage, type LanguageId } from './detect';
import { HexDocument } from './hex-document';
import { HexView } from './hex-view';
import { loadFile, pickFiles, pickSavePath, readSettingsText, readStamp, sameStamp, saveFile, writeSettings } from './files';
import { Follower } from './follow';
import { logFoldRanges } from './log-folding';
import { canFormat, FormatError, minifyJson, type FormatOptions } from './format';
import { FilterBar, FilteredView, toLogFilter, type FilterInput } from './log-view';
import { RecentFiles } from './recent';
import { monospaceFonts } from './fonts';
import { installMenu, showTabMenu } from './menu';
import { modelText, monaco, replaceText, setTheme, setupMonaco, textChunks } from './monaco-setup';
import { DEFAULT_SETTINGS, parseSettings, type Settings } from './settings';
import { editSettings } from './settings-dialog';
import { StatusBar } from './statusbar';
import { decodeBase64, decodeJwt, decodeUrl, encodeBase64, jsonToYaml, sortKeys, yamlToJson } from './transform';
import { Toolbar } from './toolbar';
import { Updates } from './updates';
import { currentVersion, hasUnsavedText, Tabs, type DocumentTab, type FileTab, type HexTab } from './tabs';
import { decodeText, encodeText, ENCODINGS, type DecodedText, type Encoding } from './text-codec';

const byId = (id: string) => document.getElementById(id)!;
const editorPane = byId('editor');
const hexPane = byId('hex');

let settings: Settings = { ...DEFAULT_SETTINGS };
let fontSize = settings.fontSize;

const statusBar = new StatusBar(byId('statusbar'), {
  onLanguage: (language) => {
    if (tabs.active.kind === 'document') {
      tabs.setLanguage(tabs.active, language, true);
      if (tabs.active.filter?.view) monaco.editor.setModelLanguage(tabs.active.filter.view.model, language);
      applyLogSwitches(tabs.active);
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
  onUpdate: () => void updates.install().catch((error: unknown) => statusBar.error(errorText(error))),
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
/** What the comparison dialog shows while it is open. */
let comparison: Comparison | undefined;
const compareDialog = new CompareDialog(byId('compare') as HTMLDialogElement, byId('comparebar'), byId('diff'), editorOptions, {
  onCount: (count) => {
    if (comparison) statusBar.showComparison(count);
  },
  onFormat: () => run('formatBoth'),
  onSave: () => run('save'),
  onClose: () => run('close'),
  onHint: (text) => statusBar.info(text),
});

const hexView = new HexView(hexPane, byId('hexbar'), {
  onCommand: (id) => dispatcher.fromKey(id),
  onStatus: () => {
    if (tabs.active.kind === 'hex' && !comparison) statusBar.showHex(hexView.describe());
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

const tabs = new Tabs(byId('tabbar'), byId('tablist') as HTMLSelectElement, {
  onActivate: activateTab,
  onClose: (tab) => void closeTab(tab),
  onMenu: (tab) => {
    const others = () => tabs.all.filter((other) => other !== tab);
    showTabMenu([
      { id: 'close', action: () => void closeTab(tab) },
      { id: 'closeOthers', enabled: others().length > 0, action: () => void closeTabs(others()) },
      { id: 'closeAll', action: () => void closeTabs([...tabs.all]) },
    ]).catch((error: unknown) => statusBar.error(errorText(error)));
  },
  onContentChange: () => {
    statusBar.clear();
    updateStatus();
  },
  onRemoved: (tab) => {
    if (!tab.path) return;
    // Lets `nabuedit --wait` return, unless the file only moved to the other view.
    if (!tabs.all.some(({ path }) => path === tab.path)) void invoke('release_waiters', { path: tab.path });
  },
  mustConfirm,
  unsavedElsewhere: () => comparison?.hasUnsavedText() ?? false,
  onUnsavedChange: (unsaved) => void invoke('set_unsaved', { unsaved }),
});

function newTab(): void {
  const tab = tabs.addUntitled();
  if (settings.newFileEol === 'crlf') tab.model.setEOL(monaco.editor.EndOfLineSequence.CRLF);
  tabs.activate(tab);
}

function activateTab(tab: FileTab, previous: FileTab | undefined): void {
  if (previous?.kind === 'document') {
    previous.viewState = editor.saveViewState();
    previous.leftAtEnd = isLog(previous) && isAtEnd();
    stopFollowing(previous);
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
    const fold = isLog(tab) && settings.foldTraces;
    const foldChanged = fold !== (tab.tracesFolded ?? false);
    tab.tracesFolded = fold;
    if (shouldFollow(tab)) startFollowing(tab);
    updateGrowingFilter(tab);
    showDocument(tab);
    if (tab.filter) filterBar.show(tab);
    let atEnd: boolean | undefined;
    if (tab.viewState) {
      editor.restoreViewState(tab.viewState);
      atEnd = tab.leftAtEnd;
      if (atEnd) scrollToEnd();
    } else {
      atEnd = isLog(tab) && tab.path !== undefined;
      if (atEnd) goToEnd();
    }
    // At the end, traces that came in meanwhile may still be open. Elsewhere the ones opened by hand stay open.
    if (foldChanged || (fold && atEnd)) void foldTraces(fold).then(() => atEnd && tab === tabs.active && scrollToEnd());
    editor.focus();
  }
  updateStatus();
}

/** Shows the tab's text, or only the lines its filter lets through. */
function showDocument(tab: DocumentTab): void {
  const view = tab.filter?.view;
  editor.setModel(view?.model ?? tab.model);
  editor.updateOptions({
    readOnly: view !== undefined || tab.follower !== undefined,
    readOnlyMessage: { value: view ? t('Der gefilterte Text ist schreibgeschützt.', 'The filtered text is read-only.') : t('Die Datei wird gerade live mitgelesen.', 'The file is being followed.') },
    lineNumbers: !settings.lineNumbers ? 'off' : view ? (line) => String(view.sourceLine(line)) : 'on',
  });
}

function updateStatus(): void {
  const tab = tabs.active;
  const language = tab.kind === 'document' ? (tab.model.getLanguageId() as LanguageId) : undefined;
  toolbar.setEnabled({
    reload: tab.outdated === true,
    format: language !== undefined && canFormat(language),
    minify: language === 'json',
    sortKeys: language === 'json' || language === 'yaml',
    filter: language !== undefined,
    foldTraces: language === 'log',
    follow: tab.kind === 'document' && tab.path !== undefined,
    compareTabs: tabs.all.length > 1,
    compareClipboard: language !== undefined,
  });
  toolbar.setPressed('hex', tab.kind === 'hex');
  toolbar.setPressed('filter', tab.kind === 'document' && tab.filter !== undefined);
  toolbar.setPressed('foldTraces', language === 'log' && tab.kind === 'document' && tab.tracesFolded === true);
  toolbar.setPressed('follow', tab.kind === 'document' && tab.follower !== undefined);
  if (comparison) return;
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

// A context menu of the comparison lies in this editor and leaves the focus here when it closes.
editor.onDidFocusEditorText(() => comparison && compareDialog.focus());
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
  const existing = tabs.all.find((tab) => tab.path === path);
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
  tabs.activate(opened);
  rememberFile(path);
  const isCompared = replaced.kind === 'document' && comparison?.uses(replaced.model);
  const isBlank = replaced.path === undefined && !hasUnsavedText(replaced) && !isCompared;
  if (isBlank) tabs.remove(replaced);
  if (notText) statusBar.info(t(`${notText} Sie wird als Hex angezeigt.`, `${notText} It is shown as hex.`));
  if (decoded?.encoding === 'windows-1252') {
    statusBar.info(t('Die Datei ist nicht UTF-8 und wird als Windows-1252 gelesen. Die Kodierung lässt sich hier unten ändern.', 'The file is not UTF-8 and is read as Windows-1252. You can change the encoding down here.'));
  }
  if (decoded?.mixedEol) statusBar.info(t('Gemischte Zeilenenden werden beim Sichern vereinheitlicht.', 'Mixed line endings will be unified on save.'));
}

/** Runs on the side: a problem with the list must not get in the way of the file itself. */
function rememberFile(path: string): void {
  recentFiles.remember(path).catch((error: unknown) => console.warn('recent files', error));
}

async function openRecent(path: string): Promise<void> {
  if (document.querySelector('dialog[open]')) return;
  if (await recentFiles.allow(path)) return openPath(path);
  statusBar.error(t(`Die Datei gibt es nicht mehr: ${path}`, `The file no longer exists: ${path}`));
}

async function openPaths(paths: string[]): Promise<void> {
  // A file from the Finder or Explorer would open unseen behind the comparison.
  if (paths.length && comparison) await closeComparison();
  const problems: string[] = [];
  for (const path of paths) {
    try {
      await openPath(path);
    } catch (error) {
      problems.push(`${path}: ${errorText(error)}`);
    }
  }
  if (problems.length) statusBar.error(`${t('Öffnen fehlgeschlagen.', 'Opening failed.')} ${problems.join(' ')}`);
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
    statusBar.info(t('Während des Mitlesens wird nicht gesichert.', 'Saving is off while the file is being followed.'));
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
    statusBar.error(t(`Sichern fehlgeschlagen: ${errorText(error)}`, `Saving failed: ${errorText(error)}`));
    return false;
  }
  if (path !== tab.path) rememberFile(path);
  tab.path = path;
  tab.stamp = await readStamp(path).catch(() => undefined);
  tab.outdated = false;
  tab.untitledNumber = undefined;
  tabs.markSaved(tab, version);
  statusBar.info(t('Gesichert', 'Saved'));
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
    const added = tab.encoding === decoded.encoding ? appendedText(tab.model, decoded.text) : undefined;
    tab.encoding = decoded.encoding;
    if (added === undefined) replaceContent(tab, decoded.text);
    else appendLines(tab, added, false);
  }
  tab.stamp = file.stamp;
  tab.outdated = false;
  tabs.markSaved(tab, currentVersion(tab));
  if (tab === tabs.active) updateStatus();
}

/** What was added at the end, or undefined when anything else changed. */
function appendedText(model: monaco.editor.ITextModel, text: string): string | undefined {
  const old = modelText(model);
  const next = text.replace(/\r\n?/g, '\n');
  return next.startsWith(old) ? next.slice(old.length) : undefined;
}

/** Keeps the lines in view where they are, also when stack traces are folded again. */
function replaceContent(tab: DocumentTab, text: string): void {
  const isActive = tab === tabs.active;
  const atEnd = isActive && isLog(tab) && isAtEnd();
  const viewState = isActive ? editor.saveViewState() : null;
  const restoreTop = isActive && !tab.filter ? keepTopLine() : undefined;
  tab.model.setValue(text);
  if (tab.filter) applyFilter(tab, tab.filter.input);
  if (!isActive) return;
  editor.restoreViewState(viewState);
  const restore = () => {
    if (tab !== tabs.active) return;
    if (atEnd) scrollToEnd();
    else restoreTop?.();
  };
  restore();
  if (tab.tracesFolded) void foldTraces(true).then(restore);
}

/** Adds text at the end. The view only moves when it already showed the end of a log. */
function appendLines(tab: DocumentTab, text: string, growing: boolean): void {
  if (text === '') return;
  const isActive = tab === tabs.active;
  const atEnd = isActive && isLog(tab) && isAtEnd();
  const last = tab.model.getLineCount();
  const column = tab.model.getLineMaxColumn(last);
  const shownBefore = editor.getModel()?.getLineCount() ?? 1;
  tab.model.applyEdits([{ range: new monaco.Range(last, column, last, column), text }]);
  // A last line that was still incomplete may already be part of the filtered view.
  if (growing || column === 1) tab.filter?.view?.update(growing);
  else if (tab.filter?.view) applyFilter(tab, tab.filter.input);
  if (!isActive) return;
  if (tab.filter) filterBar.showCount(tab);
  if (atEnd) scrollToEnd();
  if (tab.tracesFolded) void foldNewTraces(shownBefore).then(() => atEnd && tab === tabs.active && scrollToEnd());
}

const CHECK_INTERVAL_MS = 2000;
let checkingFiles = false;

/** Marks the tabs whose files other programs have changed. Reloading them is up to the user. */
async function checkFiles(): Promise<void> {
  if (checkingFiles) return;
  checkingFiles = true;
  try {
    for (const tab of [...tabs.all]) {
      if (tab.kind === 'document' && tab.follower) continue;
      const outdated = await changedOnDisk(tab);
      // The tab may have been closed or followed while the file was looked at.
      if (outdated === (tab.outdated ?? false) || !tabs.all.includes(tab) || (tab.kind === 'document' && tab.follower)) continue;
      tab.outdated = outdated;
      tabs.render();
      if (tab !== tabs.active) continue;
      updateStatus();
      if (outdated) statusBar.info(t('Die Datei wurde von einem anderen Programm geändert. „Neu laden“ zeigt den neuen Stand.', 'Another program has changed the file. “Reload” shows the new state.'));
    }
  } finally {
    checkingFiles = false;
  }
}

async function reloadActive(): Promise<void> {
  const tab = tabs.active;
  if (!tab.path) return statusBar.info(t('Dieser Tab gehört zu keiner Datei.', 'This tab does not belong to a file.'));
  if (tab.kind === 'document' && tab.follower) return;
  const text = t(`Die Änderungen in „${tab.title}“ gehen verloren.`, `The changes in “${tab.title}” will be lost.`);
  if (hasUnsavedText(tab) && !(await confirmDiscard(t('Neu laden', 'Reload'), text))) return;
  await reloadTab(tab);
  statusBar.info(t('Neu geladen', 'Reloaded'));
}

/** Files handed over by the Finder, the Dock or the terminal command. */
async function openRequests(): Promise<void> {
  await openPaths(await invoke<string[]>('take_open_requests'));
}

// --- Logs --------------------------------------------------------------------------------------

function applyFilter(tab: DocumentTab, input: FilterInput): void {
  const old = tab.filter?.view;
  const growing = tab.follower !== undefined;
  let view: FilteredView | undefined;
  statusBar.clear();
  try {
    const filter = toLogFilter(input);
    if (filter) view = new FilteredView(tab.model, filter, growing);
  } catch (error) {
    statusBar.error(error instanceof SyntaxError ? t('Ungültiger regulärer Ausdruck', 'Invalid regular expression') : errorText(error));
  }
  tab.filter = { input, view, growing };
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

function isLog(tab: DocumentTab): boolean {
  return tab.model.getLanguageId() === 'log';
}

function isAtEnd(): boolean {
  return editor.getScrollTop() + editor.getLayoutInfo().height >= editor.getScrollHeight() - 30;
}

function scrollToEnd(): void {
  editor.setScrollTop(editor.getScrollHeight());
}

function goToEnd(): void {
  editor.setPosition({ lineNumber: editor.getModel()!.getLineCount(), column: 1 });
  scrollToEnd();
}

/** Folds what came in after the given line and leaves traces alone that the user has opened. */
async function foldNewTraces(lastLine: number): Promise<void> {
  const model = editor.getModel()!;
  // The line before may be the exception the new stack frames belong to.
  const first = Math.max(1, lastLine - 1);
  const selectionLines = logFoldRanges(model.getLineCount() - first + 1, (line) => model.getLineContent(line + first - 1))
    .filter(({ trace }) => trace)
    .map(({ start }) => start + first - 2);
  if (selectionLines.length) await runFold('editor.fold', { selectionLines });
}

async function foldTraces(fold: boolean): Promise<void> {
  const restore = keepTopLine();
  await runFold(fold ? 'editor.foldAllMarkerRegions' : 'editor.unfoldAllMarkerRegions');
  restore();
}

/** Returns a function that scrolls back to the line that is at the top now. */
function keepTopLine(): () => void {
  const model = editor.getModel();
  const line = editor.getVisibleRanges()[0]?.startLineNumber ?? 1;
  const offset = editor.getScrollTop() - editor.getTopForLineNumber(line);
  return () => {
    if (editor.getModel() === model) editor.setScrollTop(editor.getTopForLineNumber(line) + offset);
  };
}

/** Monaco's fold commands scroll to the cursor afterwards. Here the lines in view stay where they are. */
async function runFold(action: string, args?: unknown): Promise<void> {
  editor.revealPositionInCenterIfOutsideViewport = () => undefined;
  try {
    await editor.getAction(action)?.run(args);
  } finally {
    // Uncovers the method of the class again.
    delete (editor as Partial<typeof editor>).revealPositionInCenterIfOutsideViewport;
  }
}

/** Both switches are settings for all logs. They take effect in the active tab, in the others once they are shown. */
function toggleTraces(): void {
  const tab = tabs.active;
  if (tab.kind !== 'document' || !isLog(tab)) {
    return statusBar.info(t('Stacktraces lassen sich nur in Logs einklappen.', 'Stack traces can only be folded in logs.'));
  }
  remember({ foldTraces: !settings.foldTraces });
  applyLogSwitches(tab);
}

function toggleFollow(): void {
  const tab = tabs.active;
  if (tab.kind !== 'document') return;
  const follow = tab.follower === undefined;
  if (follow && (!tab.path || !tab.stamp)) return statusBar.info(t('Mitlesen geht nur bei Dateien.', 'Only files can be followed.'));
  if (follow && hasUnsavedText(tab)) return statusBar.info(t('Bitte zuerst sichern oder neu laden.', 'Please save or reload first.'));
  if (isLog(tab)) remember({ followLogs: follow });
  else tab.followed = follow;
  applyLogSwitches(tab);
  if (!follow) return;
  scrollToEnd();
  statusBar.info(t('Neue Zeilen erscheinen automatisch.', 'New lines appear automatically.'));
}

/** Text with unsaved changes is left alone. */
function shouldFollow(tab: DocumentTab): boolean {
  if (!tab.path || !tab.stamp || hasUnsavedText(tab)) return false;
  return isLog(tab) ? settings.followLogs : tab.followed === true;
}

/** Brings the active tab in line with the settings. */
function applyLogSwitches(tab: DocumentTab): void {
  const fold = isLog(tab) && settings.foldTraces;
  if (fold !== (tab.tracesFolded ?? false)) {
    tab.tracesFolded = fold;
    void foldTraces(fold);
  }
  const follow = shouldFollow(tab);
  if (follow !== (tab.follower !== undefined)) {
    if (follow) startFollowing(tab);
    else stopFollowing(tab);
    updateGrowingFilter(tab);
    showDocument(tab);
    tabs.render();
  }
  updateStatus();
}

/** The last line of the file counts as complete or not, depending on whether the tab is followed. */
function updateGrowingFilter(tab: DocumentTab): void {
  if (tab.filter?.view && tab.filter.growing !== (tab.follower !== undefined)) applyFilter(tab, tab.filter.input);
}

function startFollowing(tab: DocumentTab, checkHead = true): void {
  tab.outdated = false;
  const start = tab.model.getLineContent(1).slice(0, 200).replace(/[\uD800-\uDBFF]$/, '');
  const head = checkHead ? encodeText([start], tab.encoding) : undefined;
  tab.follower = new Follower(tab.path!, tab.stamp!.size, tab.encoding, head, {
    onText: (text, size) => {
      appendLines(tab, text, true);
      tab.stamp = { size, modified: tab.stamp!.modified };
      tabs.markSaved(tab, currentVersion(tab));
    },
    onReset: () => {
      tab.follower?.stop();
      reloadTab(tab).then(
        () => {
          if (!tab.follower || !tabs.all.includes(tab)) return;
          startFollowing(tab, false);
          statusBar.info(t(`„${tab.title}“ wurde neu begonnen.`, `“${tab.title}” was started afresh.`));
        },
        (error: unknown) => failed(error),
      );
    },
    onError: (error) => failed(error),
  });
  const failed = (error: unknown) => {
    if (tab !== tabs.active) return;
    stopFollowing(tab);
    updateGrowingFilter(tab);
    showDocument(tab);
    tabs.render();
    updateStatus();
    statusBar.error(t(`Mitlesen beendet: ${errorText(error)}`, `Following ended: ${errorText(error)}`));
  };
}

function stopFollowing(tab: DocumentTab): void {
  if (!tab.follower) return;
  tab.follower.stop();
  tab.follower = undefined;
  // The stamp still carries the old time. Without a fresh one the file would look changed.
  void readStamp(tab.path!).then(({ size, modified }) => {
    if (size === tab.stamp?.size) tab.stamp = { size, modified };
  }, () => undefined);
}

// --- Converting --------------------------------------------------------------------------------

/** The tab whose whole text a command may change, or a hint why not. */
function editableDocument(): DocumentTab | undefined {
  const tab = tabs.active;
  if (tab.kind !== 'document') statusBar.info(t('Das geht nur in einem Text-Tab.', 'This only works in a text tab.'));
  else if (tab.filter?.view) statusBar.info(t('Bitte zuerst den Filter ausschalten.', 'Please turn the filter off first.'));
  else if (tab.follower) statusBar.info(t('Bitte zuerst das Mitlesen beenden.', 'Please stop following first.'));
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
  if (language !== 'json' && language !== 'yaml') return statusBar.info(t('Umwandeln ist nur für JSON und YAML verfügbar.', 'Converting is only available for JSON and YAML.'));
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
        return statusBar.info(t('Das Ergebnis ist kein Text und wird deshalb als Hex angezeigt.', 'The result is not text, so it is shown as hex.'));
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
  if (tab.kind !== 'document') return statusBar.info(t('Das geht nur in einem Text-Tab.', 'This only works in a text tab.'));
  const selection = editor.getSelection();
  const text = selection && !selection.isEmpty() ? editor.getModel()!.getValueInRange(selection) : modelText(tab.model);
  try {
    openResult(await decodeJwt(text, formatOptions()), 'json');
    statusBar.info(t('Die Signatur wurde nicht geprüft.', 'The signature was not checked.'));
  } catch (error) {
    reportFormatError(error);
  }
}

// --- Closing -----------------------------------------------------------------------------------

function mustConfirm(tab: FileTab): boolean {
  if (tab.path === undefined && settings.confirmClose === 'files') return false;
  return hasUnsavedText(tab);
}

/** Switches the active tab between text and bytes. */
function toggleHex(): void {
  const tab = tabs.active;
  if (tab.kind === 'document' && !editableDocument()) return;
  if (tab.kind === 'document') return tabs.convertToHex(tab, new HexDocument(contentBytes(tab)));
  showAsText(tab, tab.chosenEncoding);
}

function showAsText(tab: HexTab, wanted: Encoding | undefined): void {
  try {
    const { text, encoding, mixedEol } = decodeText(tab.document.bytes, wanted);
    tabs.convertToText(tab, text, encoding);
    if (mixedEol) statusBar.info(t('Gemischte Zeilenenden werden beim Sichern vereinheitlicht.', 'Mixed line endings will be unified on save.'));
  } catch (error) {
    statusBar.error(t(`Keine Textansicht möglich. ${errorText(error)}`, `No text view possible. ${errorText(error)}`));
  }
}

async function changeEncoding(encoding: Encoding): Promise<void> {
  const tab = tabs.active;
  if (tab.kind === 'hex') {
    tab.chosenEncoding = encoding;
    return showAsText(tab, encoding);
  }
  if (tab.follower) return statusBar.info(t('Bitte zuerst das Mitlesen beenden.', 'Please stop following first.'));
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

/** Returns false when the user wants to keep the tab. */
async function closeTab(tab: FileTab): Promise<boolean> {
  if (mustConfirm(tab)) {
    const choice = await confirmCloseTab(tab.title);
    if (choice === 'cancel') return false;
    if (choice === 'save' && !(await saveTab(tab, false))) return false;
  }
  tabs.remove(tab);
  return true;
}

/** Asks for each tab with unsaved text. Cancelling one keeps it and all that come after it. */
async function closeTabs(closing: FileTab[]): Promise<void> {
  // Otherwise every closed tab would show its neighbour for a moment.
  const kept = tabs.all.find((tab) => !closing.includes(tab));
  if (kept && closing.includes(tabs.active)) tabs.activate(kept);
  for (const tab of closing) if (!(await closeTab(tab))) return;
}

// --- Settings ----------------------------------------------------------------------------------

async function loadSettings(): Promise<void> {
  try {
    const text = await readSettingsText();
    if (text === undefined) return applySettings({ ...DEFAULT_SETTINGS });
    const result = parseSettings(text);
    applySettings(result.settings);
    if (result.problems.length) statusBar.error(`${t('Einstellungen ungültig', 'Invalid settings')}: ${result.problems.join(', ')}`);
  } catch (error) {
    statusBar.error(t(`Einstellungen nicht lesbar: ${errorText(error)}`, `Settings cannot be read: ${errorText(error)}`));
  }
}

function remember(change: Partial<Settings>): void {
  settings = { ...settings, ...change };
  writeSettings(settings).catch((error: unknown) => statusBar.error(errorText(error)));
}

async function changeSettings(): Promise<void> {
  const next = await editSettings(settings, await monospaceFonts());
  if (next) {
    const newLanguage = chooseLocale(next.language, navigator.languages) !== locale();
    applySettings(next);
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
  compareDialog.editor.updateOptions({ ...common, hideUnchangedRegions: { enabled: next.diffCollapse } });
  compareDialog.setLayout(next.diffLayout === 'side');
  compareDialog.setIgnoreTrim(next.diffIgnoreTrim);
  compareDialog.editor.updateOptions({ lineNumbers: next.lineNumbers ? 'on' : 'off' });
  if (tabs.active.kind === 'document') {
    showDocument(tabs.active);
    applyLogSwitches(tabs.active);
  }
  tabs.render();
}

function fontFamily(): string {
  const custom = settings.fontFamily.replace(/["\\;{}]/g, '');
  return custom ? `"${custom}", ${DEFAULT_FONT}` : DEFAULT_FONT;
}

function setFontSize(size: number): void {
  fontSize = Math.min(40, Math.max(8, size));
  editor.updateOptions({ fontSize });
  compareDialog.editor.updateOptions({ fontSize });
  hexView.configure(Number(settings.hexColumns), fontSize, fontFamily());
}

const WRAP_MODES = { off: 'off', window: 'on', column: 'wordWrapColumn', bounded: 'bounded' } as const;
let wrap: Settings['wordWrap'] = settings.wordWrap;

function setWrap(next: Settings['wordWrap']): void {
  wrap = next;
  const options = { wordWrap: WRAP_MODES[next], wordWrapColumn: settings.wrapColumn };
  editor.updateOptions(options);
  // In the comparison only `inherit` passes the mode and the column through to both sides.
  compareDialog.editor.updateOptions({ ...options, diffWordWrap: 'inherit' });
}

/** Switches for this session only: off, or back to the configured kind of wrapping. */
function toggleWrap(): void {
  setWrap(wrap !== 'off' ? 'off' : settings.wordWrap === 'off' ? 'window' : settings.wordWrap);
}

// --- Formatting and comparing ------------------------------------------------------------------

async function formatActive(): Promise<void> {
  const tab = tabs.active;
  statusBar.clear();
  if (tab.kind === 'document' && !editableDocument()) return;
  if (tab.kind === 'hex' || !canFormat(tab.model.getLanguageId() as LanguageId)) {
    return statusBar.info(t('Formatieren ist für diese Sprache nicht verfügbar.', 'Formatting is not available for this language.'));
  }
  await editor.getAction('editor.action.formatDocument')?.run();
}

function minifyActive(): void {
  const tab = tabs.active;
  if (tab.kind !== 'document' || tab.model.getLanguageId() !== 'json') {
    return statusBar.info(t('Minifizieren ist nur für JSON verfügbar.', 'Minifying is only available for JSON.'));
  }
  if (!editableDocument()) return;
  try {
    replaceText(tab.model, minifyJson(modelText(tab.model)));
  } catch (error) {
    statusBar.error(describeFormatError(error as FormatError));
  }
}

async function formatComparison(): Promise<void> {
  if (!comparison) return;
  const problems = await formatBothSides(comparison, formatOptions());
  if (problems.length) statusBar.error(problems.join(' · '));
}

async function compareTabs(): Promise<void> {
  if (tabs.all.length < 2) return statusBar.info(t('Zum Vergleichen werden zwei offene Tabs benötigt.', 'Comparing needs two open tabs.'));
  const picked = await pickTabs(tabs.all, tabs.active);
  if (!picked) return;
  const [left, right] = picked;
  if (left.kind === 'document' && right.kind === 'document') return openComparison(tabSource(left, shouldFollow(left)), tabSource(right, shouldFollow(right)));
  // As soon as one side is binary, both are compared byte by byte.
  const [leftBytes, rightBytes] = [contentBytes(left), contentBytes(right)];
  if (Math.max(leftBytes.length, rightBytes.length) > MAX_HEX_COMPARE_BYTES) {
    return statusBar.info(t('Binärdateien lassen sich nur bis 10 MB vergleichen.', 'Binary files can only be compared up to 10 MB.'));
  }
  openComparison(hexSource(left.title, leftBytes), hexSource(right.title, rightBytes));
}

async function compareClipboard(): Promise<void> {
  const tab = tabs.active;
  if (tab.kind !== 'document') return statusBar.info(t('Bitte zuerst einen Text-Tab auswählen.', 'Please select a text tab first.'));
  const clipboard = await clipboardSource();
  if (!clipboard) return statusBar.info(t('Die Zwischenablage enthält keinen Text.', 'The clipboard contains no text.'));
  openComparison(tabSource(tab, shouldFollow(tab)), clipboard);
}

/** Monaco computes no differences beyond this size. */
const MAX_COMPARE_LENGTH = 50 * 1024 * 1024;

function openComparison(left: CompareSource, right: CompareSource): void {
  if ([left, right].some(({ model }) => model.getValueLength() > MAX_COMPARE_LENGTH)) {
    for (const source of [left, right]) if (source.ownedByComparison) source.model.dispose();
    return statusBar.info(t('Vergleichen ist nur bis 50 MB je Seite möglich.', 'Comparing is only possible up to 50 MB per side.'));
  }
  comparison = new Comparison(left, right);
  for (const { model, ownedByComparison } of comparison.sources) {
    // Quitting has to know about text that exists in the comparison only.
    if (ownedByComparison) model.onDidChangeContent(() => tabs.render());
  }
  for (const part of PAGE) part.inert = true;
  byId('compare').append(byId('statusbar'));
  statusBar.clear();
  statusBar.showComparison(undefined);
  compareDialog.show(comparison);
}

/**
 * What is behind the dialog. The status bar moves into it. The content only ignores the mouse, because
 * Monaco puts the context menus of all editors into the first one, and they need the focus.
 */
const PAGE = ['toolbar', 'tabs', 'hexbar', 'filterbar'].map(byId);

/** Returns false when the user wants to keep the comparison. */
async function closeComparison(): Promise<boolean> {
  const closing = comparison;
  if (!closing) return true;
  if (closing.hasUnsavedText()) {
    const text = t('Der geänderte Text aus der Zwischenablage geht verloren.', 'The changed text from the clipboard will be lost.');
    if (!(await confirmDiscard(t('Vergleich schließen', 'Close Comparison'), text))) return false;
    if (comparison !== closing) return true;
  }
  comparison = undefined;
  compareDialog.hide();
  closing.dispose();
  document.body.append(byId('statusbar'));
  for (const part of PAGE) part.inert = false;
  statusBar.clear();
  tabs.render();
  updateStatus();
  if (tabs.active.kind === 'hex') hexView.focus();
  else editor.focus();
  return true;
}

/** Saves what the comparison changed in files. Texts without a file stay open in their tabs. */
async function saveCompared(): Promise<void> {
  const changed = tabs.all.filter((tab) => tab.kind === 'document' && tab.path && comparison!.uses(tab.model) && hasUnsavedText(tab));
  if (changed.length === 0) return statusBar.info(t('Keine Datei wurde geändert.', 'No file was changed.'));
  for (const tab of changed) if (!(await saveTab(tab, false))) return;
}

// --- Commands ----------------------------------------------------------------------------------

/** Undo and redo belong to a focused text field, for example in the find widget. */
function undoRedo(command: 'undo' | 'redo'): void {
  const focused = document.activeElement;
  if (focused?.closest('.find-widget, .quick-input-widget, dialog form, #hexbar, #filterbar')) document.execCommand(command);
  else if (tabs.active.kind === 'hex' && !comparison) hexView[command]();
  else focusedEditor().trigger('menu', command, null);
}

function focusedEditor(): monaco.editor.ICodeEditor {
  return comparison ? compareDialog.sideEditor(compareDialog.focusedSide) : editor;
}

function editorAction(id: string): void {
  const target = focusedEditor();
  target.focus();
  void target.getAction(id)?.run();
}

const ACTIONS: Record<CommandId, () => unknown> = {
  new: newTab,
  open: async () => openPaths(await pickFiles()),
  close: () => (comparison ? closeComparison() : closeTab(tabs.active)),
  closeOthers: () => closeTabs(tabs.all.filter((tab) => tab !== tabs.active)),
  closeAll: () => closeTabs([...tabs.all]),
  save: () => (comparison ? saveCompared() : saveTab(tabs.active, false)),
  saveAs: () => saveTab(tabs.active, true),
  settings: changeSettings,
  checkUpdates: () => updates.checkNow(),
  quit: () => getCurrentWindow().close(),
  undo: () => undoRedo('undo'),
  redo: () => undoRedo('redo'),
  find: () => (tabs.active.kind === 'hex' && !comparison ? hexView.focusSearch() : editorAction('actions.find')),
  replace: () => (comparison || tabs.active.kind !== 'hex') && editorAction('editor.action.startFindReplaceAction'),
  format: () => (comparison ? formatComparison() : formatActive()),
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
  toggleLayout: () => comparison && compareDialog.toggleLayout(),
  nextDiff: () => comparison && compareDialog.go('next'),
  previousDiff: () => comparison && compareDialog.go('previous'),
  nextTab: () => tabs.step(1),
  previousTab: () => tabs.step(-1),
  toggleWrap: toggleWrap,
  hex: toggleHex,
  zoomIn: () => setFontSize(fontSize + 1),
  zoomOut: () => setFontSize(fontSize - 1),
  zoomReset: () => setFontSize(settings.fontSize),
  palette: () => (comparison || tabs.active.kind !== 'hex') && editorAction('editor.action.quickCommand'),
};

const IN_COMPARISON: ReadonlySet<CommandId> = new Set([
  'close', 'save', 'undo', 'redo', 'find', 'replace', 'format', 'formatBoth', 'toggleLayout', 'nextDiff', 'previousDiff',
  'toggleWrap', 'zoomIn', 'zoomOut', 'zoomReset', 'palette',
]);

function run(id: CommandId): void {
  // Commands must not act on the page behind an open dialog.
  if (id !== 'quit' && document.querySelector('dialog[open]:not(#compare)')) return;
  if (id !== 'quit' && comparison && !IN_COMPARISON.has(id)) return;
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
  if (!MONACO_OWN.has(id)) editor.addAction({ id: `nabuedit.${id}`, label, run: () => run(id) });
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
  const unsaved = tabs.all.filter(mustConfirm).map(({ title }) => title);
  if (comparison?.hasUnsavedText()) unsaved.push(t('Zwischenablage', 'Clipboard'));
  return unsaved;
}

const updates = new Updates(statusBar, () => mayDiscardAll(t('Update installieren', 'Install Update')));
let askingToQuit = false;
await appWindow.onCloseRequested(async (event) => {
  if (unsavedTitles().length === 0) return;
  event.preventDefault();
  if (askingToQuit) return;
  askingToQuit = true;
  try {
    if (await mayDiscardAll(t('NabuEdit beenden', 'Quit NabuEdit'))) await appWindow.destroy();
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
window.setInterval(() => void checkFiles(), CHECK_INTERVAL_MS);
await listen('open-requests', () => void openRequests());
await openRequests();
if (settings.updateCheck === 'ask') remember({ updateCheck: (await askUpdateCheck()) ? 'on' : 'off' });
// Without a connection there is simply nothing to offer.
if (settings.updateCheck === 'on') updates.check().catch((error: unknown) => console.warn('updates', error));
