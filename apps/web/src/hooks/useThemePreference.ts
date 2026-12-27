import { useCallback, useLayoutEffect, useState } from 'react';
import {
  applyThemePreference,
  readThemePreference,
  resolveThemePreference,
  writeThemePreference,
  type ResolvedTheme,
  type ThemePreference,
} from '../lib/theme';

type ThemeState = {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
};

function getSystemThemeMediaQuery() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null;
  }

  return window.matchMedia('(prefers-color-scheme: light)');
}

function readInitialThemeState(): ThemeState {
  const preference = readThemePreference();
  return { preference, resolvedTheme: resolveThemePreference(preference) };
}

export function useThemePreference() {
  const [themeState, setThemeState] = useState<ThemeState>(readInitialThemeState);

  useLayoutEffect(() => {
    const syncResolvedTheme = () => {
      const resolvedTheme = applyThemePreference(themeState.preference);
      setThemeState((current) => (
        current.resolvedTheme === resolvedTheme ? current : { ...current, resolvedTheme }
      ));
    };

    syncResolvedTheme();

    if (themeState.preference !== 'system') {
      return undefined;
    }

    const mediaQuery = getSystemThemeMediaQuery();
    if (!mediaQuery) {
      return undefined;
    }

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', syncResolvedTheme);
    } else {
      mediaQuery.addListener?.(syncResolvedTheme);
    }

    return () => {
      if (typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', syncResolvedTheme);
      } else {
        mediaQuery.removeListener?.(syncResolvedTheme);
      }
    };
  }, [themeState.preference]);

  const setThemePreference = useCallback((preference: ThemePreference) => {
    writeThemePreference(preference);
    const resolvedTheme = applyThemePreference(preference);
    setThemeState({ preference, resolvedTheme });
  }, []);

  return { ...themeState, setThemePreference };
}
