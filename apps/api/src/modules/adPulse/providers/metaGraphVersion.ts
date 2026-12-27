export const DEFAULT_META_GRAPH_API_VERSION = 'v25.0';

export function normalizeMetaGraphVersion(value: string | null | undefined) {
  const configured = value?.trim();
  if (!configured) {
    return null;
  }

  return `v${configured.replace(/^v/i, '')}`;
}

export function resolveMetaGraphVersion(...values: Array<string | null | undefined>) {
  for (const value of values) {
    const normalized = normalizeMetaGraphVersion(value);
    if (normalized) {
      return normalized;
    }
  }

  return DEFAULT_META_GRAPH_API_VERSION;
}
