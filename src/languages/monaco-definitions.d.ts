// Monaco ships its language definitions without types.
declare module 'monaco-editor/languages/definitions/yaml/yaml' {
  import type * as monaco from 'monaco-editor/editor';
  export const language: monaco.languages.IMonarchLanguage;
  export const conf: monaco.languages.LanguageConfiguration;
}
