const summary = { spend: 10, impressions: 100, clicks: 5, ctr: 5, cpc: 2, conversions: null, cpa: null, revenue: null, roas: null };
const entity = { ...summary, cpm: 100, platform: 'meta', accountId: 'a1', accountName: 'Account', campaignId: 'c1', campaignName: 'Campaign', status: 'ACTIVE' };
const row = { ...entity, deltas: {} };
const activity = { newUsers: 0, newChannelSubscribers: 0, newBotUsers: 0, memberCountDelta: 0 };
const dates = { startDate: '2026-04-10', endDate: '2026-04-12' };

/** The smallest valid response of each report, keyed by its API path. */
export const reportResponses = {
  '/ad-pulse/reports/summary': { ...dates, summary, comparison: null },
  '/ad-pulse/reports/runs': [],
  '/ad-pulse/reports/trend': { ...dates, points: [{ date: '2026-04-10', rows: [row], summary }], comparison: { ...dates, points: [] } },
  '/ad-pulse/reports/hourly': { ...dates, unsupportedPlatforms: [], cells: [{ dayOfWeek: 1, dayLabel: 'Mon', hour: 3, rows: [row], summary }] },
  '/ad-pulse/reports/breakdown': { ...dates, rows: [{ ...entity, entityId: 'e1', entityName: 'Ad', entityLevel: 'ad', entityLabel: 'ad' }] },
  '/ad-pulse/reports/conversion-breakdown': {
    ...dates, totalConversions: null, totalConversionValue: null, breakdownAvailability: 'available', breakdownNotes: [], unsupportedPlatforms: [], partialPlatforms: [],
    rows: [{ platform: 'meta', accountId: 'a1', accountName: 'Account', campaignId: 'c1', campaignName: 'Campaign', status: 'ACTIVE', conversionKey: 'lead', conversionLabel: 'Lead', sourceLabel: null, count: 2, value: null, availability: 'full' }],
  },
  '/ad-pulse/dashboard/core-funnel': {
    currency: 'USD', dateRange: { start: '2026-04-10', end: '2026-04-12' }, comparisonRange: null, ratios: {}, insights: [{ type: 'positive', message: 'Up' }],
    stages: [{ key: 'spend', label: 'Spend', type: 'money', value: null, previousValue: null, changePercent: null, hasData: false, breakdown: [{ source: 'meta', value: 1 }] }],
    timeseries: [{ date: '2026-04-10', spend: null, intentSignals: null, audience: 0, payments: 0 }],
  },
  '/ad-pulse/reporting/organic-social': {
    dateFrom: '2026-04-10', dateTo: '2026-04-12', providers: ['x'], rows: [{
      date: '2026-04-10', provider: 'x', providerLabel: 'X', externalAccountId: 'x1', sourceName: null,
      sourceUsername: null, timezone: null, postsPublished: null, repliesSent: null, repliesReceived: null,
      followerCount: null, followerDelta: null, impressions: null, views: null, profileViews: null, reach: null,
      engagements: null, rawMetrics: null, rawPayload: null,
    }],
    totals: { postsPublished: 0, repliesSent: 0, repliesReceived: 0, followerDelta: 0, followerCountEndOfPeriod: null, impressions: 0, views: 0, profileViews: 0, reach: 0, engagements: 0 },
  },
  '/ad-pulse/reporting/domain-rating': { configured: true, target: 'example.com', latest: { date: '2026-04-10', fetchedAt: '2026-04-10T00:00:00Z', rating: 20 }, change: null, points: [{ date: '2026-04-10', rating: 20 }] },
  '/ad-pulse/reporting/mobile-attribution': {
    ...dates, currency: 'USD', timeline: [], campaigns: [], mediaSources: [], cohorts: [], insights: [],
    summary: { installs: 0, cpi: null, appRevenue: 0, installToPurchaseRate: null, roas: null, directMatchedInstalls: 0, weakMatchedInstalls: 0, unmatchedInstalls: 0 },
  },
  '/ad-pulse/reports/telegram': {
    dateFrom: '2026-04-10', dateTo: '2026-04-12', currency: null, points: [{ date: '2026-04-10', spend: 0, ...activity }],
    series: [{ key: 'audience', label: 'Telegram', type: 'audience_growth', data: [{ date: '2026-04-10', value: null }] }],
    filters: { chats: [{ id: 'chat', label: 'Channel', chatType: 'channel' }], sources: ['ads'], adPlatforms: ['meta'] },
    summary: activity,
  },
};
