import * as monaco from 'monaco-editor/editor';
import { conf as yamlConf, language as yamlLanguage } from 'monaco-editor/languages/definitions/yaml/yaml';
import { fieldsOf, guessDelimiter, type Delimiter } from './csv';

const STRING = /"(?:[^"\\\n]|\\.)*"/.source;
const SINGLE = /'(?:[^'\\\n]|\\.)*'/.source;

/** JSON with comments and trailing commas, and JSON5, which also has single quotes, bare keys and more numbers. */
export function jsonTokens(json5: boolean): monaco.languages.IMonarchLanguage {
  const strings = json5 ? `(?:${STRING}|${SINGLE})` : STRING;
  return {
    defaultToken: 'invalid',
    tokenizer: {
      root: [
        [/[ \t\r\n]+/, ''],
        [/\/\/.*$/, 'comment'],
        [/\/\*/, 'comment', '@comment'],
        [new RegExp(`${strings}(?=\\s*:)`), 'string.key.json'],
        ...(json5 ? [[/[A-Za-z_$][\w$]*(?=\s*:)/, 'string.key.json'] as monaco.languages.IMonarchLanguageRule] : []),
        [new RegExp(strings), 'string.value.json'],
        [json5 ? /[+-]?(?:0[xX][\da-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|Infinity|NaN)/ : /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, 'number'],
        [/\b(?:true|false|null)\b/, 'keyword'],
        [/[{}[\]]/, '@brackets'],
        [/[,:]/, 'delimiter'],
      ],
      comment: [
        [/[^*]+/, 'comment'],
        [/\*\//, 'comment', '@pop'],
        [/\*/, 'comment'],
      ],
    },
  };
}

/** YAML with the actions of Go templates, as Helm uses them. */
export function helmTokens(): monaco.languages.IMonarchLanguage {
  const action: monaco.languages.IMonarchLanguageRule = [/\{\{-?/, { token: 'delimiter.helm', next: '@helmAction' }];
  const tokenizer: Record<string, monaco.languages.IMonarchLanguageRule[]> = {};
  for (const [state, rules] of Object.entries(yamlLanguage.tokenizer)) {
    // Plain scalars must stop in front of an action.
    tokenizer[state] = [
      action,
      ...rules.map((rule) => {
        if (!Array.isArray(rule) || !(rule[0] instanceof RegExp)) return rule;
        const source = rule[0].source.replace('(?=(\\s+#|$))', '(?=(\\s+#|$|\\{\\{))').replace('[^\\},]+', '(?:[^\\},{]|\\{(?!\\{))+');
        return [new RegExp(source, rule[0].flags), ...rule.slice(1)] as monaco.languages.IMonarchLanguageRule;
      }),
    ];
  }
  tokenizer.helmAction = [
    [/-?\}\}/, { token: 'delimiter.helm', next: '@pop' }],
    [/\/\*.*?\*\//, 'comment'],
    [/"(?:[^"\\]|\\.)*"|`[^`]*`/, 'string'],
    [/\b(?:if|else|end|range|with|define|template|block|include|tpl|required|default|toYaml|toJson|nindent|indent|quote|squote|printf|and|or|not|eq|ne|lt|le|gt|ge|len|index|lookup|trim|upper|lower|b64enc|b64dec)\b/, 'keyword'],
    [/\$[\w]*|\.[\w.]*/, 'variable'],
    [/\d+(?:\.\d+)?/, 'number'],
    [/[|=:(),]/, 'delimiter'],
    [/\s+/, ''],
    [/[^\s}]+/, ''],
  ];
  return { ...yamlLanguage, tokenPostfix: '.helm', tokenizer } as monaco.languages.IMonarchLanguage;
}

class FieldState implements monaco.languages.IState {
  constructor(
    readonly delimiter: Delimiter | undefined,
    readonly column: number,
    readonly quoted: boolean,
  ) {}
  clone(): FieldState {
    return this;
  }
  equals(other: monaco.languages.IState): boolean {
    return other instanceof FieldState && other.delimiter === this.delimiter && other.column === this.column && other.quoted === this.quoted;
  }
}

export const COLUMN_COLORS = 6;

/** Each column in its own colour. The first line decides the separator of a CSV file. */
function fieldTokens(fixed?: Delimiter): monaco.languages.TokensProvider {
  return {
    getInitialState: () => new FieldState(fixed, 0, false),
    tokenize(line, state) {
      const before = state as FieldState;
      const delimiter = before.delimiter ?? (line.trim() === '' ? undefined : guessDelimiter([line]));
      if (!delimiter) return { tokens: [], endState: before };
      const { fields, quoted } = fieldsOf(line, delimiter, before.quoted);
      const tokens: monaco.languages.IToken[] = [];
      let column = before.quoted ? before.column : 0;
      fields.forEach(({ start, end }, index) => {
        if (index > 0) {
          tokens.push({ startIndex: start - 1, scopes: 'delimiter.csv' });
          column++;
        }
        if (end > start || index === 0) tokens.push({ startIndex: start, scopes: `column${column % COLUMN_COLORS}.csv` });
      });
      return { tokens, endState: new FieldState(delimiter, column, quoted) };
    },
  };
}

export function registerDataLanguages(): void {
  const pairs = [{ open: '[', close: ']' }, { open: '{', close: '}' }];
  for (const [id, json5] of [['jsonc', false], ['json5', true]] as const) {
    monaco.languages.register({ id, aliases: [json5 ? 'JSON5' : 'JSON with Comments'] });
    monaco.languages.setMonarchTokensProvider(id, jsonTokens(json5));
    const quotes = (json5 ? ['"', "'"] : ['"']).map((mark) => ({ open: mark, close: mark, notIn: ['string'] }));
    monaco.languages.setLanguageConfiguration(id, {
      comments: { lineComment: '//', blockComment: ['/*', '*/'] },
      brackets: [['{', '}'], ['[', ']']],
      autoClosingPairs: [...pairs, ...quotes],
      surroundingPairs: [...pairs, ...quotes],
    });
  }

  monaco.languages.register({ id: 'helm', aliases: ['Helm Template'] });
  monaco.languages.setMonarchTokensProvider('helm', helmTokens());
  monaco.languages.setLanguageConfiguration('helm', yamlConf);

  for (const [id, fixed] of [['csv', undefined], ['tsv', '\t']] as const) {
    monaco.languages.register({ id, aliases: [id.toUpperCase()] });
    monaco.languages.setTokensProvider(id, fieldTokens(fixed));
  }
}
