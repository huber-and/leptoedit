import * as monaco from 'monaco-editor/editor';

/** Syntax colours for AsciiDoc. Monaco ships no definition of its own. */
export const asciidocTokens: monaco.languages.IMonarchLanguage = {
  defaultToken: '',
  tokenizer: {
    root: [
      // Delimited blocks whose content is taken literally. They end with the same delimiter.
      [/^(-{4,})\s*$/, { token: 'comment', next: '@listing.$1' }],
      [/^(\+{4,})\s*$/, { token: 'comment', next: '@pass.$1' }],
      [/^(\/{4,})\s*$/, { token: 'comment', next: '@commentBlock.$1' }],
      [/^\.{4,}\s*$/, { token: 'comment', next: '@literal' }],
      [/^```.*$/, { token: 'comment', next: '@fenced' }],

      [/^\/\/(?!\/).*$/, 'comment'],
      [/^={1,6}\s+\S.*$/, 'keyword'],
      [/^(:!?[\w][\w-]*!?:)(\s.*|)$/, ['variable', 'string']],
      [/^(?:={4,}|\*{4,}|_{4,}|--|[|,:!]={3,})\s*$/, 'comment'],
      [/^\[.*\]\s*$/, 'type'],
      [/^\.[^\s.].*$/, 'strong'],
      [/^(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION):(?=\s)/, 'type'],
      [/^\s*(?:\*{1,5}|\.{1,5}|-|\d+\.)(?=\s)/, 'keyword'],
      [/^\+\s*$/, 'keyword'],
      [/^(?:'{3,}|<{3,})\s*$/, 'keyword'],
      [/^([^\s:][^:]*)(:{2,4}|;;)(?=\s|$)/, ['strong', 'keyword']],
      { include: '@inline' },
    ],
    inline: [
      [/\\[*_`#{<[]/, ''],
      [/<<[^>]+>>/, 'string'],
      [/\b([a-z][a-z0-9]*)(::?)([^\s[\]]*)(\[)([^\]]*)(\])/, ['type', 'type', 'string', 'type', 'string', 'type']],
      [/\b(?:https?|ftp|irc):\/\/[^\s[\]<>]+/, 'string'],
      [/\{[\w][\w-]*\}/, 'variable'],
      [/``[^`]+``|`[^`\s](?:[^`]*[^`\s])?`/, 'string'],
      [/\*\*[^*]+\*\*/, 'strong'],
      [/\*[^*\s](?:[^*]*[^*\s])?\*(?!\w)/, 'strong'],
      [/__[^_]+__/, 'emphasis'],
      [/_[^_\s](?:[^_]*[^_\s])?_(?!\w)/, 'emphasis'],
      [/\|(?=\s|\S)/, 'keyword'],
      [/\s\+$/, 'keyword'],
      // Whole words, so that markup inside snake_case or 2*3*4 is left alone.
      [/\w+(?:[_*]\w+)*/, ''],
      [/./, ''],
    ],
    listing: [
      [/^(-{4,})\s*$/, { cases: { '$1==$S2': { token: 'comment', next: '@pop' }, '@default': 'string' } }],
      [/<\d+>/, 'number'],
      [/[^<]+|</, 'string'],
    ],
    pass: [
      [/^(\+{4,})\s*$/, { cases: { '$1==$S2': { token: 'comment', next: '@pop' }, '@default': 'string' } }],
      [/.+/, 'string'],
    ],
    commentBlock: [
      [/^(\/{4,})\s*$/, { cases: { '$1==$S2': { token: 'comment', next: '@pop' }, '@default': 'comment' } }],
      [/.+/, 'comment'],
    ],
    literal: [
      [/^\.{4,}\s*$/, { token: 'comment', next: '@pop' }],
      [/.+/, 'string'],
    ],
    fenced: [
      [/^```\s*$/, { token: 'comment', next: '@pop' }],
      [/.+/, 'string'],
    ],
  },
};

export function registerAsciidoc(): void {
  monaco.languages.register({ id: 'asciidoc', aliases: ['AsciiDoc'], extensions: ['.adoc', '.asciidoc', '.asc'] });
  monaco.languages.setMonarchTokensProvider('asciidoc', asciidocTokens);
  monaco.languages.setLanguageConfiguration('asciidoc', {
    comments: { lineComment: '//', blockComment: ['////', '////'] },
    brackets: [['[', ']'], ['{', '}'], ['(', ')'], ['<<', '>>']],
    autoClosingPairs: [
      { open: '[', close: ']' },
      { open: '{', close: '}' },
      { open: '(', close: ')' },
    ],
    surroundingPairs: ['*', '_', '`', '#', '"'].map((mark) => ({ open: mark, close: mark })),
  });
}
