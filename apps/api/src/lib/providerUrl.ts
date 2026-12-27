export function sameOriginProviderUrl(value: unknown, base: string): string | null {
  if (typeof value !== 'string' || !value.trim() || value.length > 8192) return null;
  try {
    const origin = new URL(base).origin;
    const url = new URL(value, base);
    if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password) return null;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}
