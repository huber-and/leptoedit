import { errorText, type App } from '../core/app';
import type { DocumentView } from '../core/document-view';
import { t } from '../core/i18n';
import { monaco } from '../core/monaco-setup';
import { currentVersion, type DocumentTab } from '../core/tabs';
import { readStamp } from '../documents/files';
import { Follower } from '../documents/follow';
import { encodeText } from '../documents/text-codec';
import { MAX_LOG_LINES, type Kube } from '../kube/kube';
import { isLogRef, type KubeLogRef } from '../kube/kube-text';
import { LogFollower } from './log-follower';
import type { LogLens } from './log-lens';

/** Following a growing file or the log of a pod. */
export function createLogFollowing(app: App, view: DocumentView, lens: LogLens, kube: Kube, reload: (tab: DocumentTab) => Promise<void>) {
  const { editor, statusBar, tabs, updateStatus } = app;
  const { showDocument, isAtEnd, scrollToEnd } = view;
  const { appendLines, buildView, refreshView } = lens;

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

  return { startFollowing, stopFollowing };
}
