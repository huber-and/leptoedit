export interface Settings {
  tabSize: number;
  fontSize: number;
  wordWrap: boolean;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = { tabSize: 2, fontSize: 13, wordWrap: false };

export const LIMITS = { tabSize: [1, 8], fontSize: [8, 40] } as const;

export function serializeSettings(settings: Settings): string {
  return `${JSON.stringify(settings, null, 2)}\n`;
}

/** Invalid values fall back to their default and are reported by name. */
export function parseSettings(text: string): { settings: Settings; problems: string[] } {
  const settings: Settings = { ...DEFAULT_SETTINGS };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { settings, problems: ['kein gültiges JSON'] };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { settings, problems: ['kein JSON-Objekt'] };
  }
  const values = raw as Record<string, unknown>;
  const problems: string[] = [];
  const integer = (key: keyof typeof LIMITS) => {
    const [min, max] = LIMITS[key];
    const value = values[key];
    if (value === undefined) return;
    if (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max) settings[key] = value;
    else problems.push(`${key} (${min} bis ${max})`);
  };
  integer('tabSize');
  integer('fontSize');
  if (typeof values.wordWrap === 'boolean') settings.wordWrap = values.wordWrap;
  else if (values.wordWrap !== undefined) problems.push('wordWrap (true oder false)');
  return { settings, problems };
}
