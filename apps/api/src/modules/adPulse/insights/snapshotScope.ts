export type InsightSnapshotScopeInput = {
  accountId?: string;
  accountIds?: string[];
  accountScopeKeys?: string[];
  platform?: string;
  platforms?: string[];
};

// Bump when persisted snapshots may contain stale recommendation semantics.
const insightSnapshotScopeVersion = 'v3';

function normalizeValues(values: Array<string | undefined | null>) {
  return Array.from(
    new Set(
      values
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value)),
    ),
  ).sort();
}

function buildScopePart(label: string, values: string[]) {
  return values.length > 0 ? `${label}:${values.join(',')}` : null;
}

export function buildInsightSnapshotScopeKey(input: InsightSnapshotScopeInput = {}) {
  const parts = [
    insightSnapshotScopeVersion,
    buildScopePart('account', normalizeValues([input.accountId, ...(input.accountIds || [])])),
    buildScopePart('scope', normalizeValues(input.accountScopeKeys || [])),
    buildScopePart('platform', normalizeValues([input.platform, ...(input.platforms || [])])),
  ].filter((part): part is string => Boolean(part));

  return parts.join('|');
}
