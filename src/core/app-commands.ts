import type { Comparing } from '../compare/comparing';
import type { CompareDialog } from '../compare/diff';
import type { HexView } from '../hex/hex-view';
import { isMac, type Command } from '../ui/commands';
import type { App } from './app';
import type { Appearance } from './appearance';
import { t } from './i18n';
import type { monaco } from './monaco-setup';

/** Editing, searching, the view, tabs and the app itself. */
export function appCommands(app: App, parts: {
  comparing: () => Comparing;
  compareDialog: CompareDialog;
  hexView: HexView;
  appearance: Appearance;
  settings: () => Promise<void>;
  checkUpdates: () => Promise<void>;
  quit: () => Promise<void>;
}): Command[] {
  const { editor, tabs } = app;
  const { comparing, compareDialog, hexView, appearance } = parts;
  const inHex = () => tabs.active.kind === 'hex' && !comparing().current;

  function focusedEditor(): monaco.editor.ICodeEditor {
    return comparing().current ? compareDialog.sideEditor(compareDialog.focusedSide) : editor;
  }

  function editorAction(id: string): void {
    const target = focusedEditor();
    target.focus();
    void target.getAction(id)?.run();
  }

  /** Undo and redo belong to a focused text field, for example in the find widget. */
  function undoRedo(command: 'undo' | 'redo'): void {
    const focused = document.activeElement;
    if (focused?.closest('.find-widget, .quick-input-widget, dialog form, #hexbar, #filterbar')) document.execCommand(command);
    else if (inHex()) hexView[command]();
    else focusedEditor().trigger('menu', command, null);
  }

  const native = { nativeKeys: true, editorAction: false, inComparison: true } as const;
  return [
    { id: 'settings', label: t('Einstellungen …', 'Settings …'), keys: 'CmdOrCtrl+,', run: parts.settings, menu: isMac ? { in: 'app', group: 1, order: 10 } : { in: 'file', group: 3, order: 10 }, toolbar: { icon: 'settings-gear', group: 0, order: 10, right: true } },
    { id: 'checkUpdates', label: t('Nach Updates suchen …', 'Check for Updates …'), run: parts.checkUpdates, menu: { in: isMac ? 'app' : 'help', group: 0, order: 10 } },
    { id: 'quit', label: t('NabuEdit beenden', 'Quit NabuEdit'), keys: 'CmdOrCtrl+Q', inComparison: true, overDialogs: true, run: parts.quit, menu: isMac ? { in: 'app', group: 3, order: 10 } : { in: 'file', group: 4, order: 10 } },
    { id: 'undo', label: t('Rückgängig', 'Undo'), keys: 'CmdOrCtrl+Z', ...native, run: () => undoRedo('undo'), menu: { in: 'edit', group: 0, order: 10 }, toolbar: { icon: 'discard', group: 1, order: 10 } },
    { id: 'redo', label: t('Wiederholen', 'Redo'), keys: 'CmdOrCtrl+Shift+Z', ...native, run: () => undoRedo('redo'), menu: { in: 'edit', group: 0, order: 20 }, toolbar: { icon: 'redo', group: 1, order: 20 } },
    {
      id: 'find', label: t('Suchen …', 'Find …'), keys: 'CmdOrCtrl+F', ...native, run: () => (inHex() ? hexView.focusSearch() : editorAction('actions.find')),
      menu: { in: 'edit', group: 2, order: 10 }, toolbar: { icon: 'search', group: 1, order: 30 },
    },
    {
      id: 'replace', label: t('Ersetzen …', 'Replace …'), editorAction: false, inComparison: true, enabled: ({ document }) => document !== undefined,
      run: () => !inHex() && editorAction('editor.action.startFindReplaceAction'), menu: { in: 'edit', group: 2, order: 20 },
    },
    {
      id: 'palette', label: t('Befehlspalette', 'Command Palette'), keys: 'F1', ...native, enabled: ({ document }) => document !== undefined,
      run: () => !inHex() && editorAction('editor.action.quickCommand'), menu: { in: 'view', group: 2, order: 10 },
    },
    { id: 'toggleWrap', label: t('Zeilenumbruch umschalten', 'Toggle Line Wrapping'), inComparison: true, run: appearance.toggleWrap, menu: { in: 'view', group: 1, order: 10 } },
    { id: 'zoomIn', label: t('Schrift vergrößern', 'Increase Font Size'), inComparison: true, run: () => appearance.zoom(1), menu: { in: 'view', group: 1, order: 20 } },
    { id: 'zoomOut', label: t('Schrift verkleinern', 'Decrease Font Size'), inComparison: true, run: () => appearance.zoom(-1), menu: { in: 'view', group: 1, order: 30 } },
    { id: 'zoomReset', label: t('Schriftgröße zurücksetzen', 'Reset Font Size'), inComparison: true, run: () => appearance.resetZoom(), menu: { in: 'view', group: 1, order: 40 } },
    { id: 'nextTab', label: t('Nächster Tab', 'Next Tab'), keys: 'Ctrl+Tab', run: () => tabs.step(1), menu: { in: 'window', group: 1, order: 10 } },
    { id: 'previousTab', label: t('Vorheriger Tab', 'Previous Tab'), keys: 'Ctrl+Shift+Tab', run: () => tabs.step(-1), menu: { in: 'window', group: 1, order: 20 } },
  ];
}
