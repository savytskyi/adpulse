import { sameOriginProviderUrl } from './providerUrl';

export class IncompleteProviderResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IncompleteProviderResponseError';
  }
}

export class PartialProviderResponseError extends IncompleteProviderResponseError {
  constructor(message: string) {
    super(message);
    this.name = 'PartialProviderResponseError';
  }
}

export function requireProviderRows(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new IncompleteProviderResponseError('Provider returned an invalid row collection');
  }
  return value;
}

export function readProviderCursor(value: unknown): string | undefined {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > 8192) {
    throw new IncompleteProviderResponseError('Provider returned an invalid continuation');
  }
  return value;
}

export function visitProviderPage(seen: Set<string>, cursor: string) {
  if (seen.has(cursor) || seen.size >= 1000) {
    throw new IncompleteProviderResponseError('Provider pagination did not terminate within the page limit');
  }
  seen.add(cursor);
}

export function requireProviderId(value: unknown): string {
  if ((typeof value !== 'string' && typeof value !== 'number') || !String(value).trim() ||
      (typeof value === 'number' && !Number.isSafeInteger(value))) {
    throw new IncompleteProviderResponseError('Provider returned a row without a valid identifier');
  }
  return String(value).trim();
}

export function nextProviderUrl(value: unknown, base: string): string | null {
  const cursor = readProviderCursor(value);
  if (!cursor) return null;
  const url = sameOriginProviderUrl(cursor, base);
  if (!url) throw new IncompleteProviderResponseError('Provider returned an invalid pagination URL');
  return url;
}

export function validateProviderNumbers(row: Record<string, unknown>, fields: readonly string[]) {
  for (const field of fields) {
    const value = row[field];
    if (value == null) continue;
    if ((typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) || !Number.isFinite(Number(value))) {
      throw new IncompleteProviderResponseError('Provider returned an invalid metric value');
    }
  }
}
