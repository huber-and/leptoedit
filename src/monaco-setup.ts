// The translation must be registered before any other Monaco module is evaluated.
import 'monaco-editor/nls/lang/de';
import 'monaco-editor/features/register.all';
import 'monaco-editor/languages/definitions/yaml/register';
import 'monaco-editor/languages/definitions/xml/register';
import 'monaco-editor/languages/definitions/markdown/register';
import { jsonDefaults } from 'monaco-editor/languages/features/json/register';
import * as monaco from 'monaco-editor/editor';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/languages/features/json/json.worker?worker';
import { registerAsciidoc } from './asciidoc';
import { defineThemes, registerLog } from './log';
import type { LanguageId } from './detect';
import { FormatError, formatText } from './format';

export { monaco };

self.MonacoEnvironment = {
  getWorker: (_id, label) => (label === 'json' ? new JsonWorker() : new EditorWorker()),
};

export function setupMonaco(onFormatError: (error: FormatError) => void): void {
  registerAsciidoc();
  registerLog();
  defineThemes();
  // Monaco's own JSON formatter also rewrites invalid documents, so ours replaces it.
  jsonDefaults.setModeConfiguration({
    ...jsonDefaults.modeConfiguration,
    documentFormattingEdits: false,
    documentRangeFormattingEdits: false,
  });

  for (const language of ['json', 'yaml', 'xml', 'log'] satisfies LanguageId[]) {
    monaco.languages.registerDocumentFormattingEditProvider(language, {
      displayName: 'Leptoedit',
      async provideDocumentFormattingEdits(model, options) {
        try {
          const text = await formatText(language, modelText(model), options.tabSize);
          return [{ range: model.getFullModelRange(), text }];
        } catch (error) {
          onFormatError(error as FormatError);
          return [];
        }
      },
    });
  }

  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const applyTheme = () => monaco.editor.setTheme(dark.matches ? 'leptoedit-dark' : 'leptoedit-light');
  applyTheme();
  dark.addEventListener('change', applyTheme);
}

/** Text with LF line endings, whatever the model uses. */
export function modelText(model: monaco.editor.ITextModel): string {
  return model.getValue(monaco.editor.EndOfLinePreference.LF);
}

/** The exact text, line endings included, in pieces of any size. */
export function* textChunks(model: monaco.editor.ITextModel): Iterable<string> {
  const snapshot = model.createSnapshot();
  for (let chunk = snapshot.read(); chunk !== null; chunk = snapshot.read()) yield chunk;
}

/** Replaces the whole text as one undoable edit. */
export function replaceText(model: monaco.editor.ITextModel, text: string): void {
  if (text === modelText(model)) return;
  model.pushStackElement();
  model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null);
  model.pushStackElement();
}
