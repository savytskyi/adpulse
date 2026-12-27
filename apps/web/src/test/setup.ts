import '@testing-library/jest-dom/vitest';

function installStoragePolyfill(storageKey: 'localStorage' | 'sessionStorage') {
  const storage = new Map<string, string>();
  Object.defineProperty(window, storageKey, {
    configurable: true,
    value: {
      get length() {
        return storage.size;
      },
      getItem(key: string) {
        return storage.get(key) || null;
      },
      key(index: number) {
        return Array.from(storage.keys())[index] || null;
      },
      setItem(key: string, value: string) {
        storage.set(key, String(value));
      },
      removeItem(key: string) {
        storage.delete(key);
      },
      clear() {
        storage.clear();
      },
    },
  });
}

if (typeof window !== 'undefined') {
  (['localStorage', 'sessionStorage'] as const).forEach((storageKey) => {
    const storage = window[storageKey];
    if (typeof storage?.getItem !== 'function' || typeof storage.key !== 'function' || typeof storage.length !== 'number') {
      installStoragePolyfill(storageKey);
    }
  });
}

if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'scrollTo', {
    configurable: true,
    value: () => undefined,
    writable: true,
  });
}

afterEach(() => vi.unstubAllEnvs());
