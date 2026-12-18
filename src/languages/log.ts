import * as monaco from 'monaco-editor/editor';
import { logFoldRanges } from '../logs/log-folding';

const TIMESTAMP =
  /(?:\d{4}[-/.]\d\d[-/.]\d\d[T ]\d\d:\d\d(?::\d\d(?:[.,]\d+)?)?(?:Z| ?[+-]\d\d:?\d\d)?|(?:\d\d-[^\s\d-]{3,5}-|\d\d\.\d\d\.)\d{4} \d\d:\d\d(?::\d\d(?:[.,]\d+)?)?|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) +\d{1,2} \d\d:\d\d:\d\d|\d\d\/[A-Z][a-z]{2}\/\d{4}:\d\d:\d\d:\d\d(?: [+-]\d{4})?|\b\d\d:\d\d:\d\d(?:[.,]\d+)?)/;

/** Syntax colours for log files. The `log.*` tokens get their colours in the NabuEdit themes. */
export const logTokens: monaco.languages.IMonarchLanguage = {
  defaultToken: '',
  tokenizer: {
    root: [
      [/^\s+at .*$/, 'log.trace'],
      [/^\s*(?:Caused by|Suppressed):.*$/, 'log.error'],
      [/^\s*\.{3} \d+ (?:more|common frames omitted).*$/, 'log.trace'],
      [/^[\w./-]+ │(?= )/, 'log.logger'],
      [TIMESTAMP, 'log.time'],
      [/\b(?:FATAL|CRITICAL|SEVERE|SCHWERWIEGEND|ERROR|ERR|fatal|critical|error)\b/, 'log.error'],
      [/\b(?:WARNING|WARNUNG|WARN|warning|warn)\b/, 'log.warn'],
      [/\b(?:INFORMATION|INFO|NOTICE|info|notice)\b/, 'log.info'],
      [/\b(?:DEBUG|TRACE|VERBOSE|CONFIG|KONFIGURATION|FINEST|FINER|FINE|(?:AM )?FEINSTEN|FEINER|FEIN|debug|trace|verbose)\b/, 'log.trace'],
      [/\b(?:[a-z_$][\w$]*\.)+[A-Z][\w$]*(?:Exception|Error)\b/, 'log.error'],
      // The thread in front of a logger name. Its own name may contain brackets.
      [/\[(?:[^[\]]|\[[^\]]*\])*\](?= +(?:[a-z_$][\w$]*\.)+[\w$]+)/, 'log.trace'],
      [/\b(?:[a-z_$][\w$]*\.)+[A-Z][\w$]*(?:\.(?:<\w+>|[\w$]+))?/, 'log.logger'],
      [/\bhttps?:\/\/[^\s"'<>\])]+/, 'string.link'],
      [/"(?:[^"\\]|\\.)*"(?=\s*:)/, 'type'],
      [/"(?:[^"\\]|\\.)*"/, 'string'],
      [/\b[\w.-]+(?==)/, 'type'],
      [/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/i, 'number'],
      [/\b\d+(?:\.\d+)*\b/, 'number'],
      [/[A-Za-z_$][\w$]*/, ''],
    ],
  },
};

export function registerLog(): void {
  monaco.languages.register({ id: 'log', aliases: ['Log'], extensions: ['.log'] });
  monaco.languages.setMonarchTokensProvider('log', logTokens);
  monaco.languages.registerFoldingRangeProvider('log', {
    provideFoldingRanges: (model) =>
      logFoldRanges(model.getLineCount(), (line) => model.getLineContent(line)).map(({ start, end, trace }) => ({
        start,
        end,
        // The kind lets one command fold the stack traces and nothing else.
        kind: trace ? monaco.languages.FoldingRangeKind.Region : undefined,
      })),
  });
}

const DARK = {
  'editor.background': '#121418',
  'editor.foreground': '#ECEDEF',
  'editorLineNumber.foreground': '#8B909A',
  'editorWidget.background': '#1C1F25',
  'editorWidget.border': '#343842',
  'editorStickyScroll.background': '#121418',
  'editorHoverWidget.background': '#1C1F25',
  'input.background': '#121418',
  'quickInput.background': '#1C1F25',
  'menu.background': '#1C1F25',
};

export function defineThemes(): void {
  const define = (name: string, base: 'vs' | 'vs-dark', accent: string, ui: Record<string, string>, colors: Record<string, string>, columns: readonly string[]) =>
    monaco.editor.defineTheme(name, {
      base,
      inherit: true,
      colors: { 'editorCursor.foreground': accent, focusBorder: accent, 'editorLineNumber.activeForeground': accent, ...ui },
      rules: [
        ...Object.entries(colors).map(([token, foreground]) => ({
          token: `log.${token}`,
          foreground,
          fontStyle: token === 'error' || token === 'warn' ? 'bold' : '',
        })),
        ...columns.map((foreground, index) => ({ token: `column${index}.csv`, foreground })),
        { token: 'delimiter.csv', foreground: colors.trace! },
      ],
    });
  define('nabuedit-light', 'vs', '#B4532C', { 'editor.foreground': '#121418', 'editorLineNumber.foreground': '#5E636C' }, { error: 'C0271D', warn: '9A5B00', info: '1F6F82', trace: '7A7A7A', time: '5E6B78', logger: '6A4C9C' }, ['0B6E99', 'A3501F', '6A4C9C', '2E7D32', '8A6D00', 'B0306A']);
  define('nabuedit-dark', 'vs-dark', '#D2693F', DARK, { error: 'FF8A80', warn: 'F2B84B', info: '5DB5C9', trace: '8A8A8A', time: '9AA7B4', logger: 'B9A7E6' }, ['5DB5C9', 'E08A5F', 'B9A7E6', '7BC47F', 'E3C04B', 'E68AB8']);
}
