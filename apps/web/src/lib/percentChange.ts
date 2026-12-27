/**
 * The one percentage change rule for charts, tables and cards. The API has the same rule in
 * modules/adPulse/percentChange.ts.
 * - unavailable on either side: undefined
 * - from zero: 0 when nothing changed, otherwise undefined. New activity has no percentage.
 * - from a negative value: relative to its size, so an improvement is always positive
 */
export function percentChange(current: number | null | undefined, previous: number | null | undefined, precision = 2): number | undefined {
  if (typeof current !== 'number' || typeof previous !== 'number' || !Number.isFinite(current) || !Number.isFinite(previous)) {
    return undefined;
  }

  if (previous === 0) {
    return current === 0 ? 0 : undefined;
  }

  const multiplier = 10 ** precision;
  // Adding 0 turns -0 into 0.
  return Math.round(((current - previous) / Math.abs(previous)) * 100 * multiplier) / multiplier + 0;
}
