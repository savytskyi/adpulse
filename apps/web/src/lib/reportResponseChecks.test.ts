import { describe, expect, it } from 'vitest';
import { reportResponses } from '../test/reportResponses';
import * as checks from './reportResponseChecks';

type Paths = keyof typeof reportResponses;

// Each case breaks one field that the page renders or calculates with.
const cases: Array<[Paths, (value: unknown) => unknown, string]> = [
  ['/ad-pulse/reports/trend', checks.readReportTrend, 'points.0.summary.spend'],
  ['/ad-pulse/reports/trend', checks.readReportTrend, 'points.0.rows.0.deltas'],
  ['/ad-pulse/reports/trend', checks.readReportTrend, 'comparison.points'],
  ['/ad-pulse/reports/hourly', checks.readReportHourly, 'cells.0.hour'],
  ['/ad-pulse/reports/breakdown', checks.readReportBreakdown, 'rows.0.entityId'],
  ['/ad-pulse/reports/conversion-breakdown', checks.readConversionBreakdown, 'rows.0.count'],
  ['/ad-pulse/dashboard/core-funnel', checks.readCoreFunnelDashboard, 'stages.0.value'],
  ['/ad-pulse/dashboard/core-funnel', checks.readCoreFunnelDashboard, 'timeseries.0.payments'],
  ['/ad-pulse/reporting/organic-social', checks.readOrganicSocialReport, 'totals.impressions'],
  ['/ad-pulse/reporting/domain-rating', checks.readDomainRatingReport, 'points.0.rating'],
  ['/ad-pulse/reporting/mobile-attribution', checks.readMobileAttributionReport, 'summary.installs'],
  ['/ad-pulse/reports/telegram', checks.readTelegramReport, 'filters.sources'],
];

function withoutField(value: unknown, path: string) {
  const copy = structuredClone(value) as Record<string, any>;
  const keys = path.split('.');
  const last = keys.pop()!;
  delete keys.reduce((parent, key) => parent[key], copy)[last];
  return copy;
}

describe('report response checks', () => {
  it.each(cases)('%s accepts a valid response and rejects one without a required field', (path, read, field) => {
    const response = reportResponses[path];
    expect(read(response)).toBe(response);
    expect(() => read(withoutField(response, field))).toThrow(/^Invalid .* response$/);
    expect(() => read(undefined)).toThrow(/^Invalid/);
  });

  it('does not accept an unreadable total as text or NaN', () => {
    const response = structuredClone(reportResponses['/ad-pulse/dashboard/core-funnel']) as Record<string, any>;
    response.stages[0].value = '12.50';
    expect(() => checks.readCoreFunnelDashboard(response)).toThrow('Invalid core funnel response');
  });

  it('rejects malformed financial data nested in the campaign trend', () => {
    const trend = reportResponses['/ad-pulse/reports/trend'];
    const point = trend.points[0];
    expect(() => checks.readReportTrend({ ...trend, distribution: { spendByPlatform: [] } }))
      .toThrow('Invalid report trend response');
    expect(() => checks.readReportTrend({
      ...trend, points: [{ ...point, rows: [{ ...point.rows[0], deltas: { revenue: '100' } }] }],
    })).toThrow('Invalid report trend response');
    expect(() => checks.readReportTrend({
      ...trend, comparison: { ...trend.comparison, deltas: { spend: '25' } },
    })).toThrow('Invalid report trend response');
  });

  it('rejects a mixed-version funnel envelope with malformed dates, units and ratios', () => {
    const response = reportResponses['/ad-pulse/dashboard/core-funnel'];
    expect(() => checks.readCoreFunnelDashboard({
      ...response, dateRange: {}, comparisonRange: undefined, ratios: { cashToSpend: '1.25' },
      stages: [], timeseries: [], insights: [],
    })).toThrow('Invalid core funnel response');
    expect(() => checks.readCoreFunnelDashboard({ ...response,
      dateRange: { start: '2026-02-29', end: '2026-03-01' },
    })).toThrow('Invalid core funnel response');
    expect(() => checks.readCoreFunnelDashboard({ ...response,
      stages: [{ ...response.stages[0], type: 'count', key: 'payments' }],
    })).toThrow('Invalid core funnel response');
    expect(() => checks.readCoreFunnelDashboard({ ...response, ratios: { cashToSpend: '1.25' } })).toThrow('Invalid core funnel response');
  });
});
