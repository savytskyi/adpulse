import { buildFxRateLookupKey, type FxRateLookup } from '../money/fxRateService';
import { percentChange } from '../money/percentChange';
import { buildCampaignScopeKey } from './scopeKeys';
import type { CampaignMetadataFields, CampaignReportRow, PerformanceMetricRow } from '../types';

import {
  accumulateMetricValues, calculateAdRatios, createMetricAccumulator, finalizeMoneyMetrics, type MetricAccumulator,
} from '../reportMetricPolicy';

export { accumulateMetricValues, createMetricAccumulator, finalizeMoneyMetrics } from '../reportMetricPolicy';

export type MissingFxRateEntry = {
  date: string;
  sourceCurrency: string;
  targetCurrency: string;
};

function percentDelta(current: number | null, previous: number | null): number | undefined {
  return percentChange(current, previous) ?? undefined;
}

function resolveRate(
  rateMap: Map<string, number>,
  input: { date: string; sourceCurrency: string; targetCurrency: string },
): number {
  const rate = rateMap.get(buildFxRateLookupKey({
    date: input.date,
    baseCurrency: input.sourceCurrency,
    quoteCurrency: input.targetCurrency,
  }));

  if (rate !== undefined) {
    return rate;
  }

  throw new Error(`Missing FX rate for ${input.sourceCurrency}/${input.targetCurrency} on ${input.date}`);
}

function resolveRateOrNull(
  rateMap: Map<string, number>,
  input: { date: string; sourceCurrency: string; targetCurrency: string },
): number | null {
  if (input.sourceCurrency === input.targetCurrency) {
    return 1;
  }

  const rate = rateMap.get(buildFxRateLookupKey({
    date: input.date,
    baseCurrency: input.sourceCurrency,
    quoteCurrency: input.targetCurrency,
  }));

  return rate ?? null;
}

function addMissingFxRate(
  target: MissingFxRateEntry[],
  input: { date: string; sourceCurrency: string; targetCurrency: string },
) {
  target.push({
    date: input.date,
    sourceCurrency: input.sourceCurrency,
    targetCurrency: input.targetCurrency,
  });
}

function convertCurrencyMinor(value: number | null | undefined, rate: number): number | null {
  return value === null || value === undefined ? null : Math.round(value * rate);
}

function mergeCampaignMetadata<T extends CampaignMetadataFields>(current: T, row: T): T {
  return {
    ...current,
    objective: row.objective ?? current.objective ?? null,
    optimizationGoal: row.optimizationGoal ?? current.optimizationGoal ?? null,
    bidStrategy: row.bidStrategy ?? current.bidStrategy ?? null,
    dailyBudgetMinor: row.dailyBudgetMinor ?? current.dailyBudgetMinor ?? null,
    lifetimeBudgetMinor: row.lifetimeBudgetMinor ?? current.lifetimeBudgetMinor ?? null,
    startDate: row.startDate ?? current.startDate ?? null,
    endDate: row.endDate ?? current.endDate ?? null,
  };
}

function convertMetricRow<T extends CampaignReportRow | PerformanceMetricRow>(row: T, rate: number): T {
  const converted = {
    ...row,
    dailyBudgetMinor: convertCurrencyMinor(row.dailyBudgetMinor, rate),
    lifetimeBudgetMinor: convertCurrencyMinor(row.lifetimeBudgetMinor, rate),
    spend: row.spend * rate,
    revenue: row.revenue === null ? null : row.revenue * rate,
    ...('providerConversionValue' in row && row.providerConversionValue != null
      ? { providerConversionValue: row.providerConversionValue * rate }
      : {}),
  };
  return { ...converted, ...calculateAdRatios(converted) };
}

export type DatedCampaignReportRow = {
  date: string;
  sourceCurrency: string;
  row: CampaignReportRow;
};

export type DatedPerformanceMetricRow = {
  date: string;
  sourceCurrency: string;
  row: PerformanceMetricRow;
};

export type DatedHourlyCampaignRow = {
  date: string;
  dayOfWeek: number;
  hour: number;
  sourceCurrency: string;
  row: CampaignReportRow;
};

export type ConvertedHourlyCampaignRow = {
  date: string;
  dayOfWeek: number;
  hour: number;
  row: CampaignReportRow;
};

export function buildFxRateLookups(rows: Array<{ date: string; sourceCurrency: string }>, targetCurrency: string): FxRateLookup[] {
  return rows.map((row) => ({
    date: row.date,
    baseCurrency: row.sourceCurrency,
    quoteCurrency: targetCurrency,
  }));
}

export function convertDatedCampaignRows(
  rows: DatedCampaignReportRow[],
  rateMap: Map<string, number>,
  targetCurrency: string,
): CampaignReportRow[] {
  return rows.map(({ date, sourceCurrency, row }) => convertMetricRow(row, resolveRate(rateMap, {
    date,
    sourceCurrency,
    targetCurrency,
  })));
}

export function convertDatedCampaignRowsSafely(
  rows: DatedCampaignReportRow[],
  rateMap: Map<string, number>,
  targetCurrency: string,
): { rows: DatedCampaignReportRow[]; unconvertedRows: DatedCampaignReportRow[]; missingFxRates: MissingFxRateEntry[] } {
  const convertedRows: DatedCampaignReportRow[] = [];
  const unconvertedRows: DatedCampaignReportRow[] = [];
  const missingFxRates: MissingFxRateEntry[] = [];

  rows.forEach((datedRow) => {
    const rate = resolveRateOrNull(rateMap, {
      date: datedRow.date,
      sourceCurrency: datedRow.sourceCurrency,
      targetCurrency,
    });

    if (rate === null) {
      addMissingFxRate(missingFxRates, {
        date: datedRow.date,
        sourceCurrency: datedRow.sourceCurrency,
        targetCurrency,
      });
      unconvertedRows.push(datedRow);
      return;
    }

    convertedRows.push({
      ...datedRow,
      row: convertMetricRow(datedRow.row, rate),
    });
  });

  return {
    rows: convertedRows,
    unconvertedRows,
    missingFxRates,
  };
}

export function convertDatedPerformanceMetricRows(
  rows: DatedPerformanceMetricRow[],
  rateMap: Map<string, number>,
  targetCurrency: string,
): PerformanceMetricRow[] {
  return rows.map(({ date, sourceCurrency, row }) => convertMetricRow(row, resolveRate(rateMap, {
    date,
    sourceCurrency,
    targetCurrency,
  })));
}

export function convertDatedPerformanceMetricRowsSafely(
  rows: DatedPerformanceMetricRow[],
  rateMap: Map<string, number>,
  targetCurrency: string,
): { rows: PerformanceMetricRow[]; missingFxRates: MissingFxRateEntry[] } {
  const convertedRows: PerformanceMetricRow[] = [];
  const missingFxRates: MissingFxRateEntry[] = [];

  rows.forEach((datedRow) => {
    const rate = resolveRateOrNull(rateMap, {
      date: datedRow.date,
      sourceCurrency: datedRow.sourceCurrency,
      targetCurrency,
    });

    if (rate === null) {
      addMissingFxRate(missingFxRates, {
        date: datedRow.date,
        sourceCurrency: datedRow.sourceCurrency,
        targetCurrency,
      });
      return;
    }

    convertedRows.push(convertMetricRow(datedRow.row, rate));
  });

  return {
    rows: convertedRows,
    missingFxRates,
  };
}

export function convertDatedHourlyCampaignRowsSafely(
  rows: DatedHourlyCampaignRow[],
  rateMap: Map<string, number>,
  targetCurrency: string,
): {
  rows: ConvertedHourlyCampaignRow[];
  missingFxRates: MissingFxRateEntry[];
} {
  const convertedRows: ConvertedHourlyCampaignRow[] = [];
  const missingFxRates: MissingFxRateEntry[] = [];

  rows.forEach((datedRow) => {
    const rate = resolveRateOrNull(rateMap, {
      date: datedRow.date,
      sourceCurrency: datedRow.sourceCurrency,
      targetCurrency,
    });

    if (rate === null) {
      addMissingFxRate(missingFxRates, {
        date: datedRow.date,
        sourceCurrency: datedRow.sourceCurrency,
        targetCurrency,
      });
      return;
    }

    convertedRows.push({
      date: datedRow.date,
      dayOfWeek: datedRow.dayOfWeek,
      hour: datedRow.hour,
      row: convertMetricRow(datedRow.row, rate),
    });
  });

  return {
    rows: convertedRows,
    missingFxRates,
  };
}

export function aggregateCampaignRows(rows: CampaignReportRow[]): CampaignReportRow[] {
  const groupedRows = new Map<string, { row: CampaignReportRow; metrics: MetricAccumulator }>();

  rows.forEach((row) => {
    const key = buildCampaignScopeKey(row);
    const current = groupedRows.get(key) || {
      row: { ...row, deltas: {} },
      metrics: createMetricAccumulator(),
    };

    current.row = {
      ...mergeCampaignMetadata(current.row, row),
      accountName: row.accountName,
      campaignName: row.campaignName,
      status: row.status,
    };
    accumulateMetricValues(current.metrics, row);
    groupedRows.set(key, current);
  });

  return Array.from(groupedRows.values()).map(({ row, metrics }) => ({
    ...row,
    ...finalizeMoneyMetrics(metrics),
    deltas: row.deltas || {},
  }));
}

export function aggregatePerformanceMetricRows(rows: PerformanceMetricRow[]): PerformanceMetricRow[] {
  const groupedRows = new Map<string, { row: PerformanceMetricRow; metrics: MetricAccumulator }>();

  rows.forEach((row) => {
    const key = [row.platform, row.accountId, row.entityLevel, row.entityId, row.campaignId].join(':');
    const current = groupedRows.get(key) || {
      row: { ...row },
      metrics: createMetricAccumulator(),
    };

    current.row = {
      ...mergeCampaignMetadata(current.row, row),
      accountName: row.accountName,
      entityName: row.entityName,
      entityType: row.entityType,
      adSetId: row.adSetId,
      adSetName: row.adSetName,
      campaignName: row.campaignName,
      status: row.status,
    };
    accumulateMetricValues(current.metrics, row);
    groupedRows.set(key, current);
  });

  return Array.from(groupedRows.values()).map(({ row, metrics }) => ({
    ...row,
    ...finalizeMoneyMetrics(metrics),
  }));
}

export function mergeComparisonRows(
  currentRows: CampaignReportRow[],
  comparisonRows: CampaignReportRow[],
): CampaignReportRow[] {
  const comparisonMap = new Map(comparisonRows.map((row) => [buildCampaignScopeKey(row), row]));

  return currentRows.map((row) => {
    const comparisonRow = comparisonMap.get(buildCampaignScopeKey(row));
    return {
      ...row,
      deltas: {
        spend: percentDelta(row.spend, comparisonRow?.spend ?? null),
        revenue: percentDelta(row.revenue, comparisonRow?.revenue ?? null),
        ctr: percentDelta(row.ctr, comparisonRow?.ctr ?? null),
        cpc: percentDelta(row.cpc, comparisonRow?.cpc ?? null),
        cpm: percentDelta(row.cpm, comparisonRow?.cpm ?? null),
        cpa: percentDelta(row.cpa, comparisonRow?.cpa ?? null),
        roas: percentDelta(row.roas, comparisonRow?.roas ?? null),
        impressions: percentDelta(row.impressions, comparisonRow?.impressions ?? null),
        clicks: percentDelta(row.clicks, comparisonRow?.clicks ?? null),
        conversions: percentDelta(row.conversions, comparisonRow?.conversions ?? null),
        instagramFollows: percentDelta(row.instagramFollows, comparisonRow?.instagramFollows ?? null),
        costPerInstagramFollow: percentDelta(row.costPerInstagramFollow, comparisonRow?.costPerInstagramFollow ?? null),
        instagramProfileVisits: percentDelta(row.instagramProfileVisits ?? null, comparisonRow?.instagramProfileVisits ?? null),
        costPerInstagramProfileVisit: percentDelta(
          row.costPerInstagramProfileVisit ?? null,
          comparisonRow?.costPerInstagramProfileVisit ?? null,
        ),
      },
    };
  });
}
