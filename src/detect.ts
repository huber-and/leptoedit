export type LanguageId = 'plaintext' | 'json' | 'yaml' | 'xml' | 'markdown';

export const LANGUAGES: ReadonlyArray<{ id: LanguageId; label: string; extension: string }> = [
  { id: 'plaintext', label: 'Plain Text', extension: 'txt' },
  { id: 'json', label: 'JSON', extension: 'json' },
  { id: 'yaml', label: 'YAML', extension: 'yaml' },
  { id: 'xml', label: 'XML', extension: 'xml' },
  { id: 'markdown', label: 'Markdown', extension: 'md' },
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
};

export function languageFromFileName(name: string): LanguageId | undefined {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? undefined : BY_EXTENSION[name.slice(dot + 1).toLowerCase()];
}

export function detectLanguage(text: string): LanguageId {
  const trimmed = text.trim();
  if (isJsonContainer(trimmed)) return 'json';
  if (trimmed.startsWith('<')) return 'xml';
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
