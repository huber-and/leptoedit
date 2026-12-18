export const LANGUAGES = [
  { id: 'plaintext', label: 'Plain Text', extension: 'txt' },
  { id: 'json', label: 'JSON', extension: 'json' },
  { id: 'jsonc', label: 'JSON with Comments', extension: 'jsonc' },
  { id: 'json5', label: 'JSON5', extension: 'json5' },
  { id: 'yaml', label: 'YAML', extension: 'yaml' },
  { id: 'helm', label: 'Helm Template', extension: 'yaml' },
  { id: 'xml', label: 'XML', extension: 'xml' },
  { id: 'csv', label: 'CSV', extension: 'csv' },
  { id: 'tsv', label: 'TSV', extension: 'tsv' },
  { id: 'markdown', label: 'Markdown', extension: 'md' },
  { id: 'asciidoc', label: 'AsciiDoc', extension: 'adoc' },
  { id: 'log', label: 'Log', extension: 'log' },
  { id: 'shell', label: 'Shell', extension: 'sh' },
  { id: 'powershell', label: 'PowerShell', extension: 'ps1' },
  { id: 'bat', label: 'Batch', extension: 'bat' },
  { id: 'dockerfile', label: 'Dockerfile', extension: 'dockerfile' },
  { id: 'hcl', label: 'HCL / Terraform', extension: 'tf' },
  { id: 'sql', label: 'SQL', extension: 'sql' },
  { id: 'ini', label: 'INI', extension: 'ini' },
  { id: 'toml', label: 'TOML', extension: 'toml' },
  { id: 'properties', label: 'Properties', extension: 'properties' },
  { id: 'java', label: 'Java', extension: 'java' },
  { id: 'kotlin', label: 'Kotlin', extension: 'kt' },
  { id: 'python', label: 'Python', extension: 'py' },
  { id: 'go', label: 'Go', extension: 'go' },
  { id: 'javascript', label: 'JavaScript', extension: 'js' },
  { id: 'typescript', label: 'TypeScript', extension: 'ts' },
  { id: 'html', label: 'HTML', extension: 'html' },
  { id: 'css', label: 'CSS', extension: 'css' },
  { id: 'scss', label: 'SCSS', extension: 'scss' },
  { id: 'less', label: 'Less', extension: 'less' },
  { id: 'graphql', label: 'GraphQL', extension: 'graphql' },
  { id: 'proto', label: 'Protocol Buffers', extension: 'proto' },
] as const satisfies ReadonlyArray<{ id: string; label: string; extension: string }>;

export type LanguageId = (typeof LANGUAGES)[number]['id'];

const BY_EXTENSION: Record<string, LanguageId> = {
  txt: 'plaintext',
  json: 'json',
  jsonc: 'jsonc',
  code: 'jsonc',
  'code-workspace': 'jsonc',
  json5: 'json5',
  yaml: 'yaml',
  yml: 'yaml',
  tpl: 'helm',
  xml: 'xml',
  xsd: 'xml',
  xsl: 'xml',
  xslt: 'xml',
  svg: 'xml',
  plist: 'xml',
  csv: 'csv',
  tsv: 'tsv',
  tab: 'tsv',
  md: 'markdown',
  markdown: 'markdown',
  adoc: 'asciidoc',
  asciidoc: 'asciidoc',
  asc: 'asciidoc',
  log: 'log',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  ps1: 'powershell',
  psm1: 'powershell',
  psd1: 'powershell',
  bat: 'bat',
  cmd: 'bat',
  dockerfile: 'dockerfile',
  containerfile: 'dockerfile',
  tf: 'hcl',
  tfvars: 'hcl',
  hcl: 'hcl',
  sql: 'sql',
  ini: 'ini',
  cfg: 'ini',
  conf: 'ini',
  editorconfig: 'ini',
  gitignore: 'ini',
  dockerignore: 'ini',
  npmignore: 'ini',
  toml: 'toml',
  properties: 'properties',
  env: 'properties',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  py: 'python',
  pyw: 'python',
  go: 'go',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescript',
  html: 'html',
  htm: 'html',
  xhtml: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  graphql: 'graphql',
  gql: 'graphql',
  proto: 'proto',
};

/** Files known by their whole name, compared in lower case. */
const BY_NAME: Record<string, LanguageId> = {
  dockerfile: 'dockerfile',
  containerfile: 'dockerfile',
  '.env': 'properties',
  '.editorconfig': 'ini',
  '.gitignore': 'ini',
  '.dockerignore': 'ini',
  '.npmignore': 'ini',
  '.gitattributes': 'ini',
  'tsconfig.json': 'jsonc',
  'jsconfig.json': 'jsonc',
  'devcontainer.json': 'jsonc',
  '.devcontainer.json': 'jsonc',
  'settings.json': 'jsonc',
  'keybindings.json': 'jsonc',
  'launch.json': 'jsonc',
  'tasks.json': 'jsonc',
  'extensions.json': 'jsonc',
  'renovate.json': 'jsonc',
  '.eslintrc.json': 'jsonc',
  '.babelrc': 'jsonc',
  'package.json5': 'json5',
};

export function languageFromFileName(name: string): LanguageId | undefined {
  const base = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1).toLowerCase();
  const known = BY_NAME[base];
  if (known) return known;
  // Dockerfile.dev, .env.local, tsconfig.base.json
  if (/^(?:docker|container)file\./.test(base)) return 'dockerfile';
  if (/^\.env\./.test(base)) return 'properties';
  if (/^tsconfig\..*\.json$/.test(base)) return 'jsonc';
  const dot = base.lastIndexOf('.');
  return dot < 0 ? undefined : BY_EXTENSION[base.slice(dot + 1)];
}

/**
 * The language of a file from its path, and where the name leaves it open, from its text: YAML in the
 * `templates` folder of a Helm chart, or with template actions, is a Helm template; JSON with comments is JSONC.
 */
export function languageOfFile(path: string, text: string): LanguageId {
  const byName = languageFromFileName(path);
  if (byName === 'yaml' && (/[/\\]templates[/\\]/.test(path) || isTemplate(text))) return 'helm';
  if (byName === 'json' && hasJsonComments(text)) return 'jsonc';
  return byName ?? detectLanguage(text);
}

/** Template actions such as `{{ .Values.x }}` or `{{- include "a" . }}`, which make the text invalid YAML. */
export function isTemplate(text: string): boolean {
  return /\{\{-?\s*(?:\.|\$|include\b|if\b|range\b|with\b|define\b|template\b|toYaml\b|end\b|\/\*)/.test(text.slice(0, 100_000));
}

function hasJsonComments(text: string): boolean {
  // Outside strings only: a URL in a value is no comment.
  return /^(?:[^"/]|"(?:[^"\\\n]|\\.)*")*\/[/*]/m.test(text.slice(0, 100_000));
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
