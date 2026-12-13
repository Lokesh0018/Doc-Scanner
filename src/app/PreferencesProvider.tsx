import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { parsePreferences } from '../domain/preferences';
import { DEFAULT_PREFERENCES, type Preferences } from '../domain/types';
import { readPreferences, writePreferences } from '../services/platform';

/**
 * Small local settings only (plan §2), stored in app-private SharedPreferences via FolioPlatform.
 * Never document content or file paths.
 */
type Ctx = {
  prefs: Preferences;
  loaded: boolean;
  update: (patch: Partial<Preferences>) => void;
};

const PreferencesContext = createContext<Ctx>({
  prefs: DEFAULT_PREFERENCES,
  loaded: false,
  update: () => {},
});

export const usePreferences = () => useContext(PreferencesContext);

export function PreferencesProvider({ children }: { children: React.ReactNode }) {
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    readPreferences()
      .then(raw => setPrefs(parsePreferences(raw)))
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  const update = useCallback((patch: Partial<Preferences>) => {
    setPrefs(prev => {
      const next = { ...prev, ...patch };
      writePreferences(JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const value = useMemo(() => ({ prefs, loaded, update }), [prefs, loaded, update]);
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}
