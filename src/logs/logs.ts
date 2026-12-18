import { errorText, type App } from '../core/app';
import { isLogRef, type KubeLogRef } from '../kube/kube-text';
import type { DocumentView } from '../core/document-view';
import { readStamp } from '../documents/files';
import { Follower } from '../documents/follow';
import { t } from '../core/i18n';
import { MAX_LOG_LINES, type Kube } from '../kube/kube';
import { LogFollower } from './log-follower';
import type { LogFilter } from './log-filter';
import { createLogFormatter, type LogFormat } from './log-format';
import { FilteredView, toLogFilter, type FilterBar, type FilterInput } from './log-view';
import { monaco } from '../core/monaco-setup';
import { currentVersion, hasUnsavedText, type DocumentTab } from '../core/tabs';
import { encodeText } from '../documents/text-codec';

/** The readable view keeps a second text in memory. */
const MAX_READABLE_LENGTH = 100 * 1024 * 1024;

/** Filtering, reading, folding and following. */
export function createLogs(app: App, view: DocumentView, filterBar: FilterBar, kube: Kube, reload: (tab: DocumentTab) => Promise<void>) {
  const { editor, statusBar, tabs, updateStatus, remember } = app;
  const { showDocument, isAtEnd, scrollToEnd, foldTraces, foldNewTraces, keepTopLine } = view;

  function applyFilter(tab: DocumentTab, input: FilterInput): void {
    tab.filter = { input };
    buildView(tab);
  }

  /** The text of the tab through its filter and in a readable form. Without both, the text itself is shown. */
  function buildView(tab: DocumentTab): void {
    const old = tab.lens?.view;
    const growing = tab.follower !== undefined;
    statusBar.clear();
    let filter: LogFilter | undefined;
    try {
      filter = tab.filter && toLogFilter(tab.filter.input);
    } catch (error) {
      statusBar.error(error instanceof SyntaxError ? t('Ungültiger regulärer Ausdruck', 'Invalid regular expression') : errorText(error));
    }
    const format = formatOf(tab);
    tab.lens = filter || format
      ? {
          view: new FilteredView(tab.model, filter ?? { minLevel: undefined, matches: undefined }, growing, format ? createLogFormatter(logFormat()) : undefined),
          filtered: filter !== undefined,
          growing,
          format,
        }
      : undefined;
    if (tab === tabs.active) {
      showDocument(tab);
      if (tab.tracesFolded) void foldTraces(true);
      if (tab.filter) filterBar.showCount(tab);
      updateStatus();
    } else {
      tab.viewState = null;
    }
    old?.model.dispose();
  }

  const logFormat = (): LogFormat => ({ pattern: app.settings.logPattern, hidden: app.settings.logHidden, names: app.settings.logNames });

  /** Tells the readable forms apart. Undefined when the text is shown as it is. */
  function formatOf(tab: DocumentTab): string | undefined {
    if (!app.settings.readableLogs || !isLog(tab) || tab.model.getValueLength() > MAX_READABLE_LENGTH || !hasRecords(tab)) return undefined;
    return JSON.stringify(logFormat());
  }

  /** A log without structured lines needs no second text and stays editable. */
  function hasRecords({ model }: DocumentTab): boolean {
    const format = createLogFormatter(logFormat());
    const count = model.getLineCount();
    for (let line = 1; line <= count; line++) {
      // The start and the end have to do for a long log.
      if (line === 200 && count > 400) line = count - 200;
      if (format(model.getLineContent(line))) return true;
    }
    return false;
  }

  /** Brings what is shown in line with the settings and with following, and keeps the place. */
  function refreshView(tab: DocumentTab): void {
    const format = formatOf(tab);
    const { lens } = tab;
    if (lens ? lens.format === format && lens.growing === (tab.follower !== undefined) : !format) return;
    // When the tab is only about to be shown, the position of the old view would mean other lines.
    const isShown = editor.getModel() === (lens?.view.model ?? tab.model);
    if (!isShown && lens?.format !== format) tab.viewState = null;
    if (!isShown) return buildView(tab);
    const atEnd = isAtEnd();
    const source = (line: number) => lens?.view.sourceLine(line) ?? line;
    const top = source(editor.getVisibleRanges()[0]?.startLineNumber ?? 1);
    const cursor = source(editor.getPosition()?.lineNumber ?? 1);
    buildView(tab);
    const shown = (line: number) => tab.lens?.view.lineOf(line) ?? line;
    const restore = () => {
      if (tab !== tabs.active) return;
      editor.setPosition({ lineNumber: shown(cursor), column: 1 });
      if (atEnd) scrollToEnd();
      else editor.setScrollTop(editor.getTopForLineNumber(shown(top)));
    };
    restore();
    if (tab.tracesFolded) void foldTraces(true).then(restore);
  }

  function toggleReadable(): void {
    const tab = tabs.active;
    if (tab.kind !== 'document' || !isLog(tab)) return statusBar.info(t('Die lesbare Ansicht gibt es nur für Logs.', 'The readable view is only for logs.'));
    remember({ readableLogs: !app.settings.readableLogs });
    applyLogSwitches(tab);
    if (!app.settings.readableLogs || tab.lens?.format) return;
    statusBar.info(
      tab.model.getValueLength() > MAX_READABLE_LENGTH
        ? t('Das Log ist für die lesbare Ansicht zu groß.', 'The log is too large for the readable view.')
        : t('Dieses Log enthält keine Zeilen in logfmt, JSON oder klog.', 'This log has no lines in logfmt, JSON or klog.'),
    );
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
    const line = tab.lens?.view.sourceLine(editor.getPosition()?.lineNumber ?? 1);
    tab.filter = undefined;
    filterBar.hide();
    if (tab.lens) buildView(tab);
    else showDocument(tab);
    const reveal = () => {
      if (line === undefined || tab !== tabs.active) return;
      const lineNumber = tab.lens?.view.lineOf(line) ?? line;
      editor.setPosition({ lineNumber, column: 1 });
      editor.revealLineInCenter(lineNumber);
    };
    if (tab.tracesFolded) void foldTraces(true).then(reveal);
    else reveal();
    updateStatus();
    editor.focus();
  }

  /** Both switches are settings for all logs. They take effect in the active tab, in the others once they are shown. */
  function toggleTraces(): void {
    const tab = tabs.active;
    if (tab.kind !== 'document' || !isLog(tab)) {
      return statusBar.info(t('Stacktraces lassen sich nur in Logs einklappen.', 'Stack traces can only be folded in logs.'));
    }
    remember({ foldTraces: !app.settings.foldTraces });
    applyLogSwitches(tab);
  }

  function toggleFollow(): void {
    const tab = tabs.active;
    if (tab.kind !== 'document') return;
    const follow = tab.follower === undefined;
    if (follow && !canFollow(tab)) {
      return statusBar.info(
        isLogRef(tab.origin)
          ? t('Der vorherige Lauf ist beendet, es kommen keine neuen Zeilen.', 'The previous run has ended, so there will be no new lines.')
          : t('Mitlesen geht nur bei Dateien und Logs von Pods.', 'Only files and logs of pods can be followed.'),
      );
    }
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
    if (!canFollow(tab) || hasUnsavedText(tab)) return false;
    return isLog(tab) ? app.settings.followLogs : tab.followed === true;
  }

  /** Brings the active tab in line with the app.settings. */
  function applyLogSwitches(tab: DocumentTab): void {
    const fold = isLog(tab) && app.settings.foldTraces;
    if (fold !== (tab.tracesFolded ?? false)) {
      tab.tracesFolded = fold;
      void foldTraces(fold);
    }
    const follow = shouldFollow(tab);
    if (follow !== (tab.follower !== undefined)) {
      if (follow) startFollowing(tab);
      else stopFollowing(tab);
      refreshView(tab);
      showDocument(tab);
      tabs.render();
    } else refreshView(tab);
    updateStatus();
  }

  function startFollowing(tab: DocumentTab, checkHead = true): void {
    if (isLogRef(tab.origin)) return startFollowingPod(tab, tab.origin);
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
        reload(tab).then(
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
    const failed = (error: unknown) => followingFailed(tab, error);
  }

  function startFollowingPod(tab: DocumentTab, ref: KubeLogRef): void {
    tab.follower = new LogFollower(kube, ref, tab.position, {
      onText: (text, position) => {
        tab.position = position;
        appendLines(tab, text, true);
        dropOldLines(tab);
        tabs.markSaved(tab, currentVersion(tab));
      },
      onInterrupted: (problem) => {
        if (tab === tabs.active) statusBar.info(t(`Unterbrochen, es wird neu verbunden: ${problem}`, `Interrupted, connecting again: ${problem}`));
      },
      onError: (error) => followingFailed(tab, error),
    });
  }

  function followingFailed(tab: DocumentTab, error: unknown): void {
    if (tab !== tabs.active) return;
    stopFollowing(tab);
    refreshView(tab);
    showDocument(tab);
    tabs.render();
    updateStatus();
    statusBar.error(t(`Mitlesen beendet: ${errorText(error)}`, `Following ended: ${errorText(error)}`));
  }

  /** Keeps the log of a pod from filling the memory. A tenth goes at once, because dropping lines takes a while. */
  function dropOldLines(tab: DocumentTab): void {
    const { model } = tab;
    if (model.getLineCount() <= MAX_LOG_LINES * 1.1) return;
    const count = model.getLineCount() - MAX_LOG_LINES;
    const inView = tab === tabs.active && !tab.lens;
    const atEnd = tab === tabs.active && isAtEnd();
    const height = inView ? editor.getTopForLineNumber(count + 1) : 0;
    const top = editor.getScrollTop();
    model.applyEdits([{ range: new monaco.Range(1, 1, count + 1, 1), text: '' }]);
    if (tab.lens) buildView(tab);
    if (atEnd) scrollToEnd();
    else if (inView) editor.setScrollTop(Math.max(0, top - height));
    if (tab.trimmed) return;
    tab.trimmed = true;
    statusBar.info(t(`Das Log ist lang. Es bleiben die letzten ${MAX_LOG_LINES.toLocaleString('de-DE')} Zeilen.`, `The log is long. The last ${MAX_LOG_LINES.toLocaleString('en-US')} lines are kept.`));
  }

  function stopFollowing(tab: DocumentTab): void {
    if (!tab.follower) return;
    tab.follower.stop();
    tab.follower = undefined;
    // The stamp still carries the old time. Without a fresh one the file would look changed.
    if (!tab.path) return;
    void readStamp(tab.path).then(({ size, modified }) => {
      if (size === tab.stamp?.size) tab.stamp = { size, modified };
    }, () => undefined);
  }

  /** Keeps the lines in view where they are, also when stack traces are folded again. */
  function replaceContent(tab: DocumentTab, text: string): void {
    const isActive = tab === tabs.active;
    const atEnd = isActive && isLog(tab) && isAtEnd();
    const viewState = isActive ? editor.saveViewState() : null;
    const restoreTop = isActive && !tab.lens ? keepTopLine() : undefined;
    tab.model.setValue(text);
    if (tab.lens) buildView(tab);
    else refreshView(tab);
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
    if (!tab.lens) refreshView(tab);
    else if (growing || column === 1) tab.lens.view.update(growing);
    else buildView(tab);
    if (!isActive) return;
    if (tab.filter) filterBar.showCount(tab);
    if (atEnd) scrollToEnd();
    if (tab.tracesFolded) void foldNewTraces(shownBefore).then(() => atEnd && tab === tabs.active && scrollToEnd());
  }

  return { applyFilter, toggleFilter, closeFilter, refreshView, toggleReadable, toggleTraces, toggleFollow, shouldFollow, applyLogSwitches, startFollowing, stopFollowing, replaceContent, appendLines };
}

/** A file, the running container of a pod, or a deployment. */
export function canFollow(tab: DocumentTab): boolean {
  if (isLogRef(tab.origin)) return tab.origin.kind === 'Deployment' || !tab.origin.previous;
  return tab.path !== undefined && tab.stamp !== undefined;
}

export function isLog(tab: DocumentTab): boolean {
  return tab.model.getLanguageId() === 'log';
}

export type Logs = ReturnType<typeof createLogs>;
