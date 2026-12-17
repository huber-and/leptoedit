import { t } from './i18n';
import { DEFAULT_PATTERN } from './log-format';
import { DEFAULT_SORT_ORDERS, isSortOrder, type SortOrder } from './sort-orders';

interface Base<T> {
  readonly label: string;
  readonly default: T;
}
interface NumberField extends Base<number> {
  readonly type: 'number';
  readonly min: number;
  readonly max: number;
}
interface BooleanField extends Base<boolean> {
  readonly type: 'boolean';
}
interface FontField extends Base<string> {
  readonly type: 'font';
}
interface ChoiceField<T extends string = string> extends Base<T> {
  readonly type: 'choice';
  readonly choices: Readonly<Record<T, string>>;
}
interface PathField extends Base<string> {
  readonly type: 'path';
  /** Shown while the field is empty. */
  readonly placeholder: string;
}
interface TextField extends Base<string> {
  readonly type: 'text';
  readonly placeholder: string;
  readonly rows?: number;
}
interface SortOrdersField extends Base<readonly SortOrder[]> {
  readonly type: 'sortOrders';
}
export type Field = NumberField | BooleanField | FontField | PathField | TextField | SortOrdersField | ChoiceField;

const number = (label: string, value: number, min: number, max: number): NumberField => ({
  type: 'number', label, default: value, min, max,
});
const boolean = (label: string, value: boolean): BooleanField => ({ type: 'boolean', label, default: value });
/** Empty stands for the built-in choice. */
const font = (label: string): FontField => ({ type: 'font', label, default: '' });
/** Empty stands for the usual place. */
const path = (label: string, placeholder: string): PathField => ({ type: 'path', label, default: '', placeholder });
const text = (label: string, value: string, placeholder: string, rows?: number): TextField => ({ type: 'text', label, default: value, placeholder, rows });
const choice = <T extends string>(label: string, value: NoInfer<T>, choices: Record<T, string>): ChoiceField<T> => ({
  type: 'choice', label, default: value, choices,
});

/** Single source for defaults, validation and the settings dialog. */
export const SETTING_GROUPS = {
  view: {
    language: choice(t('Sprache (Language)', 'Language (Sprache)'), 'system', {
      system: t('Wie das System', 'Same as system'), de: 'Deutsch', en: 'English',
    }),
    theme: choice(t('Design', 'Theme'), 'system', { system: t('Wie das System', 'Same as system'), light: t('Hell', 'Light'), dark: t('Dunkel', 'Dark') }),
    fontFamily: font(t('Schriftart', 'Font')),
    fontSize: number(t('Schriftgröße (px)', 'Font size (px)'), 13, 8, 40),
    lineNumbers: boolean(t('Zeilennummern', 'Line numbers'), true),
    whitespace: choice(t('Leerzeichen und Tabs anzeigen', 'Show spaces and tabs'), 'selection', {
      none: t('Nie', 'Never'), selection: t('In der Auswahl', 'In the selection'), boundary: t('Am Rand und mehrfache', 'At the edges and repeated ones'), all: t('Immer', 'Always'),
    }),
    minimap: boolean(t('Übersichtsleiste (Minimap)', 'Minimap'), false),
    stickyScroll: boolean(t('Übergeordnete Zeilen oben anheften', 'Pin parent lines at the top'), true),
  },
  wrapping: {
    wordWrap: choice(t('Lange Zeilen umbrechen', 'Wrap long lines'), 'off', {
      off: t('Nie', 'Never'), window: t('Am Fensterrand', 'At the window edge'), column: t('Bei fester Spalte', 'At a fixed column'), bounded: t('Am Fensterrand, höchstens bei Spalte', 'At the window edge, column at most'),
    }),
    wrapColumn: number(t('Umbruch bei Spalte', 'Wrap at column'), 80, 20, 500),
    ruler: boolean(t('Linie bei dieser Spalte', 'Line at this column'), false),
  },
  editing: {
    tabSize: number(t('Einrückung (Zeichen)', 'Indentation (characters)'), 2, 1, 8),
    useTabs: boolean(t('Mit Tabs statt Leerzeichen einrücken (nicht bei YAML)', 'Indent with tabs instead of spaces (not in YAML)'), false),
    newFileEol: choice(t('Zeilenende neuer Texte', 'Line ending of new texts'), 'lf', { lf: 'LF (macOS, Linux)', crlf: 'CRLF (Windows)' }),
    formatWidth: number(t('Formatieren: Zeilen umbrechen ab Spalte (YAML, XML)', 'Formatting: break lines from column (YAML, XML)'), 120, 40, 500),
  },
  sorting: {
    sortOrders: { type: 'sortOrders', label: t('Sortierungen', 'Sort orders'), default: DEFAULT_SORT_ORDERS } as SortOrdersField,
  },
  files: {
    trimOnSave: boolean(t('Leerraum am Zeilenende beim Sichern entfernen', 'Remove trailing whitespace on save'), false),
    finalNewline: boolean(t('Beim Sichern mit Zeilenumbruch enden', 'End with a line break on save'), false),
    recentFiles: boolean(t('Zuletzt geöffnete Dateien merken (nur die Pfade)', 'Remember recently opened files (paths only)'), true),
    confirmClose: choice(t('Vor dem Verwerfen fragen', 'Ask before discarding'), 'always', {
      always: t('Bei jedem ungesicherten Text', 'For any unsaved text'), files: t('Nur bei geänderten Dateien', 'Only for changed files'),
    }),
  },
  compare: {
    diffLayout: choice(t('Anordnung', 'Layout'), 'side', { side: t('Nebeneinander', 'Side by side'), inline: 'Inline' }),
    diffIgnoreTrim: boolean(t('Leerraum am Zeilenrand ignorieren', 'Ignore leading and trailing whitespace'), false),
    diffCollapse: boolean(t('Gleiche Abschnitte einklappen', 'Fold equal sections'), false),
  },
  kubernetes: {
    kubectl: path(t('Pfad zu kubectl', 'Path to kubectl'), t('Automatisch suchen', 'Find automatically')),
    kubeconfig: path(t('Pfad zur kubeconfig', 'Path to the kubeconfig'), '~/.kube/config'),
  },
  log: {
    foldTraces: boolean(t('Stacktraces einklappen', 'Fold stack traces'), false),
    followLogs: boolean(t('Logs live mitlesen', 'Follow logs'), false),
    podLogLines: number(t('Pods: so viele der letzten Zeilen laden', 'Pods: load this many of the last lines'), 5000, 100, 200_000),
    readableLogs: boolean(t('Lesbare Ansicht für logfmt, JSON und klog', 'Readable view of logfmt, JSON and klog'), false),
    logPattern: text(t('Aufbau der Zeile', 'Layout of the line'), DEFAULT_PATTERN, DEFAULT_PATTERN),
    logHidden: text(t('In {rest} ausblenden', 'Leave out of {rest}'), '', 'pid, hostname, @version'),
    logNames: text(t('Weitere Feldnamen', 'More field names'), '', 'message = text, event\nlogger = component', 2),
  },
  hex: {
    hexColumns: choice(t('Bytes pro Zeile', 'Bytes per line'), '16', { '8': '8', '16': '16', '24': '24', '32': '32' }),
  },
  updates: {
    updateCheck: choice(t('Beim Start nach Updates suchen', 'Check for updates at the start'), 'ask', {
      ask: t('Einmal fragen', 'Ask once'), on: t('Ja', 'Yes'), off: t('Nein', 'No'),
    }),
  },
} as const satisfies Record<string, Record<string, Field>>;

export const GROUP_LABELS: Readonly<Record<keyof typeof SETTING_GROUPS, string>> = {
  view: t('Darstellung', 'View'),
  wrapping: t('Zeilenumbruch', 'Wrapping'),
  editing: t('Bearbeiten', 'Editing'),
  sorting: t('Sortieren', 'Sorting'),
  files: t('Dateien', 'Files'),
  compare: t('Vergleichen', 'Compare'),
  kubernetes: 'Kubernetes',
  log: 'Log',
  hex: 'Hex',
  updates: 'Updates',
};

type Groups = typeof SETTING_GROUPS;
type Fields = { [G in keyof Groups]: (fields: Groups[G]) => void }[keyof Groups] extends (fields: infer I) => void ? I : never;
type ValueOf<F> = F extends ChoiceField<infer T> ? T : F extends Base<infer T> ? T : never;
export type Settings = { -readonly [K in keyof Fields]: ValueOf<Fields[K]> };

export const FIELDS = Object.assign({}, ...Object.values(SETTING_GROUPS)) as Record<keyof Settings, Field>;

export const DEFAULT_SETTINGS = Object.freeze(
  Object.fromEntries(Object.entries(FIELDS).map(([key, field]) => [key, field.default])),
) as Readonly<Settings>;

export function serializeSettings(settings: Settings): string {
  return `${JSON.stringify(settings, null, 2)}\n`;
}

/** Invalid values fall back to their default and are reported by name. */
export function parseSettings(source: string): { settings: Settings; problems: string[] } {
  const settings: Settings = { ...DEFAULT_SETTINGS };
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    return { settings, problems: [t('kein gültiges JSON', 'not valid JSON')] };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { settings, problems: [t('kein JSON-Objekt', 'not a JSON object')] };
  }
  const values = { ...raw } as Record<string, unknown>;
  // Version 0.1 stored a plain switch.
  if (typeof values.wordWrap === 'boolean') values.wordWrap = values.wordWrap ? 'window' : 'off';

  const problems: string[] = [];
  for (const [key, field] of Object.entries(FIELDS)) {
    const value = values[key];
    if (value === undefined) continue;
    if (isValid(field, value)) Object.assign(settings, { [key]: value });
    else problems.push(field.type === 'number' ? t(`${key} (${field.min} bis ${field.max})`, `${key} (${field.min} to ${field.max})`) : key);
  }
  return { settings, problems };
}

function isValid(field: Field, value: unknown): boolean {
  switch (field.type) {
    case 'number':
      return Number.isInteger(value) && (value as number) >= field.min && (value as number) <= field.max;
    case 'boolean':
      return typeof value === 'boolean';
    case 'font':
    case 'path':
    case 'text':
      return typeof value === 'string';
    case 'sortOrders':
      return Array.isArray(value) && value.every(isSortOrder);
    case 'choice':
      return typeof value === 'string' && Object.hasOwn(field.choices, value);
  }
}
