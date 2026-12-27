jest.mock('axios', () => {
  const mockedAxios = {
    get: jest.fn(),
    isAxiosError: (value: unknown) => Boolean((value as { isAxiosError?: boolean })?.isAxiosError),
  };

  return {
    __esModule: true,
    default: mockedAxios,
    ...mockedAxios,
  };
});

import axios from 'axios';
import { AppsFlyerAttributionProvider } from '../../../modules/adPulse/mobileAttribution/providers/appsflyer';
import {
  AttributionProviderConfigurationError,
  AttributionProviderReconnectRequiredError,
} from '../../../modules/adPulse/mobileAttribution/providers';

const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('AppsFlyerAttributionProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('validates and normalizes connection input before it is stored', () => {
    const provider = new AppsFlyerAttributionProvider();

    expect(provider.parseConnectionInput({
      apiToken: ' api-token-1 ',
      webhookSecret: ' ',
      accountName: ' AppsFlyer Prod ',
      externalAccountId: ' external-account-1 ',
      metadata: { region: 'eu' },
      apps: [
        {
          externalAppId: ' ios-app ',
          name: ' iOS App ',
          appPlatform: 'ios',
          bundleId: ' com.brand.ios ',
          currency: ' usd ',
          isSelected: 'no',
        },
      ],
    })).toEqual({
      apiToken: 'api-token-1',
      webhookSecret: null,
      accountName: 'AppsFlyer Prod',
      externalAccountId: 'external-account-1',
      metadata: { region: 'eu' },
      apps: [
        {
          externalAppId: 'ios-app',
          name: 'iOS App',
          appPlatform: 'ios',
          bundleId: 'com.brand.ios',
          appStoreId: null,
          timezone: null,
          currency: 'USD',
          isSelected: false,
          metadata: null,
        },
      ],
    });

    expect(() => provider.parseConnectionInput({
      apiToken: 'api-token-1',
      apps: [{ externalAppId: 'app-1', name: 'App 1', appPlatform: 'windows' }],
    })).toThrow(AttributionProviderConfigurationError);
  });

  it('routes webhook events to matching apps and normalizes purchase, subscription, and deep-link data', async () => {
    const provider = new AppsFlyerAttributionProvider();

    const result = await provider.parseWebhookPayload({
      account: {
        id: 'account-1',
        userId: 'user-1',
        provider: 'appsflyer',
        status: 'CONNECTED',
        externalAccountId: null,
        accountName: 'AppsFlyer',
        apiToken: 'api-token-1',
        webhookSecret: 'webhook-secret',
        metadata: null,
      },
      apps: [
        {
          id: 'app-ios',
          userId: 'user-1',
          providerAccountId: 'account-1',
          provider: 'appsflyer',
          externalAppId: 'ios-app',
          name: 'iOS App',
          appPlatform: 'ios',
          bundleId: 'com.brand.ios',
          appStoreId: null,
          timezone: 'UTC',
          currency: 'USD',
          isSelected: true,
          metadata: null,
        },
        {
          id: 'app-android',
          userId: 'user-1',
          providerAccountId: 'account-1',
          provider: 'appsflyer',
          externalAppId: 'android-app',
          name: 'Android App',
          appPlatform: 'android',
          bundleId: 'com.brand.android',
          appStoreId: null,
          timezone: 'UTC',
          currency: 'USD',
          isSelected: true,
          metadata: null,
        },
      ],
    }, {
      events: [
        'not-an-event',
        { app_id: 'ios-app', event_time: 'not-a-date' },
        {
          bundle_id: 'com.brand.ios',
          event_time: '2026-04-11T10:00:00.000Z',
          event_name: 'trial_started',
          media_source: 'Facebook Ads',
          campaign: 'Trial Launch',
          is_retargeting: 'yes',
          country_code: 'us',
          deep_link_value: 'brand://trial',
        },
        {
          app_id: 'android-app',
          event_time: '2026-04-11T11:00:00.000Z',
          event_name: 'af_purchase',
          event_revenue: '1,234.56',
          event_revenue_currency: 'eur',
          event_id: 'event-2',
          is_skan: 1,
          platform: 'Android',
          deeplink_url: 'brand://checkout',
          one_link_id: 'one-link-1',
        },
        {
          app_id: 'unknown-app',
          event_time: '2026-04-11T12:00:00.000Z',
          event_name: 'af_purchase',
          event_revenue: 10,
        },
      ],
    });

    expect(result.events).toHaveLength(2);
    expect(result.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        appExternalId: 'ios-app',
        eventType: 'subscribe',
        eventName: 'trial_started',
        occurredAt: new Date('2026-04-11T10:00:00.000Z'),
        attributionType: 'retargeting',
        countryCode: 'US',
        deepLinkUrl: 'brand://trial',
      }),
      expect.objectContaining({
        appExternalId: 'android-app',
        eventType: 'purchase',
        eventName: 'af_purchase',
        revenue: 1234.56,
        currency: 'EUR',
        appPlatform: 'android',
        attributionType: 'skan',
        externalEventId: 'event-2',
      }),
    ]));
    expect(result.links).toEqual(expect.arrayContaining([
      expect.objectContaining({
        appExternalId: 'ios-app',
        externalLinkId: 'url:brand://trial',
        url: 'brand://trial',
        linkType: 'deep_link',
      }),
      expect.objectContaining({
        appExternalId: 'android-app',
        externalLinkId: 'one-link-1',
        url: 'brand://checkout',
        linkType: 'one_link',
      }),
    ]));
  });

  it('normalizes pull data into generic attribution events and cohorts', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        data: 'install_time,media_source,campaign,campaign_id,appsflyer_id,customer_user_id,country_code\n2026-04-10 10:00:00,Facebook Ads,Scale,cmp-1,af-1,user-1,US',
      } as any)
      .mockResolvedValueOnce({
        data: [
          {
            event_time: '2026-04-10T12:00:00.000Z',
            event_name: 'af_purchase',
            event_revenue: '42',
            event_revenue_currency: 'usd',
            media_source: 'Facebook Ads',
            campaign: 'Scale',
            campaign_id: 'cmp-1',
            appsflyer_id: 'af-1',
            customer_user_id: 'user-1',
            deep_link_url: 'myapp://offer',
            one_link_id: 'one-link-1',
          },
        ],
      } as any)
      .mockResolvedValueOnce({ data: [] } as any)
      .mockResolvedValueOnce({ data: [] } as any)
      .mockResolvedValueOnce({
        data: [
          {
            cohort_date: '2026-04-10',
            retention_day: 1,
            media_source: 'Facebook Ads',
            campaign: 'Scale',
            campaign_id: 'cmp-1',
            installs: 10,
            purchasers: 2,
            revenue: 84,
            retention_rate: 0.4,
            ltv: 8.4,
          },
        ],
      } as any);

    const provider = new AppsFlyerAttributionProvider();
    const result = await provider.sync({
      account: {
        id: 'account-1',
        userId: 'user-1',
        provider: 'appsflyer',
        status: 'CONNECTED',
        externalAccountId: null,
        accountName: 'AppsFlyer',
        apiToken: 'api-token-1',
        webhookSecret: 'webhook-secret',
        metadata: null,
      },
      apps: [{
        id: 'app-1',
        userId: 'user-1',
        providerAccountId: 'account-1',
        provider: 'appsflyer',
        externalAppId: 'pulse-ios',
        name: 'Pulse iOS',
        appPlatform: 'ios',
        bundleId: 'com.adpulse.ios',
        appStoreId: null,
        timezone: 'UTC',
        currency: 'USD',
        isSelected: true,
        metadata: null,
      }],
    }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      pullEvents: true,
      pullCohorts: true,
      pullLinks: false,
    });

    expect(result.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        appExternalId: 'pulse-ios',
        eventType: 'install',
        mediaSource: 'Facebook Ads',
        campaignId: 'cmp-1',
        attributionType: 'non_organic',
      }),
      expect.objectContaining({
        eventType: 'purchase',
        revenue: 42,
        currency: 'USD',
        externalLinkId: 'one-link-1',
      }),
    ]));
    expect(result.cohorts).toEqual([
      expect.objectContaining({
        appExternalId: 'pulse-ios',
        retentionDay: 1,
        installs: 10,
        purchasers: 2,
        revenue: 84,
      }),
    ]);
    expect(result.links).toEqual([
      expect.objectContaining({
        externalLinkId: 'one-link-1',
        url: 'myapp://offer',
      }),
    ]);
    expect(mockedAxios.get).toHaveBeenCalledTimes(5);
  });

  it('normalizes webhook payloads with a single configured app', async () => {
    const provider = new AppsFlyerAttributionProvider();
    const result = await provider.parseWebhookPayload({
      account: {
        id: 'account-1',
        userId: 'user-1',
        provider: 'appsflyer',
        status: 'CONNECTED',
        externalAccountId: null,
        accountName: 'AppsFlyer',
        apiToken: 'api-token-1',
        webhookSecret: 'webhook-secret',
        metadata: null,
      },
      apps: [{
        id: 'app-1',
        userId: 'user-1',
        providerAccountId: 'account-1',
        provider: 'appsflyer',
        externalAppId: 'pulse-android',
        name: 'Pulse Android',
        appPlatform: 'android',
        bundleId: 'com.adpulse.android',
        appStoreId: null,
        timezone: 'UTC',
        currency: 'USD',
        isSelected: true,
        metadata: null,
      }],
    }, {
      event_time: '2026-04-11T10:00:00.000Z',
      event_type: 'install',
      media_source: 'organic',
      appsflyer_id: 'af-2',
      customer_user_id: 'user-2',
    });

    expect(result.events).toEqual([
      expect.objectContaining({
        appExternalId: 'pulse-android',
        ingestionSource: 'push_api',
        eventType: 'install',
        attributionType: 'organic',
      }),
    ]);
  });

  it('marks 401 responses as reconnect-required errors', async () => {
    mockedAxios.get.mockRejectedValue({
      isAxiosError: true,
      response: { status: 401 },
    });

    const provider = new AppsFlyerAttributionProvider();

    await expect(provider.sync({
      account: {
        id: 'account-1',
        userId: 'user-1',
        provider: 'appsflyer',
        status: 'CONNECTED',
        externalAccountId: null,
        accountName: 'AppsFlyer',
        apiToken: 'api-token-1',
        webhookSecret: 'webhook-secret',
        metadata: null,
      },
      apps: [{
        id: 'app-1',
        userId: 'user-1',
        providerAccountId: 'account-1',
        provider: 'appsflyer',
        externalAppId: 'pulse-ios',
        name: 'Pulse iOS',
        appPlatform: 'ios',
        bundleId: 'com.adpulse.ios',
        appStoreId: null,
        timezone: 'UTC',
        currency: 'USD',
        isSelected: true,
        metadata: null,
      }],
    }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      pullEvents: true,
      pullCohorts: false,
      pullLinks: false,
    })).rejects.toBeInstanceOf(AttributionProviderReconnectRequiredError);
  });
});
