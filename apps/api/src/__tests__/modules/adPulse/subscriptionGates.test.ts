jest.mock('../../../middleware/auth', () => ({
  authenticate: jest.fn((_req: any, _res: any, next: any) => next()),
  requireStaffAccess: jest.fn((_req: any, _res: any, next: any) => next()),
}));

jest.mock('../../../middleware/errorHandler', () => ({
  ...jest.requireActual('../../../middleware/errorHandler'),
  asyncHandler: jest.fn((handler: any) => handler),
}));

jest.mock('../../../middleware/validation', () => ({
  validate: jest.fn(() => (_req: any, _res: any, next: any) => next()),
  adPulseSchemas: new Proxy({}, { get: () => ({}) }),
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  requireActiveSubscription: jest.fn((_req: any, _res: any, next: any) => next()),
  requireAccessTo: jest.fn((purpose: string, provider?: string) => (
    Object.assign((_req: any, _res: any, next: any) => next(), { access: [purpose, provider].filter(Boolean).join(':') }))),
}));

const controllerHandlerNames = [
  'createChangeMarker',
  'completeIntegration',
  'connectTelegram',
  'deleteChangeMarker',
  'disconnectIntegration',
  'exportReportCsv',
  'getAttributionAnalytics',
  'getAudienceGrowthVsSpend',
  'getReportHourly',
  'getReportSummary',
  'getReportDistribution',
  'getReportConversionBreakdown',
  'getReportBreakdown',
  'getBilling',
  'getCoreFunnelDashboard',
  'getDashboard',
  'getDomainRatingReport',
  'getInsights',
  'getIntegrations',
  'listChangeMarkerCampaigns',
  'getLatestReport',
  'getReportTrend',
  'getReportRun',
  'getReportAdStatus',
  'getReportConfig',
  'listReportRuns',
  'listChangeMarkers',
  'previewReport',
  'resendLatestReport',
  'runScheduler',
  'selectIntegrationAccounts',
  'sendReportNow',
  'startIntegration',
  'syncIntegrationAccounts',
  'telegramWebhook',
  'testTelegram',
  'updateChangeMarker',
  'updateReportConfig',
  'updateTelegram',
];

jest.mock('../../../modules/adPulse/controller', () => Object.fromEntries(
  controllerHandlerNames.map((name) => [name, jest.fn()]),
));

jest.mock('../../../modules/adPulse/socialAudience/metaAudienceController', () => ({
  completeFacebookPagesAuth: jest.fn(),
  completeInstagramAuth: jest.fn(),
  disconnectFacebookPages: jest.fn(),
  disconnectInstagram: jest.fn(),
  facebookPagesAuthCallback: jest.fn(),
  getAudienceConnectionsOverview: jest.fn(),
  getFacebookPagesStatus: jest.fn(),
  getInstagramStatus: jest.fn(),
  instagramAuthCallback: jest.fn(),
  listFacebookPages: jest.fn(),
  listInstagramAccounts: jest.fn(),
  selectFacebookPages: jest.fn(),
  selectInstagramAccounts: jest.fn(),
  startFacebookPagesAuth: jest.fn(),
  startInstagramAuth: jest.fn(),
  syncFacebookPages: jest.fn(),
  syncInstagram: jest.fn(),
}));

jest.mock('../../../modules/adPulse/organicSocial/organicSocialController', () => ({
  completeOrganicSocialAuth: jest.fn(),
  disconnectOrganicSocialProvider: jest.fn(),
  getOrganicSocialConnectionsOverview: jest.fn(),
  getOrganicSocialReport: jest.fn(),
  organicSocialAuthCallback: jest.fn(),
  startOrganicSocialAuth: jest.fn(),
  syncOrganicSocialProvider: jest.fn(),
}));

jest.mock('../../../modules/adPulse/telegram/telegramTrackingController', () => ({
  connectTelegramChannel: jest.fn(),
  createTelegramTrackedLink: jest.fn(),
  getTelegramTrackingReport: jest.fn(),
  getTelegramTrackingSettings: jest.fn(),
  listTelegramTrackedLinks: jest.fn(),
  updateTelegramTrackingSettings: jest.fn(),
  updateTelegramTrackedLink: jest.fn(),
}));

jest.mock('../../../modules/adPulse/smartLinks/smartLinkPagesController', () => ({
  archiveSmartLinkPage: jest.fn(),
  consumePublicTrackingToken: jest.fn(),
  createSmartLinkPage: jest.fn(),
  duplicateSmartLinkPage: jest.fn(),
  getCurrentSmartLinkPageExperiment: jest.fn(),
  getSmartLinkPage: jest.fn(),
  getSmartLinkPageAnalytics: jest.fn(),
  getSmartLinkPageEvents: jest.fn(),
  getSmartLinkPageInsights: jest.fn(),
  listSmartLinkPageTemplates: jest.fn(),
  listSmartLinkPages: jest.fn(),
  recordPublicSmartLinkPageEvent: jest.fn(),
  renderPublicSmartLinkPage: jest.fn(),
  saveSmartLinkPage: jest.fn(),
}));

jest.mock('../../../modules/adPulse/telegram/telegramCustomerBotSenderController', () => ({
  disconnectTelegramCustomerBotSender: jest.fn(),
  getTelegramCustomerBotSenderSettings: jest.fn(),
  testTelegramCustomerBotSender: jest.fn(),
  updateTelegramCustomerBotSenderSettings: jest.fn(),
}));

jest.mock('../../../modules/adPulse/socialAudience/slackAudienceController', () => ({
  completeSlackAuth: jest.fn(),
  createSlackTrackedLink: jest.fn(),
  disconnectSlack: jest.fn(),
  selectSlackChannels: jest.fn(),
  slackAuthCallback: jest.fn(),
  slackEventsWebhook: jest.fn(),
  startSlackAuth: jest.fn(),
  syncSlackChannels: jest.fn(),
}));

jest.mock('../../../modules/adPulse/socialAudience/discordAudienceController', () => ({
  completeDiscordAuth: jest.fn(),
  createDiscordTrackedLink: jest.fn(),
  disconnectDiscord: jest.fn(),
  discordAuthCallback: jest.fn(),
  discordEventsWebhook: jest.fn(),
  selectDiscordServers: jest.fn(),
  startDiscordAuth: jest.fn(),
  syncDiscordServers: jest.fn(),
}));

jest.mock('../../../modules/adPulse/events/ingestionController', () => ({
  ingestEvents: jest.fn(),
  ingestFirstPartyPurchase: jest.fn(),
}));

jest.mock('../../../modules/adPulse/events/ingestionAuth', () => ({
  requireAdPulseIngestionAuthorized: jest.fn((_req: any, _res: any, next: any) => next()),
}));

jest.mock('../../../modules/adPulse/payments/paymentController', () => ({
  appleIapPaymentsWebhook: jest.fn(),
  completeShopifyPayments: jest.fn(),
  connectAppleIapPayments: jest.fn(),
  connectGooglePlayPayments: jest.fn(),
  connectPaddlePayments: jest.fn(),
  connectStripePayments: jest.fn(),
  connectWayForPayPayments: jest.fn(),
  disconnectAppleIapPayments: jest.fn(),
  disconnectGooglePlayPayments: jest.fn(),
  disconnectPaddlePayments: jest.fn(),
  disconnectShopifyPayments: jest.fn(),
  disconnectStripePayments: jest.fn(),
  disconnectWayForPayPayments: jest.fn(),
  getPaymentConnectionsOverview: jest.fn(),
  getPaymentsReport: jest.fn(),
  getPaymentsReportCsv: jest.fn(),
  googlePlayPaymentsWebhook: jest.fn(),
  paddlePaymentsWebhook: jest.fn(),
  shopifyComplianceWebhook: jest.fn(),
  shopifyPaymentsWebhook: jest.fn(),
  startShopifyPayments: jest.fn(),
  stripePaymentsWebhook: jest.fn(),
  syncShopifyPayments: jest.fn(),
  syncPaddlePayments: jest.fn(),
  syncStripePayments: jest.fn(),
  syncWayForPayPayments: jest.fn(),
}));

jest.mock('../../../modules/adPulse/mobileAttribution/controller', () => ({
  connectAttributionProvider: jest.fn(),
  disconnectAttributionProvider: jest.fn(),
  getAttributionConnectionsOverview: jest.fn(),
  getMobileAttributionCohorts: jest.fn(),
  getMobileAttributionReport: jest.fn(),
  handleAttributionWebhook: jest.fn(),
  syncAttributionProvider: jest.fn(),
}));

import adPulseRoutes from '../../../modules/adPulse/routes';
import { requireWorkspaceHeader, requireWorkspaceOwner, requireWorkspaceWrite } from '../../../middleware/workspace';
import { requireActiveSubscription } from '../../../modules/adPulse/workspace/subscriptionAccess';

type RouteCase = [method: string, path: string];

const mutatingMethods = new Set(['delete', 'patch', 'post', 'put']);

const freePaymentIntegrationRoutes: RouteCase[] = [
  ['get', '/integrations/payments/overview'],
];

const paidPaymentIntegrationRoutes: RouteCase[] = [
  ['post', '/integrations/payments/stripe/connect'],
  ['post', '/integrations/payments/stripe/sync'],
  ['post', '/integrations/payments/stripe/disconnect'],
  ['post', '/integrations/payments/apple-iap/connect'],
  ['post', '/integrations/payments/apple-iap/disconnect'],
  ['post', '/integrations/payments/google-play/connect'],
  ['post', '/integrations/payments/google-play/disconnect'],
  ['post', '/integrations/payments/wayforpay/connect'],
  ['post', '/integrations/payments/wayforpay/sync'],
  ['post', '/integrations/payments/wayforpay/disconnect'],
  ['post', '/integrations/payments/shopify/start'],
  ['post', '/integrations/payments/shopify/complete'],
  ['post', '/integrations/payments/shopify/sync'],
  ['post', '/integrations/payments/shopify/disconnect'],
  ['post', '/integrations/payments/paddle/connect'],
  ['post', '/integrations/payments/paddle/sync'],
  ['post', '/integrations/payments/paddle/disconnect'],
];

const readOnlyReportDataRoutes: RouteCase[] = [
  ['post', '/reports/trend'],
  ['post', '/reports/hourly'],
  ['post', '/reports/summary'],
  ['post', '/reports/distribution'],
  ['post', '/reports/conversion-breakdown'],
  ['post', '/reports/breakdown'],
];

const readOnlyPostRouteKeys = new Set(readOnlyReportDataRoutes.map(routeKey));

function routeKey([method, path]: RouteCase) {
  return `${method} ${path}`;
}

function authenticatedMutatingRoutes(): RouteCase[] {
  const headerGateIndex = (adPulseRoutes as any).stack.findIndex((entry: any) => !entry.route && entry.handle === requireWorkspaceHeader);
  if (headerGateIndex === -1) {
    throw new Error('AdPulse workspace header gate is missing');
  }

  return (adPulseRoutes as any).stack
    .slice(headerGateIndex + 1)
    .filter((entry: any) => typeof entry.route?.path === 'string')
    .flatMap((entry: any) => Object.keys(entry.route.methods)
      .filter((method) => mutatingMethods.has(method))
      .map((method) => [method, entry.route.path] as RouteCase))
    .filter((route) => !readOnlyPostRouteKeys.has(routeKey(route)));
}

function routeLayer(method: string, path: string) {
  const layer = (adPulseRoutes as any).stack.find((entry: any) => entry.route?.path === path && entry.route.methods[method]);
  expect(layer).toBeDefined();
  return layer;
}

/** `use` for full access, the purpose and provider of a narrower check, or null for a route that is always open. */
function routeAccess(method: string, path: string): string | null {
  const handles = routeLayer(method, path).route.stack.map((entry: any) => entry.handle);
  return handles.includes(requireActiveSubscription) ? 'use' : handles.find((handle: any) => handle.access)?.access ?? null;
}

function routeHasWorkspaceWriteGate(method: string, path: string) {
  const layer = routeLayer(method, path);
  // The owner check is the stricter one.
  return Boolean(layer?.route?.stack?.some((entry: any) => [requireWorkspaceWrite, requireWorkspaceOwner].includes(entry.handle)));
}

function routerHasWorkspaceHeaderGate() {
  return (adPulseRoutes as any).stack.some((entry: any) => !entry.route && entry.handle === requireWorkspaceHeader);
}

describe('AdPulse access gates', () => {
  it('requires an explicit active workspace selection for authenticated app routes', () => {
    expect(routerHasWorkspaceHeaderGate()).toBe(true);
  });

  it('classifies every payment integration route for subscription coverage', () => {
    const classifiedRoutes = [...freePaymentIntegrationRoutes, ...paidPaymentIntegrationRoutes]
      .map(routeKey)
      .sort();
    const actualRoutes = (adPulseRoutes as any).stack
      .filter((entry: any) => typeof entry.route?.path === 'string' && entry.route.path.startsWith('/integrations/payments/'))
      .flatMap((entry: any) => Object.keys(entry.route.methods).map((method) => routeKey([method, entry.route.path])))
      .sort();

    expect(actualRoutes).toEqual(classifiedRoutes);
  });

  it.each([
    ['get', '/dashboard/core-funnel'],
    ['get', '/smart-pages/templates'],
    ['get', '/tracking-profiles'],
    ['post', '/tracking-profiles'],
    ['get', '/tracking-profiles/:profileId'],
    ['patch', '/tracking-profiles/:profileId'],
    ['delete', '/tracking-profiles/:profileId'],
    ['post', '/tracking-profiles/:profileId/providers'],
    ['patch', '/tracking-provider-configs/:providerConfigId'],
    ['delete', '/tracking-provider-configs/:providerConfigId'],
    ['get', '/smart-pages'],
    ['post', '/smart-pages'],
    ['get', '/smart-pages/:pageId'],
    ['put', '/smart-pages/:pageId'],
    ['post', '/smart-pages/:pageId/duplicate'],
    ['delete', '/smart-pages/:pageId'],
    ['get', '/smart-pages/:pageId/analytics'],
    ['get', '/smart-pages/:pageId/events'],
    ['get', '/smart-pages/:pageId/insights'],
    ['get', '/smart-pages/:pageId/experiments/current'],
    ['get', '/changes'],
    ['get', '/changes/campaigns'],
    ['post', '/changes'],
    ['patch', '/changes/:markerId'],
    ['delete', '/changes/:markerId'],
    ['get', '/insights'],
    ['get', '/integrations/messaging/overview'],
    ['get', '/integrations/organic-social/overview'],
    ['post', '/integrations/organic-social/:provider/start'],
    ['post', '/integrations/organic-social/:provider/token'],
    ['post', '/integrations/organic-social/:provider/sync'],
    ['post', '/integrations/meta-messaging/start'],
    ['post', '/integrations/meta-messaging/token'],
    ['get', '/integrations/meta-messaging/available'],
    ['post', '/integrations/meta-messaging/select'],
    ['post', '/integrations/meta-messaging/manual-connect'],
    ['post', '/integrations/whatsapp-messaging/start'],
    ['post', '/integrations/whatsapp-messaging/token'],
    ['get', '/integrations/whatsapp-messaging/available'],
    ['post', '/integrations/whatsapp-messaging/select'],
    ['post', '/integrations/whatsapp-messaging/manual-connect'],
    ['get', '/integrations/attribution/overview'],
    ['post', '/integrations/attribution/:provider/connect'],
    ['post', '/integrations/attribution/:provider/sync'],
    ['post', '/telegram/connect'],
    ['patch', '/telegram'],
    ['post', '/telegram/test'],
    ['get', '/conversations/summary'],
    ['get', '/conversations/events'],
    ['get', '/conversations/timeline'],
    ['get', '/reports/config'],
    ['put', '/reports/config'],
    ['get', '/reports/telegram'],
    ['post', '/reports/preview'],
    ['post', '/reports/send-now'],
    ['post', '/reports/resend-last'],
    ['get', '/reporting/audience-growth-vs-spend'],
    ['get', '/reporting/organic-social'],
    ['get', '/reporting/mobile-attribution'],
    ['get', '/reporting/mobile-attribution/cohorts'],
    ['post', '/integrations/slack/start'],
    ['post', '/integrations/slack/token'],
    ['post', '/integrations/slack/select'],
    ['post', '/integrations/slack/sync'],
    ['post', '/integrations/slack/tracked-link'],
    ['post', '/integrations/discord/start'],
    ['post', '/integrations/discord/token'],
    ['post', '/integrations/discord/select'],
    ['post', '/integrations/discord/sync'],
    ['post', '/integrations/discord/tracked-link'],
    ['post', '/integrations/youtube/start'],
    ['post', '/integrations/youtube/token'],
    ['post', '/integrations/youtube/select'],
    ['post', '/integrations/youtube/sync'],
    ['patch', '/telegram/settings'],
    ['patch', '/telegram/customer-bot-sender'],
    ['post', '/telegram/customer-bot-sender/test'],
    ['post', '/telegram/channels'],
    ['post', '/telegram/links'],
    ['patch', '/telegram/links/:linkId'],
    ['post', '/integrations/payments/apple-iap/connect'],
    ['post', '/integrations/payments/google-play/connect'],
    ...readOnlyReportDataRoutes,
  ])('requires full access for %s %s', (method, path) => {
    expect(routeAccess(method, path)).toBe('use');
  });

  it.each([
    ...['start', 'token', 'select', 'sync'].flatMap((step) => [
      ['post', `/integrations/instagram/${step}`, 'connect:instagram'], ['post', `/integrations/facebook-pages/${step}`, 'connect:facebook_page'],
    ]),
    ['get', '/integrations/instagram/available', 'connect:instagram'],
    ['get', '/integrations/facebook-pages/available', 'connect:facebook_page'],
    ...['stripe', 'paddle', 'wayforpay'].flatMap((provider) => ['connect', 'sync'].map((step) => (
      ['post', `/integrations/payments/${provider}/${step}`, `connect:${provider}`]))),
    ...['start', 'complete', 'sync'].map((step) => ['post', `/integrations/payments/shopify/${step}`, 'connect:shopify']),
    ...['connect/start', 'connect/callback', 'accounts/sync', 'accounts/select'].map((step) => ['post', `/integrations/:platform/${step}`, 'connect']),
  ] as Array<[string, string, string]>)('asks for the right to connect on %s %s, after the right to write', (method, path, access) => {
    expect(routeAccess(method, path)).toBe(access);
    const handles = routeLayer(method, path).route.stack.map((entry: any) => entry.handle);
    expect(handles.indexOf(requireWorkspaceWrite)).toBeLessThan(handles.findIndex((handle: any) => handle.access));
  });

  it.each([
    ['get', '/reports/runs'], ['get', '/reports/latest'], ['get', '/reports/:runId'], ['get', '/reports/:runId/export.csv'],
    ['get', '/reporting/payments'], ['get', '/reporting/payments/export.csv'],
  ])('asks only for the right to read stored data on %s %s', (method, path) => {
    expect(routeAccess(method, path)).toBe('read');
  });

  it('never needs access to disconnect', () => {
    const disconnects = authenticatedMutatingRoutes().filter(([, path]) => path.endsWith('/disconnect'));
    expect(disconnects.length).toBeGreaterThan(10);
    expect(disconnects.filter(([method, path]) => routeAccess(method, path) !== null)).toEqual([]);
  });

  it('leaves disconnecting to the owner, also when an edition lets others write', () => {
    const open = authenticatedMutatingRoutes().filter(([method, path]) => path.endsWith('/disconnect')
      && !routeLayer(method, path).route.stack.some((entry: any) => entry.handle === requireWorkspaceOwner));
    expect(open).toEqual([]);
  });

  it.each([
    ['get', '/dashboard'],
    ['get', '/integrations'],
    ['get', '/integrations/audience/overview'],
    ...freePaymentIntegrationRoutes,
    ['get', '/integrations/instagram/status'],
    ['get', '/integrations/facebook-pages/status'],
    ['get', '/telegram/settings'],
    ['get', '/telegram/customer-bot-sender'],
    ['get', '/telegram/links'],
  ])('shows the connection state without access on %s %s', (method, path) => {
    expect(routeAccess(method, path)).toBeNull();
  });

  it.each([
    ['post', '/changes'],
    ['patch', '/changes/:markerId'],
    ['delete', '/changes/:markerId'],
    ['get', '/integrations/meta-messaging/available'],
    ['get', '/integrations/whatsapp-messaging/available'],
    ['post', '/integrations/organic-social/:provider/start'],
    ['post', '/integrations/organic-social/:provider/token'],
    ['post', '/integrations/organic-social/:provider/sync'],
    ['post', '/integrations/organic-social/:provider/disconnect'],
    ...paidPaymentIntegrationRoutes,
    ['get', '/integrations/instagram/available'],
    ['get', '/integrations/facebook-pages/available'],
    ['post', '/integrations/instagram/start'],
    ['post', '/integrations/instagram/token'],
    ['post', '/integrations/instagram/select'],
    ['post', '/integrations/instagram/sync'],
    ['post', '/integrations/instagram/disconnect'],
    ['post', '/integrations/facebook-pages/start'],
    ['post', '/integrations/facebook-pages/token'],
    ['post', '/integrations/facebook-pages/select'],
    ['post', '/integrations/facebook-pages/sync'],
    ['post', '/integrations/facebook-pages/disconnect'],
    ['post', '/integrations/slack/start'],
    ['post', '/integrations/slack/token'],
    ['post', '/integrations/slack/select'],
    ['post', '/integrations/slack/sync'],
    ['post', '/integrations/slack/disconnect'],
    ['post', '/integrations/slack/tracked-link'],
    ['post', '/integrations/discord/start'],
    ['post', '/integrations/discord/token'],
    ['post', '/integrations/discord/select'],
    ['post', '/integrations/discord/sync'],
    ['post', '/integrations/discord/disconnect'],
    ['post', '/integrations/discord/tracked-link'],
    ['post', '/integrations/youtube/start'],
    ['post', '/integrations/youtube/token'],
    ['post', '/integrations/youtube/select'],
    ['post', '/integrations/youtube/sync'],
    ['post', '/integrations/youtube/disconnect'],
    ['put', '/reports/config'],
    ['post', '/reports/preview'],
    ['post', '/reports/send-now'],
    ['post', '/reports/resend-last'],
    ['patch', '/telegram/settings'],
    ['patch', '/telegram/customer-bot-sender'],
    ['post', '/telegram/customer-bot-sender/test'],
    ['post', '/telegram/customer-bot-sender/disconnect'],
    ['post', '/telegram/channels'],
    ['post', '/telegram/links'],
    ['patch', '/telegram/links/:linkId'],
    ['post', '/scheduler/run'],
  ])('requires workspace write access for %s %s', (method, path) => {
    expect(routeHasWorkspaceWriteGate(method, path)).toBe(true);
  });

  it('requires workspace write access for every authenticated mutating route', () => {
    const routesMissingWriteGate = authenticatedMutatingRoutes()
      .filter(([method, path]) => !routeHasWorkspaceWriteGate(method, path))
      .map(routeKey);

    expect(routesMissingWriteGate).toEqual([]);
  });

  it.each([
    ['get', '/dashboard'],
    ['get', '/integrations/payments/overview'],
    ['get', '/reports/runs'],
    ['get', '/reports/latest'],
    ...readOnlyReportDataRoutes,
  ])('allows read-only workspace access for %s %s', (method, path) => {
    expect(routeHasWorkspaceWriteGate(method, path)).toBe(false);
  });
});
