import type { App } from './app';
import { t } from './i18n';
import { logFoldRanges } from '../logs/log-folding';
import type { DocumentTab } from './tabs';
import { isLocked } from '../kube/kube-state';

/** How the editor shows a tab: its text, its position and its folded stack traces. */
export function createDocumentView(app: Pick<App, 'settings' | 'editor'>) {
  const { editor } = app;

  /** Shows the tab's text, or only the lines its filter lets through. */
  function showDocument(tab: DocumentTab): void {
    const view = tab.lens?.view;
    editor.setModel(view?.model ?? tab.model);
    editor.updateOptions({
      readOnly: view !== undefined || tab.follower !== undefined || isLocked(tab),
      readOnlyMessage: { value: isLocked(tab) ? t('Das Objekt aus dem Cluster ist schreibgeschützt.', 'The object from the cluster is read-only.') : tab.lens?.filtered ? t('Der gefilterte Text ist schreibgeschützt.', 'The filtered text is read-only.') : view ? t('Die lesbare Ansicht ist schreibgeschützt.', 'The readable view is read-only.') : t('Die Datei wird gerade live mitgelesen.', 'The file is being followed.') },
      lineNumbers: !app.settings.lineNumbers ? 'off' : view ? (line) => String(view.sourceLine(line)) : 'on',
    });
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

  return { showDocument, isAtEnd, scrollToEnd, goToEnd, foldNewTraces, foldTraces, keepTopLine };
}

export type DocumentView = ReturnType<typeof createDocumentView>;
