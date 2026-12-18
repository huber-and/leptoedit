import type { App } from './app';
import type { CompareDialog } from '../compare/diff';
import type { DocumentView } from './document-view';
import type { HexView } from '../hex/hex-view';
import type { Logs } from '../logs/logs';
import { monaco, setTheme } from './monaco-setup';
import type { Settings } from '../settings/settings';

const DEFAULT_FONT = "'SF Mono', Menlo, Consolas, monospace";
const WRAP_MODES = { off: 'off', window: 'on', column: 'wordWrapColumn', bounded: 'bounded' } as const;

/** Applies the settings to the editor, the comparison and the hex view. */
export function createAppearance(app: App, parts: { compareDialog: CompareDialog; hexView: HexView; view: DocumentView; logs: Logs }) {
  const { editor, tabs } = app;
  const { compareDialog, hexView, view, logs } = parts;
  let fontSize = app.settings.fontSize;
  let wrap = app.settings.wordWrap;

  function applySettings(next: Settings): void {
    app.settings = next;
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
      view.showDocument(tabs.active);
      logs.applyLogSwitches(tabs.active);
    }
    tabs.render();
  }

  function fontFamily(): string {
    const custom = app.settings.fontFamily.replace(/["\\;{}]/g, '');
    return custom ? `"${custom}", ${DEFAULT_FONT}` : DEFAULT_FONT;
  }

  function setFontSize(size: number): void {
    fontSize = Math.min(40, Math.max(8, size));
    editor.updateOptions({ fontSize });
    compareDialog.editor.updateOptions({ fontSize });
    hexView.configure(Number(app.settings.hexColumns), fontSize, fontFamily());
  }

  function setWrap(next: Settings['wordWrap']): void {
    wrap = next;
    const options = { wordWrap: WRAP_MODES[next], wordWrapColumn: app.settings.wrapColumn };
    editor.updateOptions(options);
    // In the comparison only `inherit` passes the mode and the column through to both sides.
    compareDialog.editor.updateOptions({ ...options, diffWordWrap: 'inherit' });
  }

  /** Switches for this session only: off, or back to the configured kind of wrapping. */
  function toggleWrap(): void {
    setWrap(wrap !== 'off' ? 'off' : app.settings.wordWrap === 'off' ? 'window' : app.settings.wordWrap);
  }

  return {
    applySettings,
    toggleWrap,
    zoom: (step: number) => setFontSize(fontSize + step),
    resetZoom: () => setFontSize(app.settings.fontSize),
  };
}

export type Appearance = ReturnType<typeof createAppearance>;
