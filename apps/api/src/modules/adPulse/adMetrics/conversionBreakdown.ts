import type { MissingFxRateEntry } from './reportRowCurrency';
import type {
  AdPlatformSlug,
  ConversionBreakdownRow,
  ConversionBreakdownSummary,
} from '../types';
import { classifyConversionOutcome } from './conversionOutcomeInterpretation';

export function convertConversionBreakdownRows(
  rows: Array<{ date: string; sourceCurrency: string; row: ConversionBreakdownRow }>,
  fxRates: Map<string, number>,
  targetCurrency: string,
): ConversionBreakdownRow[] {
  return rows.map(({ date, sourceCurrency, row }) => {
    if (sourceCurrency === targetCurrency) {
      return row;
    }

    if (row.value === null && row.attributedCostPerConversion == null) {
      return row;
    }

    const rate = fxRates.get(`${date}:${sourceCurrency}:${targetCurrency}`)
      || 1;

    return {
      ...row,
      value: row.value === null ? null : row.value * rate,
      attributedCostPerConversion: row.attributedCostPerConversion == null
        ? row.attributedCostPerConversion
        : row.attributedCostPerConversion * rate,
    };
  });
}

export function convertConversionBreakdownRowsSafely(
  rows: Array<{ date: string; sourceCurrency: string; row: ConversionBreakdownRow }>,
  fxRates: Map<string, number>,
  targetCurrency: string,
): { rows: ConversionBreakdownRow[]; missingFxRates: MissingFxRateEntry[] } {
  const convertedRows: ConversionBreakdownRow[] = [];
  const missingFxRates: MissingFxRateEntry[] = [];

  rows.forEach(({ date, sourceCurrency, row }) => {
    if (sourceCurrency === targetCurrency) {
      convertedRows.push(row);
      return;
    }

    if (row.value === null && row.attributedCostPerConversion == null) {
      convertedRows.push(row);
      return;
    }

    const rate = fxRates.get(`${date}:${sourceCurrency}:${targetCurrency}`);
    if (rate === undefined) {
      missingFxRates.push({
        date,
        sourceCurrency,
        targetCurrency,
      });
      return;
    }

    convertedRows.push({
      ...row,
      value: row.value === null ? null : row.value * rate,
      attributedCostPerConversion: row.attributedCostPerConversion == null
        ? row.attributedCostPerConversion
        : row.attributedCostPerConversion * rate,
    });
  });

  return {
    rows: convertedRows,
    missingFxRates,
  };
}

function summarizeConversionValue(rows: ConversionBreakdownRow[]) {
  const rowsWithValue = rows.filter((row) => row.value !== null);
  if (rowsWithValue.length === 0) {
    return null;
  }

  return rowsWithValue.reduce((sum, row) => sum + (row.value ?? 0), 0);
}

function shouldIncludeInAggregateTotal(row: ConversionBreakdownRow) {
  return row.metadata?.excludeFromAggregateTotal !== true;
}

function attachConversionQuality(row: ConversionBreakdownRow): ConversionBreakdownRow {
  if (row.conversionQualityTier && row.conversionStrength) {
    return row;
  }

  const classification = classifyConversionOutcome(row);
  return {
    ...row,
    conversionQualityTier: row.conversionQualityTier || classification.qualityTier,
    conversionStrength: row.conversionStrength || classification.strength,
  };
}

export function buildConversionBreakdownSummary({
  partialPlatforms,
  rows,
  supportedPlatforms,
  notes,
  unsupportedPlatforms,
}: {
  partialPlatforms: AdPlatformSlug[];
  rows: ConversionBreakdownRow[];
  supportedPlatforms: AdPlatformSlug[];
  notes?: string[];
  unsupportedPlatforms: AdPlatformSlug[];
}): ConversionBreakdownSummary {
  const enrichedRows = rows.map(attachConversionQuality);
  const normalizedSupportedPlatforms = Array.from(new Set(supportedPlatforms)).sort();
  const normalizedUnsupportedPlatforms = Array.from(new Set(unsupportedPlatforms)).sort();
  const normalizedPartialPlatforms = Array.from(new Set(partialPlatforms)).sort();
  const breakdownAvailability = normalizedSupportedPlatforms.length === 0
    ? 'unavailable'
    : normalizedUnsupportedPlatforms.length > 0 || normalizedPartialPlatforms.length > 0
      ? 'partial'
      : 'available';
  const totalConversions = enrichedRows.length > 0
    ? enrichedRows.filter(shouldIncludeInAggregateTotal).reduce((sum, row) => sum + row.count, 0)
    : 0;

  return {
    totalConversions,
    totalConversionValue: summarizeConversionValue(enrichedRows),
    breakdownAvailability,
    breakdownNotes: Array.from(new Set((notes || []).filter(Boolean))),
    unsupportedPlatforms: normalizedUnsupportedPlatforms,
    partialPlatforms: normalizedPartialPlatforms,
    rows: enrichedRows,
  };
}
