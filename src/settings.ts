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
export type Field = NumberField | BooleanField | FontField | ChoiceField;

const number = (label: string, value: number, min: number, max: number): NumberField => ({
  type: 'number', label, default: value, min, max,
});
const boolean = (label: string, value: boolean): BooleanField => ({ type: 'boolean', label, default: value });
/** Empty stands for the built-in choice. */
const font = (label: string): FontField => ({ type: 'font', label, default: '' });
const choice = <T extends string>(label: string, value: NoInfer<T>, choices: Record<T, string>): ChoiceField<T> => ({
  type: 'choice', label, default: value, choices,
});

/** Single source for defaults, validation and the settings dialog. */
export const SETTING_GROUPS = {
  Darstellung: {
    theme: choice('Design', 'system', { system: 'Wie das System', light: 'Hell', dark: 'Dunkel' }),
    fontFamily: font('Schriftart'),
    fontSize: number('Schriftgröße (px)', 13, 8, 40),
    lineNumbers: boolean('Zeilennummern', true),
    whitespace: choice('Leerzeichen und Tabs anzeigen', 'selection', {
      none: 'Nie', selection: 'In der Auswahl', boundary: 'Am Rand und mehrfache', all: 'Immer',
    }),
    minimap: boolean('Übersichtsleiste (Minimap)', false),
    stickyScroll: boolean('Übergeordnete Zeilen oben anheften', true),
  },
  Zeilenumbruch: {
    wordWrap: choice('Lange Zeilen umbrechen', 'off', {
      off: 'Nie', window: 'Am Fensterrand', column: 'Bei fester Spalte', bounded: 'Am Fensterrand, höchstens bei Spalte',
    }),
    wrapColumn: number('Umbruch bei Spalte', 80, 20, 500),
    ruler: boolean('Linie bei dieser Spalte', false),
  },
  Bearbeiten: {
    tabSize: number('Einrückung (Zeichen)', 2, 1, 8),
    useTabs: boolean('Mit Tabs statt Leerzeichen einrücken (nicht bei YAML)', false),
    newFileEol: choice('Zeilenende neuer Texte', 'lf', { lf: 'LF (macOS, Linux)', crlf: 'CRLF (Windows)' }),
    formatWidth: number('Formatieren: Zeilen umbrechen ab Spalte (YAML, XML)', 120, 40, 500),
  },
  Dateien: {
    trimOnSave: boolean('Leerraum am Zeilenende beim Sichern entfernen', false),
    finalNewline: boolean('Beim Sichern mit Zeilenumbruch enden', false),
    recentFiles: boolean('Zuletzt geöffnete Dateien merken (nur die Pfade)', true),
    confirmClose: choice('Vor dem Verwerfen fragen', 'always', {
      always: 'Bei jedem ungesicherten Text', files: 'Nur bei geänderten Dateien',
    }),
  },
  Vergleichen: {
    diffLayout: choice('Anordnung', 'side', { side: 'Nebeneinander', inline: 'Inline' }),
    diffIgnoreTrim: boolean('Leerraum am Zeilenrand ignorieren', false),
    diffCollapse: boolean('Gleiche Abschnitte einklappen', false),
  },
  Log: {
    foldTraces: boolean('Stacktraces beim Öffnen einklappen', false),
  },
  Hex: {
    hexColumns: choice('Bytes pro Zeile', '16', { '8': '8', '16': '16', '24': '24', '32': '32' }),
  },
} as const satisfies Record<string, Record<string, Field>>;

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
    return { settings, problems: ['kein gültiges JSON'] };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { settings, problems: ['kein JSON-Objekt'] };
  }
  const values = { ...raw } as Record<string, unknown>;
  // Version 0.1 stored a plain switch.
  if (typeof values.wordWrap === 'boolean') values.wordWrap = values.wordWrap ? 'window' : 'off';

  const problems: string[] = [];
  for (const [key, field] of Object.entries(FIELDS)) {
    const value = values[key];
    if (value === undefined) continue;
    if (isValid(field, value)) Object.assign(settings, { [key]: value });
    else problems.push(field.type === 'number' ? `${key} (${field.min} bis ${field.max})` : key);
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
      return typeof value === 'string';
    case 'choice':
      return typeof value === 'string' && Object.hasOwn(field.choices, value);
  }
}
