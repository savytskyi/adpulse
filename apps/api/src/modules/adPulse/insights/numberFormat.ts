const formatters = new Map<string, Intl.NumberFormat>();

/** Creating a formatter costs far more than using one, and Insights formats thousands of values for one answer. */
export function formatDecimal(value: number, maximumFractionDigits: number, currency?: string | null) {
  const key = `${currency || ''}:${maximumFractionDigits}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-IE', { ...(currency ? { style: 'currency', currency } : {}), minimumFractionDigits: 0, maximumFractionDigits });
    formatters.set(key, formatter);
  }
  return formatter.format(value);
}
