import express from 'express';
import { asyncHandler } from '../../middleware/errorHandler';
import { authenticate, requireStaffAccess } from '../../middleware/auth';
import { requireWorkspaceHeader, resolveWorkspace, requireWorkspaceWrite } from '../../middleware/workspace';
import { adPulseSchemas, validate } from '../../middleware/validation';
import { requireActiveSubscription } from './workspace/subscriptionAccess';
import {
  createChangeMarker,
  completeIntegration,
  connectTelegram,
  deleteChangeMarker,
  disconnectIntegration,
  exportReportCsv,
  getAudienceGrowthVsSpend,
  getReportHourly,
  getReportSummary,
  getReportDistribution,
  getReportConversionBreakdown,
  getReportBreakdown,
  getCoreFunnelDashboard,
  getDashboard,
  getDomainRatingReport,
  getInsights,
  getIntegrations,
  listChangeMarkerCampaigns,
  getLatestReport,
  getReportTrend,
  getReportRun,
  getReportConfig,
  getReportAdStatus,
  listReportRuns,
  listChangeMarkers,
  previewReport,
  resendLatestReport,
  runScheduler,
  selectIntegrationAccounts,
  sendReportNow,
  startIntegration,
  syncIntegrationAccounts,
  telegramWebhook,
  testTelegram,
  updateChangeMarker,
  updateReportConfig,
  updateTelegram,
} from './controller';
import {
  completeFacebookPagesAuth,
  completeInstagramAuth,
  disconnectFacebookPages,
  disconnectInstagram,
  facebookPagesAuthCallback,
  getAudienceConnectionsOverview,
  getFacebookPagesStatus,
  getInstagramStatus,
  instagramAuthCallback,
  listFacebookPages,
  listInstagramAccounts,
  selectFacebookPages,
  selectInstagramAccounts,
  startFacebookPagesAuth,
  startInstagramAuth,
  syncFacebookPages,
  syncInstagram,
} from './socialAudience/metaAudienceController';
import {
  completeOrganicSocialAuth,
  disconnectOrganicSocialProvider,
  getOrganicSocialConnectionsOverview,
  getOrganicSocialReport,
  organicSocialAuthCallback,
  startOrganicSocialAuth,
  syncOrganicSocialProvider,
} from './organicSocial/organicSocialController';
import {
  connectTelegramChannel,
  createTelegramTrackedLink,
  getTelegramTrackingReport,
  getTelegramTrackingSettings,
  listTelegramTrackedLinks,
  updateTelegramTrackingSettings,
  updateTelegramTrackedLink,
} from './telegram/telegramTrackingController';
import {
  archiveSmartLinkPage,
  consumePublicTrackingToken,
  createSmartLinkPage,
  duplicateSmartLinkPage,
  getCurrentSmartLinkPageExperiment,
  getSmartLinkPage,
  getSmartLinkPageAnalytics,
  getSmartLinkPageEvents,
  getSmartLinkPageInsights,
  listSmartLinkPageTemplates,
  listSmartLinkPages,
  recordPublicSmartLinkPageEvent,
  renderPublicSmartLinkPage,
  saveSmartLinkPage,
} from './smartLinks/smartLinkPagesController';
import {
  createTrackingProfile,
  createTrackingProviderConfig,
  deleteTrackingProfile,
  deleteTrackingProviderConfig,
  getTrackingProfile,
  listTrackingProfiles,
  updateTrackingProfile,
  updateTrackingProviderConfig,
} from './smartLinks/smartLinkTrackingProfilesController';
import {
  disconnectTelegramCustomerBotSender,
  getTelegramCustomerBotSenderSettings,
  testTelegramCustomerBotSender,
  updateTelegramCustomerBotSenderSettings,
} from './telegram/telegramCustomerBotSenderController';
import {
  completeSlackAuth,
  createSlackTrackedLink,
  disconnectSlack,
  selectSlackChannels,
  slackAuthCallback,
  slackEventsWebhook,
  startSlackAuth,
  syncSlackChannels,
} from './socialAudience/slackAudienceController';
import {
  completeDiscordAuth,
  createDiscordTrackedLink,
  disconnectDiscord,
  discordAuthCallback,
  discordEventsWebhook,
  selectDiscordServers,
  startDiscordAuth,
  syncDiscordServers,
} from './socialAudience/discordAudienceController';
import {
  completeYouTubeAuth,
  disconnectYouTube,
  selectYouTubeChannels,
  startYouTubeAuth,
  syncYouTubeChannels,
  youtubeAuthCallback,
} from './socialAudience/youtubeAudienceController';
import { ingestEvents, ingestFirstPartyPurchase } from './events/ingestionController';
import { requireAdPulseIngestionAuthorized } from './events/ingestionAuth';
import {
  appleIapPaymentsWebhook,
  connectAppleIapPayments,
  connectGooglePlayPayments,
  connectPaddlePayments,
  completeShopifyPayments,
  disconnectPaddlePayments,
  disconnectShopifyPayments,
  connectStripePayments,
  connectWayForPayPayments,
  disconnectAppleIapPayments,
  disconnectGooglePlayPayments,
  disconnectStripePayments,
  disconnectWayForPayPayments,
  getPaymentConnectionsOverview,
  getPaymentsReport,
  getPaymentsReportCsv,
  googlePlayPaymentsWebhook,
  paddlePaymentsWebhook,
  shopifyComplianceWebhook,
  shopifyPaymentsWebhook,
  startShopifyPayments,
  stripePaymentsWebhook,
  syncShopifyPayments,
  syncPaddlePayments,
  syncStripePayments,
  syncWayForPayPayments,
} from './payments/paymentController';
import {
  connectAttributionProvider,
  disconnectAttributionProvider,
  getAttributionConnectionsOverview,
  getMobileAttributionCohorts,
  getMobileAttributionReport,
  handleAttributionWebhook,
  syncAttributionProvider,
} from './mobileAttribution/controller';
import {
  completeMetaMessagingAuth,
  completeWhatsAppMessagingAuth,
  disconnectMessagingProvider,
  getConversationSummary,
  getConversationTimeline,
  getMessagingIntegrationsOverview,
  handleMetaMessagingWebhook,
  handleWhatsAppMessagingWebhook,
  listMetaMessagingAccounts,
  listWhatsAppMessagingAccounts,
  listConversationEvents,
  manualConnectMetaMessaging,
  manualConnectWhatsAppMessaging,
  metaMessagingAuthCallback,
  selectMetaMessagingAccounts,
  selectWhatsAppMessagingAccounts,
  startMetaMessagingAuth,
  startWhatsAppMessagingAuth,
  verifyMetaMessagingWebhook,
  whatsappMessagingAuthCallback,
  verifyWhatsAppMessagingWebhook,
} from './conversations/conversationController';

const router = express.Router();

router.post('/telegram/webhook', asyncHandler(telegramWebhook));
router.post('/payments/stripe/webhook/:integrationId', asyncHandler(stripePaymentsWebhook));
router.post('/payments/apple-iap/webhook/:integrationId', asyncHandler(appleIapPaymentsWebhook));
router.post('/payments/google-play/webhook/:integrationId', asyncHandler(googlePlayPaymentsWebhook));
// Registered first, so that "compliance" is not read as an integration ID.
router.post('/payments/shopify/webhook/compliance', asyncHandler(shopifyComplianceWebhook));
router.post('/payments/shopify/webhook/:integrationId', asyncHandler(shopifyPaymentsWebhook));
router.post('/payments/paddle/webhook/:integrationId', asyncHandler(paddlePaymentsWebhook));
router.post('/integrations/slack/events', asyncHandler(slackEventsWebhook));
router.post('/integrations/discord/events', asyncHandler(discordEventsWebhook));
router.get('/integrations/meta/messaging/webhook', asyncHandler(verifyMetaMessagingWebhook));
router.post('/integrations/meta/messaging/webhook', asyncHandler(handleMetaMessagingWebhook));
router.get('/integrations/meta-messaging/webhook', asyncHandler(verifyMetaMessagingWebhook));
router.post('/integrations/meta-messaging/webhook', asyncHandler(handleMetaMessagingWebhook));
router.get('/integrations/whatsapp-messaging/webhook', asyncHandler(verifyWhatsAppMessagingWebhook));
router.post('/integrations/whatsapp-messaging/webhook', asyncHandler(handleWhatsAppMessagingWebhook));
router.post('/attribution/webhooks/:provider/:accountId', asyncHandler(handleAttributionWebhook));
router.get('/integrations/meta-messaging/callback', asyncHandler(metaMessagingAuthCallback));
router.get('/integrations/whatsapp-messaging/callback', asyncHandler(whatsappMessagingAuthCallback));
router.get('/integrations/instagram/callback', asyncHandler(instagramAuthCallback));
router.get('/integrations/facebook-pages/callback', asyncHandler(facebookPagesAuthCallback));
router.get('/integrations/organic-social/:provider/callback', asyncHandler(organicSocialAuthCallback));
router.get('/integrations/slack/callback', asyncHandler(slackAuthCallback));
router.get('/integrations/discord/callback', asyncHandler(discordAuthCallback));
router.get('/integrations/youtube/callback', asyncHandler(youtubeAuthCallback));
router.post('/ingestion/events', requireAdPulseIngestionAuthorized, validate(adPulseSchemas.ingestEvents), asyncHandler(ingestEvents));
router.post('/ingestion/purchases', requireAdPulseIngestionAuthorized, validate(adPulseSchemas.ingestFirstPartyPurchase), asyncHandler(ingestFirstPartyPurchase));
router.post('/public/pages/:pageSlug/render', validate(adPulseSchemas.renderPublicSmartLinkPage), asyncHandler(renderPublicSmartLinkPage));
router.post('/public/pages/:pageSlug/events', validate(adPulseSchemas.recordPublicSmartLinkPageEvent), asyncHandler(recordPublicSmartLinkPageEvent));
router.post('/public/tracking-tokens/consume', validate(adPulseSchemas.consumePublicTrackingToken), asyncHandler(consumePublicTrackingToken));

router.use(authenticate);
router.use(requireWorkspaceHeader);
router.use(resolveWorkspace);

router.get('/dashboard', asyncHandler(getDashboard));
router.get('/dashboard/core-funnel', requireActiveSubscription, validate(adPulseSchemas.coreFunnelQuery, 'query'), asyncHandler(getCoreFunnelDashboard));
router.get('/smart-pages/templates', requireActiveSubscription, asyncHandler(listSmartLinkPageTemplates));
router.get('/tracking-profiles', requireActiveSubscription, asyncHandler(listTrackingProfiles));
router.post('/tracking-profiles', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.createTrackingProfile), asyncHandler(createTrackingProfile));
router.get('/tracking-profiles/:profileId', requireActiveSubscription, asyncHandler(getTrackingProfile));
router.patch('/tracking-profiles/:profileId', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.updateTrackingProfile), asyncHandler(updateTrackingProfile));
router.delete('/tracking-profiles/:profileId', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(deleteTrackingProfile));
router.post('/tracking-profiles/:profileId/providers', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.createTrackingProviderConfig), asyncHandler(createTrackingProviderConfig));
router.patch('/tracking-provider-configs/:providerConfigId', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.updateTrackingProviderConfig), asyncHandler(updateTrackingProviderConfig));
router.delete('/tracking-provider-configs/:providerConfigId', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(deleteTrackingProviderConfig));
router.get('/smart-pages', requireActiveSubscription, asyncHandler(listSmartLinkPages));
router.post('/smart-pages', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.createSmartLinkPage), asyncHandler(createSmartLinkPage));
router.get('/smart-pages/:pageId', requireActiveSubscription, asyncHandler(getSmartLinkPage));
router.put('/smart-pages/:pageId', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.saveSmartLinkPage), asyncHandler(saveSmartLinkPage));
router.post('/smart-pages/:pageId/duplicate', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.duplicateSmartLinkPage), asyncHandler(duplicateSmartLinkPage));
router.delete('/smart-pages/:pageId', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.archiveSmartLinkPage), asyncHandler(archiveSmartLinkPage));
router.get('/smart-pages/:pageId/analytics', requireActiveSubscription, asyncHandler(getSmartLinkPageAnalytics));
router.get('/smart-pages/:pageId/events', requireActiveSubscription, asyncHandler(getSmartLinkPageEvents));
router.get('/smart-pages/:pageId/insights', requireActiveSubscription, asyncHandler(getSmartLinkPageInsights));
router.get('/smart-pages/:pageId/experiments/current', requireActiveSubscription, asyncHandler(getCurrentSmartLinkPageExperiment));
router.get('/changes', requireActiveSubscription, asyncHandler(listChangeMarkers));
router.get('/changes/campaigns', requireActiveSubscription, asyncHandler(listChangeMarkerCampaigns));
router.post('/changes', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.createChangeMarker), asyncHandler(createChangeMarker));
router.patch('/changes/:markerId', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.updateChangeMarker), asyncHandler(updateChangeMarker));
router.delete('/changes/:markerId', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(deleteChangeMarker));
router.get('/insights', requireActiveSubscription, validate(adPulseSchemas.insightsQuery, 'query'), asyncHandler(getInsights));
router.get('/integrations', asyncHandler(getIntegrations));
router.get('/integrations/audience/overview', asyncHandler(getAudienceConnectionsOverview));
router.get('/integrations/organic-social/overview', requireActiveSubscription, asyncHandler(getOrganicSocialConnectionsOverview));
router.get('/integrations/messaging/overview', requireActiveSubscription, asyncHandler(getMessagingIntegrationsOverview));
router.post('/integrations/meta-messaging/start', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.startMetaMessagingAuth), asyncHandler(startMetaMessagingAuth));
router.post('/integrations/meta-messaging/token', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.completeMetaMessagingAuth), asyncHandler(completeMetaMessagingAuth));
router.get('/integrations/meta-messaging/available', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.metaMessagingProviderQuery, 'query'), asyncHandler(listMetaMessagingAccounts));
router.post('/integrations/meta-messaging/select', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.selectMetaMessagingAccounts), asyncHandler(selectMetaMessagingAccounts));
router.post('/integrations/meta-messaging/manual-connect', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.manualConnectMetaMessaging), asyncHandler(manualConnectMetaMessaging));
router.post('/integrations/messaging/:provider/disconnect', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(disconnectMessagingProvider));
router.post('/integrations/whatsapp-messaging/start', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.startWhatsAppMessagingAuth), asyncHandler(startWhatsAppMessagingAuth));
router.post('/integrations/whatsapp-messaging/token', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.completeWhatsAppMessagingAuth), asyncHandler(completeWhatsAppMessagingAuth));
router.get('/integrations/whatsapp-messaging/available', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(listWhatsAppMessagingAccounts));
router.post('/integrations/whatsapp-messaging/select', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.selectWhatsAppMessagingAccounts), asyncHandler(selectWhatsAppMessagingAccounts));
router.post('/integrations/whatsapp-messaging/manual-connect', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.manualConnectWhatsAppMessaging), asyncHandler(manualConnectWhatsAppMessaging));
router.get('/integrations/payments/overview', asyncHandler(getPaymentConnectionsOverview));
router.get('/integrations/attribution/overview', requireActiveSubscription, asyncHandler(getAttributionConnectionsOverview));
router.post('/integrations/attribution/:provider/connect', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.connectAttributionProvider), asyncHandler(connectAttributionProvider));
router.post('/integrations/attribution/:provider/sync', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.syncAttributionProvider), asyncHandler(syncAttributionProvider));
router.post('/integrations/attribution/:provider/disconnect', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(disconnectAttributionProvider));
router.post('/integrations/payments/stripe/connect', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.connectStripePayments), asyncHandler(connectStripePayments));
router.post('/integrations/payments/stripe/sync', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(syncStripePayments));
router.post('/integrations/payments/stripe/disconnect', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(disconnectStripePayments));
router.post('/integrations/payments/apple-iap/connect', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.connectAppleIapPayments), asyncHandler(connectAppleIapPayments));
router.post('/integrations/payments/apple-iap/disconnect', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(disconnectAppleIapPayments));
router.post('/integrations/payments/google-play/connect', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.connectGooglePlayPayments), asyncHandler(connectGooglePlayPayments));
router.post('/integrations/payments/google-play/disconnect', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(disconnectGooglePlayPayments));
router.post('/integrations/payments/wayforpay/connect', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.connectWayForPayPayments), asyncHandler(connectWayForPayPayments));
router.post('/integrations/payments/wayforpay/sync', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(syncWayForPayPayments));
router.post('/integrations/payments/wayforpay/disconnect', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(disconnectWayForPayPayments));
router.post('/integrations/payments/shopify/start', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.startShopifyPayments), asyncHandler(startShopifyPayments));
router.post('/integrations/payments/shopify/complete', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.completeShopifyPayments), asyncHandler(completeShopifyPayments));
router.post('/integrations/payments/shopify/sync', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(syncShopifyPayments));
router.post('/integrations/payments/shopify/disconnect', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(disconnectShopifyPayments));
router.post('/integrations/payments/paddle/connect', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.connectPaddlePayments), asyncHandler(connectPaddlePayments));
router.post('/integrations/payments/paddle/sync', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(syncPaddlePayments));
router.post('/integrations/payments/paddle/disconnect', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(disconnectPaddlePayments));
router.post('/integrations/organic-social/:provider/start', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.startOrganicSocialAuth), asyncHandler(startOrganicSocialAuth));
router.post('/integrations/organic-social/:provider/token', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.completeOrganicSocialAuth), asyncHandler(completeOrganicSocialAuth));
router.post('/integrations/organic-social/:provider/sync', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.syncOrganicSocialProvider), asyncHandler(syncOrganicSocialProvider));
router.post('/integrations/organic-social/:provider/disconnect', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(disconnectOrganicSocialProvider));
router.post('/integrations/instagram/start', requireWorkspaceWrite, validate(adPulseSchemas.startAudienceSource), asyncHandler(startInstagramAuth));
router.post('/integrations/instagram/token', requireWorkspaceWrite, validate(adPulseSchemas.completeAudienceSource), asyncHandler(completeInstagramAuth));
router.get('/integrations/instagram/status', asyncHandler(getInstagramStatus));
router.get('/integrations/instagram/available', requireWorkspaceWrite, asyncHandler(listInstagramAccounts));
router.post('/integrations/instagram/select', requireWorkspaceWrite, validate(adPulseSchemas.selectAudienceSources), asyncHandler(selectInstagramAccounts));
router.post('/integrations/instagram/sync', requireWorkspaceWrite, validate(adPulseSchemas.syncAudienceSource), asyncHandler(syncInstagram));
router.post('/integrations/instagram/disconnect', requireWorkspaceWrite, asyncHandler(disconnectInstagram));
router.post('/integrations/facebook-pages/start', requireWorkspaceWrite, validate(adPulseSchemas.startAudienceSource), asyncHandler(startFacebookPagesAuth));
router.post('/integrations/facebook-pages/token', requireWorkspaceWrite, validate(adPulseSchemas.completeAudienceSource), asyncHandler(completeFacebookPagesAuth));
router.get('/integrations/facebook-pages/status', asyncHandler(getFacebookPagesStatus));
router.get('/integrations/facebook-pages/available', requireWorkspaceWrite, asyncHandler(listFacebookPages));
router.post('/integrations/facebook-pages/select', requireWorkspaceWrite, validate(adPulseSchemas.selectAudienceSources), asyncHandler(selectFacebookPages));
router.post('/integrations/facebook-pages/sync', requireWorkspaceWrite, validate(adPulseSchemas.syncAudienceSource), asyncHandler(syncFacebookPages));
router.post('/integrations/facebook-pages/disconnect', requireWorkspaceWrite, asyncHandler(disconnectFacebookPages));
router.post('/integrations/slack/start', requireWorkspaceWrite, validate(adPulseSchemas.startAudienceSource), asyncHandler(startSlackAuth));
router.post('/integrations/slack/token', requireWorkspaceWrite, validate(adPulseSchemas.completeAudienceSource), asyncHandler(completeSlackAuth));
router.post('/integrations/slack/select', requireWorkspaceWrite, validate(adPulseSchemas.selectAudienceSources), asyncHandler(selectSlackChannels));
router.post('/integrations/slack/sync', requireWorkspaceWrite, asyncHandler(syncSlackChannels));
router.post('/integrations/slack/disconnect', requireWorkspaceWrite, asyncHandler(disconnectSlack));
router.post('/integrations/slack/tracked-link', requireWorkspaceWrite, validate(adPulseSchemas.createSlackTrackedLink), asyncHandler(createSlackTrackedLink));
router.post('/integrations/discord/start', requireWorkspaceWrite, validate(adPulseSchemas.startAudienceSource), asyncHandler(startDiscordAuth));
router.post('/integrations/discord/token', requireWorkspaceWrite, validate(adPulseSchemas.completeAudienceSource), asyncHandler(completeDiscordAuth));
router.post('/integrations/discord/select', requireWorkspaceWrite, validate(adPulseSchemas.selectAudienceSources), asyncHandler(selectDiscordServers));
router.post('/integrations/discord/sync', requireWorkspaceWrite, asyncHandler(syncDiscordServers));
router.post('/integrations/discord/disconnect', requireWorkspaceWrite, asyncHandler(disconnectDiscord));
router.post('/integrations/discord/tracked-link', requireWorkspaceWrite, validate(adPulseSchemas.createDiscordTrackedLink), asyncHandler(createDiscordTrackedLink));
router.post('/integrations/youtube/start', requireWorkspaceWrite, validate(adPulseSchemas.startAudienceSource), asyncHandler(startYouTubeAuth));
router.post('/integrations/youtube/token', requireWorkspaceWrite, validate(adPulseSchemas.completeAudienceSource), asyncHandler(completeYouTubeAuth));
router.post('/integrations/youtube/select', requireWorkspaceWrite, validate(adPulseSchemas.selectAudienceSources), asyncHandler(selectYouTubeChannels));
router.post('/integrations/youtube/sync', requireWorkspaceWrite, validate(adPulseSchemas.syncAudienceSource), asyncHandler(syncYouTubeChannels));
router.post('/integrations/youtube/disconnect', requireWorkspaceWrite, asyncHandler(disconnectYouTube));
router.post('/integrations/:platform/connect/start', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.startIntegration), asyncHandler(startIntegration));
router.post('/integrations/:platform/connect/callback', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.completeIntegration), asyncHandler(completeIntegration));
router.post('/integrations/:platform/disconnect', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(disconnectIntegration));
router.post('/integrations/:platform/accounts/sync', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(syncIntegrationAccounts));
router.post('/integrations/:platform/accounts/select', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.selectAccounts), asyncHandler(selectIntegrationAccounts));

router.post('/telegram/connect', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(connectTelegram));
router.patch('/telegram', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.updateTelegram), asyncHandler(updateTelegram));
router.post('/telegram/test', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(testTelegram));
router.get('/telegram/settings', asyncHandler(getTelegramTrackingSettings));
router.patch('/telegram/settings', requireWorkspaceWrite, validate(adPulseSchemas.updateTelegramTrackingSettings), asyncHandler(updateTelegramTrackingSettings));
router.get('/telegram/customer-bot-sender', asyncHandler(getTelegramCustomerBotSenderSettings));
router.patch('/telegram/customer-bot-sender', requireWorkspaceWrite, validate(adPulseSchemas.updateTelegramCustomerBotSenderSettings), asyncHandler(updateTelegramCustomerBotSenderSettings));
router.post('/telegram/customer-bot-sender/test', requireWorkspaceWrite, asyncHandler(testTelegramCustomerBotSender));
router.post('/telegram/customer-bot-sender/disconnect', requireWorkspaceWrite, asyncHandler(disconnectTelegramCustomerBotSender));
router.post('/telegram/channels', requireWorkspaceWrite, validate(adPulseSchemas.connectTelegramChannel), asyncHandler(connectTelegramChannel));
router.get('/telegram/links', asyncHandler(listTelegramTrackedLinks));
router.post('/telegram/links', requireWorkspaceWrite, validate(adPulseSchemas.createTelegramTrackedLink), asyncHandler(createTelegramTrackedLink));
router.patch('/telegram/links/:linkId', requireWorkspaceWrite, validate(adPulseSchemas.updateTelegramTrackedLink), asyncHandler(updateTelegramTrackedLink));

router.get('/reports/status', requireActiveSubscription, asyncHandler(getReportAdStatus));
router.get('/reports/config', requireActiveSubscription, asyncHandler(getReportConfig));
router.put('/reports/config', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.updateReportConfig), asyncHandler(updateReportConfig));
router.get('/reports/runs', requireActiveSubscription, asyncHandler(listReportRuns));
router.get('/reports/latest', requireActiveSubscription, asyncHandler(getLatestReport));
router.get('/reports/telegram', requireActiveSubscription, asyncHandler(getTelegramTrackingReport));
router.get('/reports/:runId', requireActiveSubscription, asyncHandler(getReportRun));
router.post('/reports/preview', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.generateReport), asyncHandler(previewReport));
router.post('/reports/trend', requireActiveSubscription, validate(adPulseSchemas.generateReport), asyncHandler(getReportTrend));
router.post('/reports/hourly', requireActiveSubscription, validate(adPulseSchemas.generateReport), asyncHandler(getReportHourly));
router.post('/reports/summary', requireActiveSubscription, validate(adPulseSchemas.generateReport), asyncHandler(getReportSummary));
router.post('/reports/distribution', requireActiveSubscription, validate(adPulseSchemas.generateReport), asyncHandler(getReportDistribution));
router.post('/reports/conversion-breakdown', requireActiveSubscription, validate(adPulseSchemas.generateReport), asyncHandler(getReportConversionBreakdown));
router.post('/reports/breakdown', requireActiveSubscription, validate(adPulseSchemas.reportBreakdown), asyncHandler(getReportBreakdown));
router.post('/reports/send-now', requireActiveSubscription, requireWorkspaceWrite, validate(adPulseSchemas.generateReport), asyncHandler(sendReportNow));
router.post('/reports/resend-last', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(resendLatestReport));
router.get('/reports/:runId/export.csv', requireActiveSubscription, asyncHandler(exportReportCsv));
router.get('/reporting/audience-growth-vs-spend', requireActiveSubscription, validate(adPulseSchemas.audienceGrowthVsSpendQuery, 'query'), asyncHandler(getAudienceGrowthVsSpend));
router.get('/reporting/organic-social', requireActiveSubscription, validate(adPulseSchemas.organicSocialReportQuery, 'query'), asyncHandler(getOrganicSocialReport));
router.get('/reporting/domain-rating', requireActiveSubscription, validate(adPulseSchemas.domainRatingReportQuery, 'query'), asyncHandler(getDomainRatingReport));
router.get('/reporting/payments/export.csv', requireActiveSubscription, asyncHandler(getPaymentsReportCsv));
router.get('/reporting/payments', requireActiveSubscription, asyncHandler(getPaymentsReport));
router.get('/reporting/mobile-attribution', requireActiveSubscription, asyncHandler(getMobileAttributionReport));
router.get('/reporting/mobile-attribution/cohorts', requireActiveSubscription, asyncHandler(getMobileAttributionCohorts));
router.get('/conversations/summary', requireActiveSubscription, asyncHandler(getConversationSummary));
router.get('/conversations/events', requireActiveSubscription, asyncHandler(listConversationEvents));
router.get('/conversations/timeline', requireActiveSubscription, asyncHandler(getConversationTimeline));
router.post('/scheduler/run', requireWorkspaceWrite, requireStaffAccess, asyncHandler(runScheduler));

export default router;
