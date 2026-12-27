/**
 * The one percentage change rule for reports, charts, exports and messages. The frontend has the same rule in
 * lib/percentChange.ts.
 * - unavailable on either side: null
 * - from zero: 0 when nothing changed, otherwise null. New activity has no percentage.
 * - from a negative value: relative to its size, so an improvement is always positive
 */
export function percentChange(current: number | null | undefined, previous: number | null | undefined, precision = 2): number | null {
  if (typeof current !== 'number' || typeof previous !== 'number' || !Number.isFinite(current) || !Number.isFinite(previous)) {
    return null;
  }

  if (previous === 0) {
    return current === 0 ? 0 : null;
  }

  const multiplier = 10 ** precision;
  // Adding 0 turns -0 into 0.
  return Math.round(((current - previous) / Math.abs(previous)) * 100 * multiplier) / multiplier + 0;
}
