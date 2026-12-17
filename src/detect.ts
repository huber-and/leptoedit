export type LanguageId =
  | 'plaintext'
  | 'json'
  | 'yaml'
  | 'xml'
  | 'markdown'
  | 'asciidoc'
  | 'log'
  | 'shell'
  | 'sql'
  | 'ini'
  | 'toml'
  | 'properties';

export const LANGUAGES: ReadonlyArray<{ id: LanguageId; label: string; extension: string }> = [
  { id: 'plaintext', label: 'Plain Text', extension: 'txt' },
  { id: 'json', label: 'JSON', extension: 'json' },
  { id: 'yaml', label: 'YAML', extension: 'yaml' },
  { id: 'xml', label: 'XML', extension: 'xml' },
  { id: 'markdown', label: 'Markdown', extension: 'md' },
  { id: 'asciidoc', label: 'AsciiDoc', extension: 'adoc' },
  { id: 'log', label: 'Log', extension: 'log' },
  { id: 'shell', label: 'Shell', extension: 'sh' },
  { id: 'sql', label: 'SQL', extension: 'sql' },
  { id: 'ini', label: 'INI', extension: 'ini' },
  { id: 'toml', label: 'TOML', extension: 'toml' },
  { id: 'properties', label: 'Properties', extension: 'properties' },
];

const BY_EXTENSION: Record<string, LanguageId> = {
  txt: 'plaintext',
  json: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  xml: 'xml',
  xsd: 'xml',
  xsl: 'xml',
  xslt: 'xml',
  svg: 'xml',
  plist: 'xml',
  md: 'markdown',
  markdown: 'markdown',
  adoc: 'asciidoc',
  asciidoc: 'asciidoc',
  asc: 'asciidoc',
  log: 'log',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  sql: 'sql',
  ini: 'ini',
  toml: 'toml',
  properties: 'properties',
};

export function languageFromFileName(name: string): LanguageId | undefined {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? undefined : BY_EXTENSION[name.slice(dot + 1).toLowerCase()];
}

const SAMPLE_LENGTH = 100_000;

export function detectLanguage(text: string): LanguageId {
  // JSON Lines start like broken JSON, so logs go first. The start of a huge text has to do.
  const sample = text.length > SAMPLE_LENGTH ? text.slice(0, text.lastIndexOf('\n', SAMPLE_LENGTH) + 1 || SAMPLE_LENGTH) : text;
  if (/^#!.*\b(?:ba|z|k|da)?sh\b/.test(sample)) return 'shell';
  if (looksLikeLog(sample)) return 'log';
  const trimmed = sample.trim();
  if (isJsonContainer(trimmed)) return 'json';
  if (trimmed.startsWith('<')) return 'xml';
  if (ASCIIDOC.test(trimmed)) return 'asciidoc';
  if (looksLikeYaml(trimmed)) return 'yaml';
  return 'plaintext';
}

/**
 * Bare scalars such as `123` are valid JSON but say nothing about the language. Broken JSON still
 * counts when it starts like JSON, so that formatting can point at the mistake.
 */
function isJsonContainer(text: string): boolean {
  if (!/^[[{]/.test(text)) return false;
  if (/^(?:\{\s*"|\[\s*[{["])/.test(text)) return true;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

const LOG_LINE =
  /^(?:\[?(?:\d{4}[-/.]\d\d[-/.]\d\d[T ]\d\d:\d\d|\d\d-[^\s\d-]{3,5}-\d{4} \d\d:\d\d|\d\d\.\d\d\.\d{4} \d\d:\d\d|[A-Z][a-z]{2} +\d{1,2} \d\d:\d\d:\d\d|\d\d:\d\d:\d\d)|\[?(?:TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FATAL|INFORMATION|WARNUNG|SCHWERWIEGEND)\b|\S+ \S+ \S+ \[\d\d\/[A-Z][a-z]{2}\/\d{4}:)/;

/** logfmt with more than one field, and klog, the format of Kubernetes itself. */
const STRUCTURED_LINE = /^(?:(?:time|timestamp|ts|t|level|lvl|severity)=\S.*\s[\w.@-]+=|[IWEF]\d{4} \d\d:\d\d:\d\d\.)/;

/** The name of a pod that a log of several pods has in front of each entry. */
export const SOURCE_NAME = /^[\w.\/-]+ │ /;

export function startsLogEntry(text: string): boolean {
  const line = text.replace(SOURCE_NAME, '');
  return LOG_LINE.test(line) || STRUCTURED_LINE.test(line) || /^\{.*\}\s*$/.test(line);
}

/** Most unindented lines start with a time or level, or the text is a series of JSON objects. */
function looksLikeLog(text: string): boolean {
  const lines = text.split(/\r?\n/, 60).filter((line) => /^\S/.test(line)).map((line) => line.replace(SOURCE_NAME, ''));
  const logLines = lines.filter((line) => LOG_LINE.test(line) || STRUCTURED_LINE.test(line)).length;
  if (logLines > 0 && logLines >= lines.length / 2) return true;
  return lines.length > 1 && lines.every((line) => /^\{.*\}$/.test(line) && isJsonContainer(line));
}

/** A title or section, a block macro, a table or a typical block attribute line. */
const ASCIIDOC =
  /^(?:={1,6} \S.*|(?:include|image|toc|xref)::\S*\[.*\]|\|={3,}|\[(?:source|NOTE|TIP|IMPORTANT|WARNING|CAUTION|cols=|%header).*\])\s*$/m;

const YAML_KEY = /^(?:- +)*(?:"[^"]+"|'[^']+'|[\w.$/-]+) *:(?:\s|$)/;
const YAML_OTHER = /^(?:- |-$|#|---(?:\s|$)|\.\.\.$|[\]}])/;

/** Every unindented line must be YAML structure, and at least one must be a key or `---`. */
function looksLikeYaml(text: string): boolean {
  let evidence = false;
  for (const line of text.split(/\r\n?|\n/)) {
    if (line.trim() === '') continue;
    if (/^\s/.test(line)) {
      if (YAML_KEY.test(line.trim())) evidence = true;
      continue;
    }
    if (YAML_KEY.test(line) || /^---(?:\s|$)/.test(line)) evidence = true;
    else if (!YAML_OTHER.test(line)) return false;
  }
  return evidence;
}
