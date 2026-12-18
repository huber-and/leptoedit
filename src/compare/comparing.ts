import type { App } from '../core/app';
import { pickTabs } from './compare-picker';
import { confirmDiscard } from '../ui/dialogs';
import { clipboardSource, Comparison, formatBothSides, hexSource, snapshotSource, MAX_HEX_COMPARE_BYTES, tabSource, type CompareDialog, type CompareSource } from './diff';
import type { Documents } from '../documents/documents';
import type { FormatOptions } from '../format/format';
import type { HexView } from '../hex/hex-view';
import { t } from '../core/i18n';
import { isLogRef, manifestText } from '../kube/kube-text';
import type { Logs } from '../logs/logs';
import { modelText } from '../core/monaco-setup';
import { hasUnsavedText, type DocumentTab } from '../core/tabs';
import { isLocked } from '../kube/kube-state';

/** Monaco computes no differences beyond this size. */
const MAX_COMPARE_LENGTH = 50 * 1024 * 1024;

/**
 * What is behind the dialog. The status bar moves into it. The content only ignores the mouse, because
 * Monaco puts the context menus of all editors into the first one, and they need the focus.
 */
const PAGE = ['toolbar', 'tabs', 'hexbar', 'filterbar', 'clusterbar'].map((id) => document.getElementById(id)!);

/** Opens, closes and saves the comparison. There is at most one. */
export function createComparing(app: App, parts: {
  dialog: CompareDialog;
  logs: Logs;
  documents: Documents;
  hexView: HexView;
  formatOptions: () => FormatOptions;
}) {
  const { editor, statusBar, tabs, updateStatus } = app;
  const { dialog: compareDialog, logs, documents, hexView, formatOptions } = parts;
  let comparison: Comparison | undefined;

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
    if (left.kind === 'document' && right.kind === 'document') return openComparison(...(await textSources(left, right)));
    // As soon as one side is binary, both are compared byte by byte.
    const [leftBytes, rightBytes] = [documents.contentBytes(left), documents.contentBytes(right)];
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
    openComparison(lend(tab), clipboard);
  }

  async function textSources(left: DocumentTab, right: DocumentTab): Promise<[CompareSource, CompareSource]> {
    // An object of a cluster only shows its content, so a manifest beside it is brought into the same form.
    const content = async (tab: DocumentTab, other: DocumentTab) => (other.origin && !isLogRef(other.origin) && other.origin.key === undefined && !tab.origin ? manifestText(modelText(tab.model)) : undefined);
    const texts = [await content(left, right), await content(right, left)];
    const source = (tab: DocumentTab, text: string | undefined) =>
      text === undefined ? lend(tab) : snapshotSource(t(`${tab.title} (Inhalt)`, `${tab.title} (content)`), text);
    return [source(left, texts[0]), source(right, texts[1])];
  }

  function lend(tab: DocumentTab): CompareSource {
    return tabSource(tab, isLocked(tab) || logs.shouldFollow(tab));
  }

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
    document.getElementById('compare')!.append(document.getElementById('statusbar')!);
    statusBar.clear();
    statusBar.showComparison(undefined);
    compareDialog.show(comparison);
    updateStatus();
  }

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
    document.body.append(document.getElementById('statusbar')!);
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
    for (const tab of changed) if (!(await documents.saveTab(tab, false))) return;
  }

  return {
    /** What the dialog shows while it is open. */
    get current() {
      return comparison;
    },
    formatComparison, compareTabs, compareClipboard, openComparison, closeComparison, saveCompared,
  };
}

export type Comparing = ReturnType<typeof createComparing>;
