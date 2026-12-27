import { IncompleteProviderResponseError, PartialProviderResponseError } from '../../../lib/providerPagination';
import { getProviderSignal, mapProviderReads } from '../../../lib/providerRequests';
import { getProviderErrorMessages, getProviderErrorStatus } from './providerErrors';
import { legacyCampaignRowsToPerformanceRows } from '../adMetrics/metricRows';
import type {
  AdsProvider,
  CampaignReportTimelinePoint,
  DateRange,
  PerformanceMetricTimelinePoint,
  ProviderAdAccount,
  ProviderConnectionContext,
} from '../types';

// TikTok accepts at most 30 days in a daily report. The same window keeps other responses a moderate size.
const MAX_WINDOW_DAYS = 30;
const MAX_CONCURRENT_DAYS = 4;

function toUtcDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function listDateRangeDays(range: DateRange): string[] {
  const dates: string[] = [];
  const cursor = toUtcDate(range.start);
  const end = toUtcDate(range.end);

  while (cursor.getTime() <= end.getTime()) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return dates;
}

export async function fetchCampaignTimelinePoints(
  provider: Pick<AdsProvider, 'fetchCampaignInsights'> & {
    fetchCampaignInsightsTimeline?: AdsProvider['fetchCampaignInsightsTimeline'];
  },
  context: ProviderConnectionContext,
  account: ProviderAdAccount,
  range: DateRange,
): Promise<CampaignReportTimelinePoint[]> {
  if (provider.fetchCampaignInsightsTimeline) {
    return provider.fetchCampaignInsightsTimeline(context, account, range);
  }

  const dates = listDateRangeDays(range);

  return mapProviderReads(dates, MAX_CONCURRENT_DAYS, async (date) => ({
    date,
    rows: await provider.fetchCampaignInsights(context, account, { start: date, end: date }),
  }));
}

type PerformanceTimelineProvider = Pick<AdsProvider, 'fetchCampaignInsights' | 'fetchPerformanceRowsTimeline'> & {
  fetchPerformanceRows?: AdsProvider['fetchPerformanceRows'];
};

/** The answer may have been too large. An outage or a throttle would only repeat for a smaller range. */
function isRangeTooLarge(error: unknown) {
  if (error instanceof PartialProviderResponseError) return false;
  if (error instanceof IncompleteProviderResponseError || (error instanceof Error && error.name === 'TimeoutError')) return true;
  const status = getProviderErrorStatus(error);
  return status === 500 || status === 504
    || (status === 400 && getProviderErrorMessages(error).some((message) => /reduce the amount of data|too (?:much|many) (?:data|rows)|date range/i.test(message)));
}

async function readPerformanceRange(
  provider: PerformanceTimelineProvider,
  context: ProviderConnectionContext,
  account: ProviderAdAccount,
  dates: string[],
): Promise<PerformanceMetricTimelinePoint[]> {
  if (dates.length === 1 || !provider.fetchPerformanceRowsTimeline) {
    return mapProviderReads(dates, MAX_CONCURRENT_DAYS, async (date) => {
      const dailyRange = { start: date, end: date };
      return {
        date,
        rows: provider.fetchPerformanceRows
          ? await provider.fetchPerformanceRows(context, account, dailyRange)
          : legacyCampaignRowsToPerformanceRows(await provider.fetchCampaignInsights(context, account, dailyRange)),
      };
    });
  }

  try {
    return await provider.fetchPerformanceRowsTimeline(context, account, { start: dates[0]!, end: dates.at(-1)! });
  } catch (error) {
    getProviderSignal()?.throwIfAborted();
    if (!isRangeTooLarge(error)) throw error;
    // The halves run in turn. If the smallest range fails too, the error ends the read after a few attempts.
    const middle = Math.ceil(dates.length / 2);
    const first = await readPerformanceRange(provider, context, account, dates.slice(0, middle));
    return [...first, ...await readPerformanceRange(provider, context, account, dates.slice(middle))];
  }
}

/** Reads daily performance rows with one ranged report per window instead of one report per day. */
export async function fetchPerformanceTimelinePoints(
  provider: PerformanceTimelineProvider,
  context: ProviderConnectionContext,
  account: ProviderAdAccount,
  range: DateRange,
): Promise<PerformanceMetricTimelinePoint[]> {
  const dates = listDateRangeDays(range);
  const windows: string[][] = [];
  for (let start = 0; start < dates.length; start += MAX_WINDOW_DAYS) windows.push(dates.slice(start, start + MAX_WINDOW_DAYS));
  return (await mapProviderReads(windows, 2, (days) => readPerformanceRange(provider, context, account, days))).flat();
}
