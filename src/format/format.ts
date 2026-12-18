import { t } from '../core/i18n';
import {
  createScanner,
  format as formatJsonEdits,
  applyEdits,
  parse,
  printParseErrorCode,
  type ParseError,
} from 'jsonc-parser';
import type { LanguageId } from '../languages/detect';

export class FormatError extends Error {
  constructor(
    message: string,
    readonly line?: number,
    readonly column?: number,
  ) {
    super(message);
  }
}

/** Formatted by Prettier, with its parser and the plugins that parser needs. Loaded at the first use. */
const PRETTIER = {
  json5: { parser: 'json5', plugins: () => [import('prettier/plugins/babel'), import('prettier/plugins/estree')] },
  markdown: { parser: 'markdown', plugins: () => [import('prettier/plugins/markdown')] },
  html: { parser: 'html', plugins: () => [import('prettier/plugins/html'), import('prettier/plugins/postcss'), import('prettier/plugins/babel'), import('prettier/plugins/estree')] },
  css: { parser: 'css', plugins: () => [import('prettier/plugins/postcss')] },
  scss: { parser: 'scss', plugins: () => [import('prettier/plugins/postcss')] },
  less: { parser: 'less', plugins: () => [import('prettier/plugins/postcss')] },
  javascript: { parser: 'babel', plugins: () => [import('prettier/plugins/babel'), import('prettier/plugins/estree')] },
  // Prettier's own TypeScript parser would add 165 KB, and Babel's formats the same.
  typescript: { parser: 'babel-ts', plugins: () => [import('prettier/plugins/babel'), import('prettier/plugins/estree')] },
  graphql: { parser: 'graphql', plugins: () => [import('prettier/plugins/graphql')] },
} satisfies Partial<Record<LanguageId, { parser: string; plugins: () => Array<Promise<unknown>> }>>;

export const FORMATTABLE: readonly LanguageId[] = ['json', 'jsonc', 'yaml', 'xml', 'log', ...(Object.keys(PRETTIER) as LanguageId[])];

export function canFormat(language: LanguageId): boolean {
  return FORMATTABLE.includes(language);
}

export interface FormatOptions {
  readonly tabSize: number;
  /** Ignored for YAML, which does not allow tabs. */
  readonly useTabs: boolean;
  /** Column from which YAML and XML break lines. */
  readonly width: number;
}

/** Returns the formatted text or throws a FormatError. Never returns a partial result. */
export async function formatText(language: LanguageId, text: string, options: FormatOptions): Promise<string> {
  if (text.trim() === '') return text;
  switch (language) {
    case 'json':
      return formatJson(text, options);
    case 'jsonc':
      return formatJson(text, options, true);
    case 'yaml':
      return formatYaml(text, options);
    case 'xml':
      return formatXml(text, options);
    case 'log':
      return formatLog(text, options);
    default:
      if (language in PRETTIER) return formatWithPrettier(PRETTIER[language as keyof typeof PRETTIER], text, options);
      throw new FormatError(t('Formatieren ist für diese Sprache nicht verfügbar', 'Formatting is not available for this language'));
  }
}

const JSON_ERRORS: Record<string, string> = {
  InvalidSymbol: t('Ungültiges Symbol', 'Invalid symbol'),
  InvalidNumberFormat: t('Ungültige Zahl', 'Invalid number'),
  PropertyNameExpected: t('Schlüssel erwartet', 'Key expected'),
  ValueExpected: t('Wert erwartet', 'Value expected'),
  ColonExpected: t('Doppelpunkt erwartet', 'Colon expected'),
  CommaExpected: t('Komma erwartet', 'Comma expected'),
  CloseBraceExpected: t('Schließende Klammer } erwartet', 'Closing brace } expected'),
  CloseBracketExpected: t('Schließende Klammer ] erwartet', 'Closing bracket ] expected'),
  EndOfFileExpected: t('Ende des Dokuments erwartet', 'End of document expected'),
  InvalidCommentToken: t('Kommentare sind in JSON nicht erlaubt', 'JSON does not allow comments'),
  UnexpectedEndOfComment: t('Kommentar nicht abgeschlossen', 'Unterminated comment'),
  UnexpectedEndOfString: t('Zeichenkette nicht abgeschlossen', 'Unterminated string'),
  UnexpectedEndOfNumber: t('Zahl nicht abgeschlossen', 'Unterminated number'),
  InvalidUnicode: t('Ungültige Unicode-Sequenz', 'Invalid Unicode sequence'),
  InvalidEscapeCharacter: t('Ungültige Escape-Sequenz', 'Invalid escape sequence'),
  InvalidCharacter: t('Ungültiges Zeichen', 'Invalid character'),
};

/** With `comments`, as JSONC: comments and trailing commas are allowed. */
export function assertJson(text: string, comments = false): void {
  const errors: ParseError[] = [];
  parse(text, errors, { disallowComments: !comments, allowTrailingComma: comments });
  const first = errors[0];
  if (first) {
    const code = printParseErrorCode(first.error);
    throw errorAt(text, first.offset, JSON_ERRORS[code] ?? code);
  }
}

function formatJson(text: string, options: FormatOptions, comments = false): string {
  assertJson(text, comments);
  return applyEdits(text, formatJsonEdits(text, undefined, { tabSize: options.tabSize, insertSpaces: !options.useTabs, eol: '\n' }));
}

/** Works on tokens, so big numbers, escapes and duplicate keys survive unchanged. */
export function minifyJson(text: string): string {
  assertJson(text);
  const scanner = createScanner(text, true);
  let result = '';
  // 17 is SyntaxKind.EOF. The const enum cannot be imported under isolated transpilation.
  while ((scanner.scan() as number) !== 17) {
    const start = scanner.getTokenOffset();
    result += text.slice(start, start + scanner.getTokenLength());
  }
  return result;
}

/** Expands every line that is a JSON object. All other lines stay as they are. */
function formatLog(text: string, options: FormatOptions): string {
  let found = false;
  const lines = text.split('\n').map((line) => {
    if (!/^\s*\{.*\}\s*$/.test(line)) return line;
    try {
      const formatted = formatJson(line.trim(), options);
      found = true;
      return formatted;
    } catch {
      return line;
    }
  });
  if (!found) throw new FormatError(t('Das Log enthält keine JSON-Zeilen zum Aufklappen', 'The log has no JSON lines to expand'));
  return lines.join('\n');
}

async function formatWithPrettier({ parser, plugins }: { parser: string; plugins: () => Array<Promise<unknown>> }, text: string, options: FormatOptions): Promise<string> {
  const [prettier, ...loaded] = await Promise.all([import('prettier/standalone'), ...plugins()]);
  return runPrettier(() =>
    prettier.format(text, {
      parser,
      plugins: loaded.map((plugin) => ((plugin as { default?: object }).default ?? plugin) as import('prettier').Plugin),
      tabWidth: options.tabSize,
      useTabs: options.useTabs,
      printWidth: options.width,
    }),
  );
}

async function formatYaml(text: string, options: FormatOptions): Promise<string> {
  const [prettier, yaml] = await Promise.all([import('prettier/standalone'), import('prettier/plugins/yaml')]);
  return runPrettier(() => prettier.format(text, { parser: 'yaml', plugins: [yaml], tabWidth: options.tabSize, printWidth: options.width }));
}

async function formatXml(text: string, options: FormatOptions): Promise<string> {
  assertBalancedXml(text);
  const [prettier, xml] = await Promise.all([import('prettier/standalone'), import('@prettier/plugin-xml')]);
  return runPrettier(() =>
    prettier.format(text, {
      parser: 'xml',
      plugins: [xml.default],
      tabWidth: options.tabSize,
      useTabs: options.useTabs,
      printWidth: options.width,
      xmlWhitespaceSensitivity: 'preserve',
    }),
  );
}

async function runPrettier(run: () => Promise<string>): Promise<string> {
  try {
    return await run();
  } catch (error) {
    const { message, loc } = error as Error & { loc?: { start?: { line?: number; column?: number } } };
    const firstLine = message.split('\n')[0]!.replace(/ \((?:\d+|NaN):(?:\d+|NaN)\)$/, '');
    throw new FormatError(firstLine, loc?.start?.line || undefined, loc?.start?.column || undefined);
  }
}

const XML_TOKEN =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE(?:[^[>"']|"[^"]*"|'[^']*'|\[[\s\S]*?\]\s*(?=>))*>|<(\/?)([^\s/>"'=<]+)(?:[^>"']|"[^"]*"|'[^']*')*?(\/?)>/g;

/** The Prettier plugin silently rewrites `<a></b>` to `<a />`, so tag nesting is checked up front. */
export function assertBalancedXml(text: string): void {
  const open: Array<{ name: string; offset: number }> = [];
  for (const match of text.matchAll(XML_TOKEN)) {
    const [, closing, name, selfClosing] = match;
    if (name === undefined) continue;
    if (closing) {
      const last = open.pop();
      if (!last) throw errorAt(text, match.index, t(`Schließendes Tag </${name}> ohne öffnendes Tag`, `Closing tag </${name}> without an opening tag`));
      if (last.name !== name) {
        throw errorAt(text, match.index, `</${last.name}> erwartet, aber </${name}> gefunden`);
      }
    } else if (!selfClosing) {
      open.push({ name, offset: match.index });
    }
  }
  const unclosed = open.pop();
  if (unclosed) throw errorAt(text, unclosed.offset, t(`Tag <${unclosed.name}> wird nicht geschlossen`, `Tag <${unclosed.name}> is never closed`));
}

function errorAt(text: string, offset: number, message: string): FormatError {
  const before = text.slice(0, offset).split(/\r\n?|\n/);
  return new FormatError(message, before.length, before[before.length - 1]!.length + 1);
}
