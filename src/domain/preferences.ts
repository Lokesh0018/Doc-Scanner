import { DEFAULT_PREFERENCES, type Preferences } from './types';

/** Parses stored settings defensively: unknown or invalid values fall back to defaults. */
export function parsePreferences(raw: string | null): Preferences {
  if (!raw) {
    return DEFAULT_PREFERENCES;
  }
  try {
    const v = JSON.parse(raw) as Partial<Preferences>;
    const pick = <K extends keyof Preferences>(k: K, allowed: readonly Preferences[K][]) =>
      allowed.includes(v[k] as Preferences[K]) ? (v[k] as Preferences[K]) : DEFAULT_PREFERENCES[k];
    return {
      defaultPageSize: pick('defaultPageSize', ['A4', 'LETTER', 'ORIGINAL']),
      defaultQuality: pick('defaultQuality', ['high', 'balanced', 'small']),
      defaultFilter: pick('defaultFilter', ['original', 'enhanced', 'grayscale', 'blackWhite']),
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}
