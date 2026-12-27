import type { Request, Response } from 'express';
import { getPaymentsReport, getPaymentsReportCsv } from '../../../modules/adPulse/payments/paymentController';
import { canonicalReportingTimezone, reportingTimestampFilter, zonedDateString } from '../../../modules/adPulse/reportContract/reportCalendar';
import { resolveReportRanges } from '../../../modules/adPulse/reportContract/reportRanges';
import { buildReportingCalendarWarnings } from '../../../modules/adPulse/reportContract/reportDataWarnings';
import { assertReportRangeWithinLimit, readOptionalReportRange } from '../../../modules/adPulse/reportContract/reportDateRange';
import { adPulseSchemas } from '../../../middleware/validation';

describe('reporting calendar', () => {
  it('refuses future dates, but accepts today in every timezone', () => {
    jest.useFakeTimers({ now: new Date('2026-04-10T11:00:00Z') });
    try {
      expect(() => assertReportRangeWithinLimit({ start: '2026-04-08', end: '2026-04-11' }, 'for this report')).not.toThrow();
      expect(() => assertReportRangeWithinLimit({ start: '2026-04-08', end: '2026-04-12' }, 'for this report')).toThrow('not in the future');
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    ['Europe/Rome', '2026-03-29', '2026-03-28T23:00:00.000Z', '2026-03-29T22:00:00.000Z', 23],
    ['America/New_York', '2026-11-01', '2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z', 25],
    ['Asia/Kathmandu', '2024-02-29', '2024-02-28T18:15:00.000Z', '2024-02-29T18:15:00.000Z', 24],
    ['America/Santiago', '2026-09-06', '2026-09-06T04:00:00.000Z', '2026-09-07T03:00:00.000Z', 23],
    ['Pacific/Apia', '2011-12-30', '2011-12-30T10:00:00.000Z', '2011-12-30T10:00:00.000Z', 0],
  ])('filters %s %s using the actual local day', (timezone, date, start, end, hours) => {
    const { gte, lt } = reportingTimestampFilter({ start: date, end: date }, timezone);
    expect([gte.toISOString(), lt.toISOString()]).toEqual([start, end]);
    expect((+lt - +gte) / 3_600_000).toBe(hours);
    if (hours > 0) {
      expect(zonedDateString(gte, timezone)).toBe(date);
      expect(zonedDateString(new Date(+lt - 1), timezone)).toBe(date);
      expect(zonedDateString(lt, timezone)).not.toBe(date);
    }
  });

  it('uses adjacent equal-length calendar periods across leap day and the month boundary', () => {
    const { currentRange, comparisonRange } = resolveReportRanges(
      'Europe/Rome', 'LAST_3_DAYS', 'PREVIOUS_PERIOD', new Date('2024-03-03T23:30:00Z'),
    );
    expect(currentRange).toEqual({ start: '2024-03-01', end: '2024-03-03' });
    expect(comparisonRange).toEqual({ start: '2024-02-27', end: '2024-02-29' });
    expect(reportingTimestampFilter(comparisonRange!, 'Europe/Rome').lt)
      .toEqual(reportingTimestampFilter(currentRange, 'Europe/Rome').gte);
  });

  it('flags actual provider-day boundary differences, including zones that diverge during the range', () => {
    const account = { accountId: 'account', accountName: 'Campaign account', platform: 'meta' as const, timezone: 'Europe/London' };
    expect(buildReportingCalendarWarnings([account], { start: '2026-03-01', end: '2026-03-02' }, 'UTC')).toEqual([]);
    const range = { start: '2026-03-28', end: '2026-03-30' };
    expect(buildReportingCalendarWarnings([
      account,
      { ...account, accountId: 'unknown', timezone: null },
    ], range, 'UTC')).toEqual([expect.objectContaining({
      code: 'provider_calendar',
      affectedAccounts: [
        expect.objectContaining({ accountId: 'account', reason: 'different_calendar' }),
        expect.objectContaining({ accountId: 'unknown', reason: 'missing_timezone' }),
      ],
    })]);
  });

  it('requires a named reporting timezone', () => {
    expect(canonicalReportingTimezone('Europe/Rome')).toBe('Europe/Rome');
    expect(canonicalReportingTimezone('+02:00')).toBeNull();
    expect(canonicalReportingTimezone('Europe/Unknown')).toBeNull();
  });

  it.each([
    { startDate: '2026-02-29', endDate: '2026-03-01' },
    { startDate: '2026-01-01', endDate: '2026-02-01' },
    { startDate: '2026-01-02', endDate: '2026-01-01' },
    { endDate: '2026-03-01' },
    { startDate: '2026-03-01' },
    { startDate: ['2026-03-01', '2026-03-02'], endDate: '2026-03-03' },
  ])('rejects invalid or ambiguous reporting dates %j consistently', ({ startDate, endDate }) => {
    expect(() => readOptionalReportRange(startDate, endDate, 'for reporting')).toThrow();
    for (const schema of [adPulseSchemas.insightsQuery, adPulseSchemas.generateReport, adPulseSchemas.reportBreakdown, adPulseSchemas.coreFunnelQuery]) {
      expect(schema.validate({ startDate, endDate }).error).toBeDefined();
    }
  });
  it.each([
    { paymentProviders: ['stripe', 'unknown'] },
    { paymentProviders: '' },
    { includeSourceContributionPoints: ['true', 'false'] },
    { timezone: 'Europe/Rome' },
    { endDate: '2026-03-29' },
    { startDate: '2026-03-01', endDate: '2026-04-01' },
    { startDate: '2026-02-29', endDate: '2026-03-01' },
  ])('rejects invalid payment JSON and CSV queries %j before querying the ledger', async (query) => {
    const req = { query } as unknown as Request;
    const res = {} as Response;
    for (const handler of [getPaymentsReport, getPaymentsReportCsv]) {
      await expect(handler(req, res)).rejects.toMatchObject({ name: 'BadRequestError' });
    }
  });

});
