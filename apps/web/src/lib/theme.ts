import { readStoredJson, writeStoredJson } from './localStorage';

export type ResolvedTheme = 'dark' | 'light';
export type ThemePreference = ResolvedTheme | 'system';

export const THEME_STORAGE_KEY = 'ad-pulse-theme-preference';

const defaultThemePreference: ThemePreference = 'dark';
const themePreferences = new Set<ThemePreference>(['dark', 'light', 'system']);

function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === 'string' && themePreferences.has(value as ThemePreference);
}

export function readThemePreference() {
  const storedPreference = readStoredJson<unknown>(THEME_STORAGE_KEY);
  return isThemePreference(storedPreference) ? storedPreference : defaultThemePreference;
}

export function writeThemePreference(preference: ThemePreference) {
  writeStoredJson(THEME_STORAGE_KEY, preference);
}

export function resolveSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return defaultThemePreference === 'system' ? 'dark' : defaultThemePreference;
  }

  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function resolveThemePreference(preference: ThemePreference): ResolvedTheme {
  return preference === 'system' ? resolveSystemTheme() : preference;
}

export function applyThemePreference(preference: ThemePreference) {
  const resolvedTheme = resolveThemePreference(preference);

  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.dataset.themePreference = preference;
    document.documentElement.style.colorScheme = resolvedTheme;
  }

  return resolvedTheme;
}

export function initializeThemePreference() {
  return applyThemePreference(readThemePreference());
}
