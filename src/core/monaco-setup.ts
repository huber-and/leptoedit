import 'monaco-editor/features/register.all';
import 'monaco-editor/languages/definitions/yaml/register';
import 'monaco-editor/languages/definitions/xml/register';
import 'monaco-editor/languages/definitions/markdown/register';
import 'monaco-editor/languages/definitions/ini/register';
import 'monaco-editor/languages/definitions/shell/register';
import 'monaco-editor/languages/definitions/sql/register';
import 'monaco-editor/languages/definitions/dockerfile/register';
import 'monaco-editor/languages/definitions/hcl/register';
import 'monaco-editor/languages/definitions/java/register';
import 'monaco-editor/languages/definitions/kotlin/register';
import 'monaco-editor/languages/definitions/python/register';
import 'monaco-editor/languages/definitions/go/register';
import 'monaco-editor/languages/definitions/javascript/register';
import 'monaco-editor/languages/definitions/typescript/register';
import 'monaco-editor/languages/definitions/powershell/register';
import 'monaco-editor/languages/definitions/bat/register';
import 'monaco-editor/languages/definitions/html/register';
import 'monaco-editor/languages/definitions/css/register';
import 'monaco-editor/languages/definitions/scss/register';
import 'monaco-editor/languages/definitions/less/register';
import 'monaco-editor/languages/definitions/protobuf/register';
import 'monaco-editor/languages/definitions/graphql/register';
import { jsonDefaults } from 'monaco-editor/languages/features/json/register';
import * as monaco from 'monaco-editor/editor';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/languages/features/json/json.worker?worker';
import { registerAsciidoc } from '../languages/asciidoc';
import { registerConfigLanguages } from '../languages/config-languages';
import { registerDataLanguages } from '../languages/data-languages';
import { defineThemes, registerLog } from '../languages/log';
import { FORMATTABLE, FormatError, formatText, type FormatOptions } from '../format/format';

import type { Settings } from '../settings/settings';

export { monaco };

self.MonacoEnvironment = {
  getWorker: (_id, label) => (label === 'json' ? new JsonWorker() : new EditorWorker()),
};

export function setupMonaco(formatOptions: () => FormatOptions, onFormatError: (error: FormatError) => void): void {
  registerAsciidoc();
  registerLog();
  registerConfigLanguages();
  registerDataLanguages();
  defineThemes();
  // Monaco's own JSON formatter also rewrites invalid documents, so ours replaces it.
  jsonDefaults.setModeConfiguration({
    ...jsonDefaults.modeConfiguration,
    documentFormattingEdits: false,
    documentRangeFormattingEdits: false,
  });

  for (const language of FORMATTABLE) {
    monaco.languages.registerDocumentFormattingEditProvider(language, {
      displayName: 'NabuEdit',
      async provideDocumentFormattingEdits(model) {
        try {
          const text = await formatText(language, modelText(model), formatOptions());
          return [{ range: model.getFullModelRange(), text }];
        } catch (error) {
          onFormatError(error as FormatError);
          return [];
        }
      },
    });
  }

  systemDark.addEventListener('change', applyTheme);
}

const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
let theme: Settings['theme'] = 'system';

export function setTheme(next: Settings['theme']): void {
  theme = next;
  applyTheme();
}

function applyTheme(): void {
  const dark = theme === 'system' ? systemDark.matches : theme === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  monaco.editor.setTheme(dark ? 'nabuedit-dark' : 'nabuedit-light');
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
