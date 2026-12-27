const CSV_ESCAPE_PATTERN = /[",\n\r]/;
const CSV_FORMULA_PATTERN = /^[=+\-@]/;

type CsvDecimal = { decimal: string };

export function csvDecimal(exact: string | undefined, approximate: number | undefined): CsvDecimal | number | undefined {
  return exact && /^-?\d+(?:\.\d+)?$/.test(exact) ? { decimal: exact } : approximate;
}

export function escapeCsvCell(value: string | number | CsvDecimal | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }

  if (typeof value === 'object') return /^-?\d+(?:\.\d+)?$/.test(value.decimal) ? value.decimal : '';

  const normalizedValue = CSV_FORMULA_PATTERN.test(value) ? `'${value}` : value;
  const escapedValue = normalizedValue.replace(/"/g, '""');

  if (CSV_ESCAPE_PATTERN.test(escapedValue)) {
    return `"${escapedValue}"`;
  }

  return escapedValue;
}

export function joinCsvRow(values: Array<string | number | CsvDecimal | null | undefined>): string {
  return values.map((value) => escapeCsvCell(value)).join(',');
}
