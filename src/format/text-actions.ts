import { errorText, type App } from '../core/app';
import type { LanguageId } from '../languages/detect';
import { describeFormatError } from '../compare/diff';
import { canFormat, FormatError, minifyJson, type FormatOptions } from './format';
import { HexDocument } from '../hex/hex-document';
import { t } from '../core/i18n';
import { modelText, replaceText } from '../core/monaco-setup';
import { findSortOrder, orderAt, type SortOrder } from '../sort/sort-orders';
import { pickSortOrder } from '../sort/sort-picker';
import type { DocumentTab } from '../core/tabs';
import { isLocked } from '../kube/kube-state';
import { decodeText } from '../documents/text-codec';
import { decodeJwt, jsonToYaml, sortKeys, yamlToJson } from './transform';
import { toggleColumns } from './columns';

/** Commands that change or convert the text of the active tab. */
export function createTextActions(app: App, formatOptions: () => FormatOptions, sortOrders: () => readonly SortOrder[]) {
  const { editor, statusBar, tabs } = app;

  /** The tab whose whole text a command may change, or a hint why not. */
  function editableDocument(): DocumentTab | undefined {
    const tab = tabs.active;
    if (tab.kind !== 'document') statusBar.info(t('Das geht nur in einem Text-Tab.', 'This only works in a text tab.'));
    else if (isLocked(tab)) statusBar.info(t('Das Objekt aus dem Cluster ist schreibgeschützt.', 'The object from the cluster is read-only.'));
    else if (tab.lens?.filtered) statusBar.info(t('Bitte zuerst den Filter ausschalten.', 'Please turn the filter off first.'));
    else if (tab.lens) statusBar.info(t('Bitte zuerst die lesbare Ansicht ausschalten.', 'Please turn the readable view off first.'));
    else if (tab.follower) statusBar.info(t('Bitte zuerst das Mitlesen beenden.', 'Please stop following first.'));
    else return tab;
    return undefined;
  }

  function reportFormatError(error: unknown): void {
    statusBar.error(error instanceof FormatError ? describeFormatError(error) : errorText(error));
  }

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

  /**
   * Sorts every level, or only the one at the given position. Without a chosen order, the first level
   * follows the one that fits the document.
   */
  async function sortActive({ position, chosen }: { position?: { lineNumber: number; column: number }; chosen?: SortOrder } = {}): Promise<void> {
    const tab = editableDocument();
    if (!tab) return;
    try {
      const version = tab.model.getVersionId();
      const fileName = tab.path?.split(/[\\/]/).pop() ?? '';
      const used = new Set<string>();
      const sorted = await sortKeys(tab.model.getLanguageId() as LanguageId, modelText(tab.model), formatOptions(), {
        order: (keys) => {
          const order = chosen ?? findSortOrder(sortOrders(), keys, fileName);
          if (!order) return () => [];
          used.add(order.name);
          return (path) => orderAt(order, path);
        },
        at: position && { line: position.lineNumber, column: position.column },
      });
      if (tab.model.isDisposed() || tab.model.getVersionId() !== version) return;
      const viewState = tab === tabs.active ? editor.saveViewState() : null;
      replaceText(tab.model, sorted);
      editor.restoreViewState(viewState);
      if (used.size) statusBar.info(`${t('Sortierung', 'Sort order')}: ${[...used].join(', ')}`);
    } catch (error) {
      reportFormatError(error);
    }
  }

  async function sortBy(): Promise<void> {
    const tab = editableDocument();
    if (!tab) return;
    if (!['json', 'jsonc', 'yaml'].includes(tab.model.getLanguageId())) return statusBar.info(t('Sortieren ist nur für JSON und YAML verfügbar', 'Sorting is only available for JSON and YAML'));
    const chosen = await pickSortOrder(sortOrders());
    if (chosen) await sortActive({ chosen });
    editor.focus();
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

  function toggleColumnsActive(): void {
    const tab = tabs.active;
    if (tab.kind !== 'document' || !['csv', 'tsv'].includes(tab.model.getLanguageId())) {
      return statusBar.info(t('Spalten ausrichten geht nur bei CSV und TSV.', 'Aligning columns only works for CSV and TSV.'));
    }
    toggleColumns(tab, (text) => statusBar.info(text));
  }

  return { editableDocument, reportFormatError, formatActive, toggleColumnsActive, minifyActive, sortActive, sortBy, convertActive, openResult, replaceSelection, showJwt };
}

export type TextActions = ReturnType<typeof createTextActions>;
