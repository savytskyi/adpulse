export function readStoredJson<T>(key: string) {
  if (typeof window === 'undefined') {
    return null as T | null;
  }

  try {
    const rawValue = window.localStorage.getItem(key);
    return rawValue ? JSON.parse(rawValue) as T : null;
  } catch {
    return null as T | null;
  }
}

export function writeStoredJson(key: string, value: unknown) {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage write failures so the page keeps working.
  }
}
