import * as monaco from 'monaco-editor/editor';

const TOML_KEY_PART = /(?:[\w-]+|"(?:[^"\\]|\\.)*"|'[^']*')/.source;
const TOML_KEY = `${TOML_KEY_PART}(?:\\s*\\.\\s*${TOML_KEY_PART})*`;

/** Syntax colours for TOML. Monaco ships no definition of its own. */
export const tomlTokens: monaco.languages.IMonarchLanguage = {
  defaultToken: '',
  tokenizer: {
    root: [
      [new RegExp(`^\\s*\\[\\[?\\s*${TOML_KEY}\\s*\\]\\]?`), 'metatag'],
      { include: '@value' },
    ],
    value: [
      [/#.*$/, 'comment'],
      [new RegExp(`${TOML_KEY}(?=\\s*=)`), 'key'],
      [/=/, 'delimiter'],
      [/"""/, 'string', '@multiBasic'],
      [/'''/, 'string', '@multiLiteral'],
      [/"/, 'string', '@basic'],
      [/'[^']*'/, 'string'],
      [/'.*$/, 'string.invalid'],
      [/\d{4}-\d\d-\d\d(?:[Tt ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:[Zz]|[+-]\d\d:\d\d)?)?|\d\d:\d\d(?::\d\d(?:\.\d+)?)?/, 'number'],
      [/0x[\da-fA-F_]+|0o[0-7_]+|0b[01_]+|[+-]?(?:\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?|inf\b|nan\b)/, 'number'],
      [/\b(?:true|false)\b/, 'keyword'],
      // Nested arrays may start a line and must not look like a table header.
      [/\[/, 'delimiter', '@array'],
      [/[{},]/, 'delimiter'],
      [/[\w-]+/, ''],
    ],
    array: [[/\]/, 'delimiter', '@pop'], { include: '@value' }],
    escapes: [
      [/\\(?:[btnfre"\\]|x[\da-fA-F]{2}|u[\da-fA-F]{4}|U[\da-fA-F]{8})/, 'string.escape'],
      [/\\$/, 'string.escape'],
      [/\\./, 'string.escape.invalid'],
    ],
    basic: [
      [/[^"\\]+$/, 'string.invalid', '@pop'],
      [/[^"\\]+/, 'string'],
      [/\\.?$/, 'string.invalid', '@pop'],
      { include: '@escapes' },
      [/"/, 'string', '@pop'],
      [/$/, '', '@pop'],
    ],
    multiBasic: [
      [/[^"\\]+/, 'string'],
      { include: '@escapes' },
      [/"{3,5}/, 'string', '@pop'],
      [/"/, 'string'],
    ],
    multiLiteral: [
      [/[^']+/, 'string'],
      [/'{3,5}/, 'string', '@pop'],
      [/'/, 'string'],
    ],
  },
};

const PROPERTY_ESCAPE = /\\u[\da-fA-F]{4}|\\./.source;
const PLACEHOLDER = /\$\{[^}]*\}/.source;

/** Syntax colours for Java properties: `key=value`, `key: value` or `key value`. */
export const propertiesTokens: monaco.languages.IMonarchLanguage = {
  defaultToken: '',
  tokenizer: {
    root: [
      [/^\s*[#!].*$/, 'comment'],
      [/^(\s*)((?:[^\s=:\\]|\\.)+)(\s*[=:]\s*|\s+|$)/, ['', 'key', 'delimiter']],
      [/\\$/, 'string.escape', '@continued'],
      { include: '@value' },
    ],
    // A value goes on as long as its lines end with a backslash.
    continued: [
      [/^$/, '', '@pop'],
      [/\\$/, 'string.escape'],
      [new RegExp(`(?:${PROPERTY_ESCAPE})$`), 'string.escape', '@pop'],
      [new RegExp(`${PLACEHOLDER}$`), 'variable', '@pop'],
      [/(?:[^\\$]+|\$)$/, 'string', '@pop'],
      { include: '@value' },
    ],
    value: [
      [new RegExp(PROPERTY_ESCAPE), 'string.escape'],
      [new RegExp(PLACEHOLDER), 'variable'],
      [/[^\\$]+|\$/, 'string'],
    ],
  },
};

export function registerConfigLanguages(): void {
  monaco.languages.register({ id: 'toml', aliases: ['TOML'], extensions: ['.toml'] });
  monaco.languages.setMonarchTokensProvider('toml', tomlTokens);
  const quotes = ['"', "'"].map((mark) => ({ open: mark, close: mark }));
  const pairs = [{ open: '[', close: ']' }, { open: '{', close: '}' }];
  monaco.languages.setLanguageConfiguration('toml', {
    comments: { lineComment: '#' },
    brackets: [['[', ']'], ['{', '}']],
    autoClosingPairs: [...pairs, ...quotes],
    surroundingPairs: [...pairs, ...quotes],
  });

  monaco.languages.register({ id: 'properties', aliases: ['Properties'], extensions: ['.properties'] });
  monaco.languages.setMonarchTokensProvider('properties', propertiesTokens);
  monaco.languages.setLanguageConfiguration('properties', { comments: { lineComment: '#' } });
}
