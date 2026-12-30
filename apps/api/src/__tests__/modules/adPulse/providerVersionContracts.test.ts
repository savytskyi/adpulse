/** Simulated contracts: see fixtures/providerContracts/README.md. Nothing here is evidence of a live connection. */
jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), delete: jest.fn(), isAxiosError: () => false } }));

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import axios from 'axios';
import { listExpiringProviderVersions, readProviderVersion, versionedApis } from '../../../config/providerVersions';
import { GoogleAdsProvider } from '../../../modules/adPulse/providers/google';
import { LinkedInAdsProvider } from '../../../modules/adPulse/providers/linkedin';
import { exchangeShopifyCode } from '../../../modules/adPulse/payments/shopifyAccessToken';
import google from '../../fixtures/providerContracts/google-ads-v26.json';
import linkedin from '../../fixtures/providerContracts/linkedin-202611.json';
import shopify from '../../fixtures/providerContracts/shopify-2026-10.json';

const mocked = jest.mocked(axios);
const originalEnv = { ...process.env };
const day = { start: '2026-12-01', end: '2026-12-01' };
const connection = (platform: 'google' | 'linkedin') => ({
  userId: 'user-1', platform, connectionId: 'c1', accessToken: 'token', refreshToken: 'refresh', expiresAt: new Date(Date.now() + 3_600_000), metadata: null, isMock: false,
});

beforeEach(() => {
  jest.resetAllMocks();
  process.env = {
    ...originalEnv, AD_PULSE_GOOGLE_ADS_CLIENT_ID: 'id', AD_PULSE_GOOGLE_ADS_CLIENT_SECRET: 'secret', AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN: 'developer',
    AD_PULSE_LINKEDIN_CLIENT_ID: 'id', AD_PULSE_LINKEDIN_CLIENT_SECRET: 'secret', SHOPIFY_CLIENT_ID: 'id', SHOPIFY_CLIENT_SECRET: 'secret',
  };
  for (const name of Object.values(versionedApis).flatMap(({ variables }) => variables)) delete process.env[name];
});
afterAll(() => { process.env = originalEnv; });

it('labels every fixture as simulated and keeps it on the default version', () => {
  const directory = join(__dirname, '../../fixtures/providerContracts');
  const files = readdirSync(directory).filter((name) => name.endsWith('.json'));
  expect(files).toHaveLength(4);
  for (const name of files) expect(JSON.parse(readFileSync(join(directory, name), 'utf8'))).toMatchObject({ origin: 'simulated', documentation: expect.stringMatching(/^https:/) });
  const { googleAds, linkedin: linkedinApi, shopify: shopifyApi } = versionedApis;
  expect([google.apiVersion, linkedin.apiVersion, shopify.apiVersion]).toEqual([googleAds, linkedinApi, shopifyApi].map(({ defaultVersion }) => defaultVersion));
});

describe('Google Ads v26', () => {
  const account = { accountId: '1234567890', accountName: 'Example shop' };

  it('asks only for fields that v26 defines, in every report', async () => {
    mocked.get.mockResolvedValue({ data: google.accessibleCustomers });
    mocked.post.mockImplementation(async (_url, body) => ({ data: /FROM customer$/.test((body as { query: string }).query) ? google.customer : google.report }));
    const provider = new GoogleAdsProvider();
    const context = connection('google');

    expect(await provider.listAdAccounts(context)).toEqual([expect.objectContaining({ accountId: '1234567890', accountName: 'Example shop', currency: 'EUR', timezone: 'Europe/Berlin' })]);
    expect(await provider.fetchCampaignInsights(context, account, day)).toEqual([
      expect.objectContaining({ campaignId: '111', spend: 76, impressions: 1200, clicks: 140, conversions: 14.5, revenue: 320.4 }),
      expect.objectContaining({ campaignId: '112', spend: 0, conversions: 0 }),
    ]);
    await provider.fetchPerformanceRows(context, account, day);
    await provider.fetchPerformanceRowsTimeline(context, account, day);
    await provider.fetchCampaignInsightsTimeline(context, account, day);
    await provider.fetchCampaignInsightsHourly(context, account, day);
    expect(await provider.fetchConversionBreakdown(context, account, day)).toMatchObject({ availability: 'available', rows: [{ conversionLabel: 'Purchase', count: 14.5, value: 320.4 }] });

    const urls = [...mocked.get.mock.calls, ...mocked.post.mock.calls].map(([url]) => url);
    expect(urls.every((url) => url.startsWith('https://googleads.googleapis.com/v26/customers'))).toBe(true);
    const queries = mocked.post.mock.calls.map(([, body]) => (body as { query: string }).query);
    expect(new Set(queries).size).toBeGreaterThanOrEqual(6);
    const used = new Set(queries.flatMap((query) => query.match(/\b(?:customer|campaign|campaign_budget|ad_group|segments|metrics)\.\w+/g) || []));
    expect(used.size).toBeGreaterThan(20);
    expect([...used].filter((name) => !google.fields.names.includes(name))).toEqual([]);
  });

  it('reads a stream without rows as an empty report', async () => {
    mocked.post.mockResolvedValue({ data: google.empty });
    expect(await new GoogleAdsProvider().fetchCampaignInsights(connection('google'), account, day)).toEqual([]);
  });
});

describe('LinkedIn 202611', () => {
  const account = { accountId: '321', accountName: 'Example LinkedIn account' };

  it('sends the version header and reads the answers with the fields added since 202603', async () => {
    mocked.get.mockImplementation(async (url, config) => {
      const params = config!.params as Record<string, string>;
      if (url.endsWith('/adAccounts')) return { data: linkedin.adAccounts };
      if (url.endsWith('/adCampaigns')) return { data: linkedin.adCampaigns };
      if (url.endsWith('/conversions')) return { data: linkedin.conversions };
      return { data: params.pivots === 'List(CAMPAIGN,CONVERSION)' ? linkedin.conversionAnalytics : linkedin.campaignAnalytics };
    });
    const provider = new LinkedInAdsProvider();
    const context = connection('linkedin');

    expect(await provider.listAdAccounts(context)).toEqual([expect.objectContaining({ accountId: '321', currency: 'EUR' })]);
    expect(await provider.fetchCampaignInsights(context, account, day)).toEqual([expect.objectContaining({ campaignId: '901', campaignName: 'Pipeline', spend: 120.5, conversions: 3, revenue: 250 })]);
    expect(await provider.fetchConversionBreakdown(context, account, day)).toMatchObject({ rows: [{ conversionLabel: 'Qualified lead', count: 3 }] });
    for (const [, config] of mocked.get.mock.calls) expect(config!.headers).toMatchObject({ 'Linkedin-Version': '202611', 'X-Restli-Protocol-Version': '2.0.0' });
  });
});

describe('Shopify 2026-10', () => {
  it('asks for an expiring offline token and keeps its refresh token', async () => {
    mocked.post.mockResolvedValue({ data: shopify.token });
    expect(await exchangeShopifyCode('example.myshopify.com', 'code')).toMatchObject({ accessToken: 'simulated-access', refreshToken: 'simulated-refresh', expiresAt: expect.any(Date) });
    expect(new URLSearchParams(mocked.post.mock.calls[0]![1] as string).get('expiring')).toBe('1');
  });
});

describe('version expiry', () => {
  const at = (date: string) => new Date(`${date}T00:00:00Z`);

  it('names the default that ends within 90 days, and an old value that is still configured', () => {
    expect(listExpiringProviderVersions({}, at('2026-12-23'))).toEqual([
      { provider: 'meta_ads', version: 'v25.0', sunset: '2027-02-23', daysLeft: 62, recommended: null },
    ]);
    expect(listExpiringProviderVersions({ AD_PULSE_META_API_VERSION: '24.0' }, at('2026-12-23'))).toEqual([
      { provider: 'meta_ads', version: 'v24.0', sunset: '2026-11-10', daysLeft: -43, recommended: 'v25.0' },
    ]);
    expect(listExpiringProviderVersions({ AD_PULSE_META_API_VERSION: 'v27.0', AD_PULSE_GOOGLE_ADS_API_VERSION: '23', AD_PULSE_LINKEDIN_API_VERSION: '202603', SHOPIFY_API_VERSION: '2026-01' }, at('2026-12-23'))).toEqual([
      { provider: 'google_ads', version: 'v23', sunset: '2027-02-01', daysLeft: 40, recommended: 'v26' },
      { provider: 'linkedin', version: '202603', sunset: '2027-03-16', daysLeft: 83, recommended: '202611' },
      { provider: 'shopify', version: '2026-01', sunset: '2027-01-16', daysLeft: 24, recommended: '2026-10' },
    ]);
  });

  it('reports versions that are gone, warns about today’s defaults in time, and leaves a newer one alone', () => {
    expect(listExpiringProviderVersions({ AD_PULSE_META_API_VERSION: 'v27.0', AD_PULSE_GOOGLE_ADS_API_VERSION: 'v20' }, at('2026-12-23'))).toEqual([expect.objectContaining({ version: 'v20', sunset: null, daysLeft: 0 })]);
    expect(listExpiringProviderVersions({ AD_PULSE_META_API_VERSION: 'v27.0', AD_PULSE_GOOGLE_ADS_API_VERSION: 'v27' }, at('2026-12-23'))).toEqual([]);
    expect(listExpiringProviderVersions({ AD_PULSE_META_API_VERSION: 'v27.0' }, at('2027-09-01')).map(({ provider }) => provider)).toEqual(['google_ads', 'linkedin', 'shopify']);
    expect(readProviderVersion('googleAds', { AD_PULSE_GOOGLE_ADS_API_VERSION: ' ' })).toBe('v26');
  });
});
