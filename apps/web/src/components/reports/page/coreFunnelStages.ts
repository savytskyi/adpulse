import { formatDateRangeLabel } from '../../../lib/dateRanges';
import type { CoreFunnelDashboardResponse, CoreFunnelStageKey } from '../../../lib/types';

export const stageOrder: CoreFunnelStageKey[] = ['spend', 'intentSignals', 'audience', 'payments'];

export function getPositiveStageValue(response: CoreFunnelDashboardResponse | null, stageKey: CoreFunnelStageKey) {
  return Math.max(0, getStage(response, stageKey)?.value || 0);
}

export function getStage(response: CoreFunnelDashboardResponse | null, stageKey: CoreFunnelStageKey) {
  return response?.stages.find((stage) => stage.key === stageKey) || null;
}

function parseFunnelDate(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) {
    return null;
  }

  const parsed = new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatCompactFunnelDateRange(startDate: string | null | undefined, endDate: string | null | undefined) {
  const startDateValue = startDate?.slice(0, 10);
  const endDateValue = endDate?.slice(0, 10);
  const start = parseFunnelDate(startDate);
  const end = parseFunnelDate(endDate);
  if (!start || !end || !startDateValue || !endDateValue) {
    return null;
  }

  return formatDateRangeLabel(startDateValue, endDateValue);
}

export function getFunnelComparisonLabel(response: CoreFunnelDashboardResponse) {
  return formatCompactFunnelDateRange(response.comparisonRange?.start, response.comparisonRange?.end) || 'previous period';
}
