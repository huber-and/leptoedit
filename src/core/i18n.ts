export type Locale = 'de' | 'en';

let current: Locale = 'de';

/**
 * Many texts are read while their module loads, so this has to run before any of those modules.
 * That is why another language takes effect at the next start.
 */
export function setLocale(locale: Locale): void {
  current = locale;
}

export function locale(): Locale {
  return current;
}

/** Both texts side by side, so that none can be forgotten. */
export function t(de: string, en: string): string {
  return current === 'de' ? de : en;
}

/** `setting` comes from the settings file and may be anything. */
export function chooseLocale(setting: unknown, preferred: readonly string[]): Locale {
  if (setting === 'de' || setting === 'en') return setting;
  const match = preferred.map((tag) => tag.slice(0, 2).toLowerCase()).find((tag) => tag === 'de' || tag === 'en');
  return match === 'de' ? 'de' : 'en';
}
