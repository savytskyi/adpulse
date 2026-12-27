import { afterEach, describe, expect, it, vi } from 'vitest';
import { adPulseApi } from './api';
import { reportResponses } from '../test/reportResponses';
import responses from '../test/fixtures/api-response-contracts.json';

function respondWith(body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(body)));
}

const payments = () => adPulseApi.getPaymentsReport('fixture-token', {
  startDate: responses.payments.startDate, endDate: responses.payments.endDate,
}, responses.payments.provenance.workspaceId);
const funnel = () => adPulseApi.getCoreFunnelDashboard('fixture-token', {
  startDate: responses.funnel.dateRange.start, endDate: responses.funnel.dateRange.end,
});
const summary = () => adPulseApi.getReportSummary('fixture-token');
const trend = () => adPulseApi.getReportTrend('fixture-token');
const runs = () => adPulseApi.listReportRuns('fixture-token');
const detail = () => adPulseApi.getSmartLinkPage('fixture-token', responses.detail.id);
const analytics = () => adPulseApi.getSmartLinkPageAnalytics('fixture-token', responses.detail.id);
const render = () => adPulseApi.renderPublicSmartLinkPage(responses.detail.slug, {
  visitorId: 'fixture-visitor', currentUrl: responses.detail.publicUrl,
});

afterEach(() => vi.unstubAllGlobals());

describe('serialized Community demo responses through the browser API', () => {
  it.each([
    ['Sales', payments, responses.payments],
    ['core funnel', funnel, responses.funnel],
    ['report summary', summary, responses.summary],
    ['report trend and its embedded distribution', trend, responses.trend],
    ['saved report list', runs, responses.runs],
    ['Smart Page detail', detail, responses.detail],
    ['Smart Page analytics', analytics, responses.analytics],
    ['public Smart Page', render, responses.render],
  ] as const)('reads %s', async (_name, request, response) => {
    respondWith(response);
    await expect(request()).resolves.toEqual(response);
  });

  it.each([
    ['Sales counts', payments, { ...responses.payments, summary: { ...responses.payments.summary, paymentCount: 0.25 } }],
    ['Sales provenance', payments, { ...responses.payments, provenance: { ...responses.payments.provenance, paymentProviders: ['card'] } }],
    ['Sales exact amounts', payments, { ...responses.payments, summary: { ...responses.payments.summary, exact: { grossReceived: '€100' } } }],
    ['Sales availability', payments, { ...responses.payments, availability: { data: 'available', connectedCount: 1 } }],
    ['funnel ratio', funnel, { ...responses.funnel, ratios: { cashToSpend: '1.5' } }],
    ['summary comparison', summary, { ...responses.summary, comparison: { startDate: '2026-02-31' } }],
    ['summary optional metric', summary, { ...responses.summary, summary: { ...responses.summary.summary, providerConversionValue: {} } }],
    ['saved report currency', runs, [{ ...responses.runs[0], currency: 840 }]],
    ['Smart Page revision', detail, { ...responses.detail, revision: undefined }],
    ['Smart Page analytics scope', analytics, { ...responses.analytics, pageId: 'wrong-page' }],
    ['public Smart Page block', render, {
      ...responses.render, selectedVariant: { ...responses.render.selectedVariant, content: [{ id: 'hero', type: 'hero' }] },
    }],
  ] as const)('rejects malformed or mixed-version %s', async (_name, request, response) => {
    respondWith(response);
    await expect(request()).rejects.toThrow(/^Invalid .* response$/);
  });

  it('accepts a legacy Sales response without optional coverage fields and an unread amount', async () => {
    const { availability: _availability, provenance: _provenance, ...legacy } = responses.payments;
    const unmeasured = { ...legacy, summary: null, comparison: null, points: [] };
    respondWith(unmeasured);
    await expect(payments()).resolves.toEqual(unmeasured);
  });
});

describe('secondary reports through the browser API', () => {
  const dateFrom = '2026-04-10';
  const dateTo = '2026-04-12';
  const token = 'fixture-token';

  const hourly = reportResponses['/ad-pulse/reports/hourly'];
  const breakdown = reportResponses['/ad-pulse/reports/breakdown'];
  const conversions = reportResponses['/ad-pulse/reports/conversion-breakdown'];
  const organicSocial = reportResponses['/ad-pulse/reporting/organic-social'];
  const domainRating = reportResponses['/ad-pulse/reporting/domain-rating'];
  const mobile = {
    ...reportResponses['/ad-pulse/reporting/mobile-attribution'],
    cohorts: [{
      cohortDate: dateFrom, retentionDay: 0, mediaSource: null, campaignId: null, campaignName: null,
      installs: 2, purchasers: 0, revenue: null, retentionRate: null, ltv: null,
    }],
  };
  const telegram = reportResponses['/ad-pulse/reports/telegram'];
  const audience = {
    dateFrom, dateTo, currency: null, audienceMetric: 'growth',
    sources: { spend: [], audience: [], payments: [] }, series: telegram.series,
  };

  it.each([
    ['hourly', () => adPulseApi.getReportHourly(token), hourly,
      { ...hourly, availability: { status: 'temporary_failure', failedPlatforms: [42] } }],
    ['breakdown', () => adPulseApi.getReportBreakdown(token), breakdown,
      { ...breakdown, rows: [{ ...breakdown.rows[0], entityLabel: null }] }],
    ['conversion breakdown', () => adPulseApi.getReportConversionBreakdown(token), conversions,
      { ...conversions, rows: [{ ...conversions.rows[0], sourceLabel: [] }] }],
    ['organic social', () => adPulseApi.getOrganicSocialReport(token, { dateFrom, dateTo }), organicSocial,
      { ...organicSocial, rows: [{ ...organicSocial.rows[0], impressions: '12' }] }],
    ['domain rating', () => adPulseApi.getDomainRatingReport(token, { startDate: dateFrom, endDate: dateTo }),
      domainRating, { ...domainRating, latest: { ...domainRating.latest, fetchedAt: 123 } }],
    ['mobile attribution', () => adPulseApi.getMobileAttributionReport(token, {}), mobile,
      { ...mobile, cohorts: [{ ...mobile.cohorts[0], revenue: '0' }] }],
    ['Telegram', () => adPulseApi.getTelegramTrackingReport(token, { dateFrom, dateTo }), telegram,
      { ...telegram, filters: { ...telegram.filters, chats: [{}] } }],
    ['audience growth', () => adPulseApi.getAudienceGrowthVsSpend(token, { dateFrom, dateTo }), audience,
      { ...audience, series: [{ ...audience.series[0], data: [{ date: dateFrom, value: null, audienceLoss: '0' }] }] }],
  ] as const)('reads valid %s and rejects malformed nested data', async (_name, request, valid, malformed) => {
    respondWith(valid);
    await expect(request()).resolves.toEqual(valid);
    respondWith(malformed);
    await expect(request()).rejects.toThrow(/^Invalid .* response$/);
  });

  it('accepts empty reports when nothing was configured or measured', async () => {
    const unconfigured = { configured: false, target: null, latest: null, change: null, points: [] };
    respondWith(unconfigured);
    await expect(adPulseApi.getDomainRatingReport(token, { startDate: dateFrom, endDate: dateTo })).resolves.toEqual(unconfigured);

    const empty = { ...telegram, points: [], series: [], filters: { chats: [], sources: [], adPlatforms: [] } };
    respondWith(empty);
    await expect(adPulseApi.getTelegramTrackingReport(token, { dateFrom, dateTo })).resolves.toEqual(empty);
  });
});
