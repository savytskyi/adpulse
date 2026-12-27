CREATE OR REPLACE FUNCTION _adpulse_backfill_workspace(table_name text, workspace_column text, owner_column text)
RETURNS void AS $$
BEGIN
  EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS %I TEXT', table_name, workspace_column);
  EXECUTE format(
    'UPDATE %I t SET %I = (SELECT w."id" FROM "Workspace" w WHERE w."ownerUserId" = t.%I ORDER BY w."createdAt" ASC LIMIT 1) WHERE t.%I IS NULL',
    table_name,
    workspace_column,
    owner_column,
    workspace_column
  );
  EXECUTE format('ALTER TABLE %I ALTER COLUMN %I SET NOT NULL', table_name, workspace_column);
END;
$$ LANGUAGE plpgsql;

SELECT _adpulse_backfill_workspace('AttributionProviderAccount', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('AttributionApp', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('AttributionTouchpoint', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('AttributionEvent', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('AttributionCohort', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('AttributionLink', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('SocialAudienceAuthConnection', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('SocialAudienceConnection', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('SocialAudienceDailyMetric', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('MessagingConnection', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('OrganicSocialAuthConnection', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('OrganicSocialConnection', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('OrganicSocialDailyMetric', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('TelegramIntegration', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('TelegramCustomerBotSender', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('TelegramChatConnection', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('TelegramTrackedLink', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('TelegramInboundEvent', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('TelegramDailyAggregate', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('TelegramRedirectClick', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('SmartLinkPage', 'workspaceId', 'userId');
SELECT _adpulse_backfill_workspace('TrackingProfile', 'workspaceId', 'projectId');
SELECT _adpulse_backfill_workspace('TrackingProviderConfig', 'workspaceId', 'projectId');
SELECT _adpulse_backfill_workspace('SmartLinkPageEvent', 'workspaceId', 'projectId');
SELECT _adpulse_backfill_workspace('SmartLinkPageExperiment', 'workspaceId', 'projectId');
SELECT _adpulse_backfill_workspace('SmartLinkPageRoutingRule', 'workspaceId', 'projectId');
SELECT _adpulse_backfill_workspace('SmartLinkPageInsight', 'workspaceId', 'projectId');
SELECT _adpulse_backfill_workspace('Person', 'workspaceId', 'projectId');
SELECT _adpulse_backfill_workspace('PersonIdentity', 'workspaceId', 'projectId');
SELECT _adpulse_backfill_workspace('AudienceSource', 'workspaceId', 'projectId');
SELECT _adpulse_backfill_workspace('AudienceMembership', 'workspaceId', 'projectId');
SELECT _adpulse_backfill_workspace('PersonEvent', 'workspaceId', 'projectId');
SELECT _adpulse_backfill_workspace('AudienceWebhookSecret', 'workspaceId', 'projectId');
SELECT _adpulse_backfill_workspace('AudienceAuditLog', 'workspaceId', 'projectId');
SELECT _adpulse_backfill_workspace('AudiencePossibleDuplicate', 'workspaceId', 'projectId');
SELECT _adpulse_backfill_workspace('attributed_conversions', 'workspace_id', 'project_id');
SELECT _adpulse_backfill_workspace('Conversation', 'workspaceId', 'userId');

ALTER TABLE "AdPulseAttributionTouch" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
UPDATE "AdPulseAttributionTouch" t
SET "workspaceId" = (
  SELECT w."id" FROM "Workspace" w
  WHERE w."ownerUserId" = COALESCE(t."tenantId", t."userId")
  ORDER BY w."createdAt" ASC LIMIT 1
)
WHERE t."workspaceId" IS NULL;
ALTER TABLE "AdPulseAttributionTouch" ALTER COLUMN "workspaceId" SET NOT NULL;

ALTER TABLE "AdPulsePurchase" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
UPDATE "AdPulsePurchase" t
SET "workspaceId" = (
  SELECT w."id" FROM "Workspace" w
  WHERE w."ownerUserId" = COALESCE(t."tenantId", t."userId")
  ORDER BY w."createdAt" ASC LIMIT 1
)
WHERE t."workspaceId" IS NULL;
ALTER TABLE "AdPulsePurchase" ALTER COLUMN "workspaceId" SET NOT NULL;

ALTER TABLE "AdPulseEvent" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
UPDATE "AdPulseEvent" t
SET "workspaceId" = (
  SELECT w."id" FROM "Workspace" w
  WHERE w."ownerUserId" = COALESCE(t."tenantId", t."userId")
  ORDER BY w."createdAt" ASC LIMIT 1
)
WHERE t."workspaceId" IS NULL;
ALTER TABLE "AdPulseEvent" ALTER COLUMN "workspaceId" SET NOT NULL;

DROP FUNCTION _adpulse_backfill_workspace(text, text, text);

DROP INDEX IF EXISTS "AttributionProviderAccount_userId_provider_key";
DROP INDEX IF EXISTS "AttributionEvent_dedupeKey_key";
DROP INDEX IF EXISTS "AttributionCohort_dedupeKey_key";
DROP INDEX IF EXISTS "SocialAudienceAuthConnection_userId_provider_key";
DROP INDEX IF EXISTS "SocialAudienceConnection_userId_provider_externalAccountId_key";
DROP INDEX IF EXISTS "MessagingConnection_userId_provider_providerAccountId_key";
DROP INDEX IF EXISTS "MessagingConnection_provider_providerAccountId_key";
DROP INDEX IF EXISTS "SocialAudienceDailyMetric_userId_provider_externalAccountId_date_key";
DROP INDEX IF EXISTS "OrganicSocialAuthConnection_userId_provider_key";
DROP INDEX IF EXISTS "OrganicSocialConnection_userId_provider_externalAccountId_key";
DROP INDEX IF EXISTS "OrganicSocialDailyMetric_userId_provider_externalAccountId_date_key";
DROP INDEX IF EXISTS "TelegramIntegration_userId_key";
DROP INDEX IF EXISTS "TelegramCustomerBotSender_userId_key";
DROP INDEX IF EXISTS "TelegramChatConnection_userId_telegramChatId_key";
DROP INDEX IF EXISTS "TelegramInboundEvent_dedupeKey_key";
DROP INDEX IF EXISTS "TelegramDailyAggregate_userId_date_metricKey_dimensionKey_key";
DROP INDEX IF EXISTS "Person_projectId_normalizedEmail_key";
DROP INDEX IF EXISTS "Person_projectId_normalizedPhone_key";
DROP INDEX IF EXISTS "PersonIdentity_projectId_provider_providerAccountId_providerUserId_key";
DROP INDEX IF EXISTS "PersonIdentity_projectId_provider_externalId_key";
DROP INDEX IF EXISTS "AudienceSource_projectId_provider_externalSourceId_key";
DROP INDEX IF EXISTS "AudienceMembership_projectId_personId_audienceSourceId_key";
DROP INDEX IF EXISTS "PersonEvent_projectId_provider_externalEventId_key";
DROP INDEX IF EXISTS "AudienceWebhookSecret_projectId_key";
DROP INDEX IF EXISTS "AdPulseAttributionTouch_profileId_fingerprint_key";
DROP INDEX IF EXISTS "Conversation_conversationKey_key";
DROP INDEX IF EXISTS "AdPulsePurchase_provider_purchaseKind_externalId_key";
DROP INDEX IF EXISTS "AdPulseEvent_dedupeKey_key";

CREATE UNIQUE INDEX IF NOT EXISTS "AttributionProviderAccount_workspaceId_provider_key" ON "AttributionProviderAccount"("workspaceId", "provider");
CREATE INDEX IF NOT EXISTS "AttributionProviderAccount_workspaceId_status_idx" ON "AttributionProviderAccount"("workspaceId", "status");
CREATE INDEX IF NOT EXISTS "AttributionApp_workspaceId_provider_isSelected_idx" ON "AttributionApp"("workspaceId", "provider", "isSelected");
CREATE INDEX IF NOT EXISTS "AttributionTouchpoint_workspaceId_firstOccurredAt_idx" ON "AttributionTouchpoint"("workspaceId", "firstOccurredAt");
CREATE UNIQUE INDEX IF NOT EXISTS "AttributionEvent_workspaceId_dedupeKey_key" ON "AttributionEvent"("workspaceId", "dedupeKey");
CREATE INDEX IF NOT EXISTS "AttributionEvent_workspaceId_eventDate_idx" ON "AttributionEvent"("workspaceId", "eventDate");
CREATE UNIQUE INDEX IF NOT EXISTS "AttributionCohort_workspaceId_dedupeKey_key" ON "AttributionCohort"("workspaceId", "dedupeKey");
CREATE INDEX IF NOT EXISTS "AttributionCohort_workspaceId_cohortDate_idx" ON "AttributionCohort"("workspaceId", "cohortDate");
CREATE INDEX IF NOT EXISTS "AttributionLink_workspaceId_provider_idx" ON "AttributionLink"("workspaceId", "provider");

CREATE UNIQUE INDEX IF NOT EXISTS "SocialAudienceAuthConnection_workspaceId_provider_key" ON "SocialAudienceAuthConnection"("workspaceId", "provider");
CREATE UNIQUE INDEX IF NOT EXISTS "SocialAudienceConnection_workspaceId_provider_externalAccountId_key" ON "SocialAudienceConnection"("workspaceId", "provider", "externalAccountId");
CREATE INDEX IF NOT EXISTS "SocialAudienceConnection_workspaceId_provider_isSelected_idx" ON "SocialAudienceConnection"("workspaceId", "provider", "isSelected");
CREATE UNIQUE INDEX IF NOT EXISTS "MessagingConnection_workspaceId_provider_providerAccountId_key" ON "MessagingConnection"("workspaceId", "provider", "providerAccountId");
CREATE INDEX IF NOT EXISTS "MessagingConnection_workspaceId_provider_status_idx" ON "MessagingConnection"("workspaceId", "provider", "status");
CREATE UNIQUE INDEX IF NOT EXISTS "SocialAudienceDailyMetric_workspaceId_provider_externalAccountId_date_key" ON "SocialAudienceDailyMetric"("workspaceId", "provider", "externalAccountId", "date");
CREATE INDEX IF NOT EXISTS "SocialAudienceDailyMetric_workspaceId_date_idx" ON "SocialAudienceDailyMetric"("workspaceId", "date");
CREATE UNIQUE INDEX IF NOT EXISTS "OrganicSocialAuthConnection_workspaceId_provider_key" ON "OrganicSocialAuthConnection"("workspaceId", "provider");
CREATE UNIQUE INDEX IF NOT EXISTS "OrganicSocialConnection_workspaceId_provider_externalAccountId_key" ON "OrganicSocialConnection"("workspaceId", "provider", "externalAccountId");
CREATE UNIQUE INDEX IF NOT EXISTS "OrganicSocialDailyMetric_workspaceId_provider_externalAccountId_date_key" ON "OrganicSocialDailyMetric"("workspaceId", "provider", "externalAccountId", "date");

CREATE UNIQUE INDEX IF NOT EXISTS "TelegramIntegration_workspaceId_key" ON "TelegramIntegration"("workspaceId");
CREATE UNIQUE INDEX IF NOT EXISTS "TelegramCustomerBotSender_workspaceId_key" ON "TelegramCustomerBotSender"("workspaceId");
CREATE UNIQUE INDEX IF NOT EXISTS "TelegramChatConnection_workspaceId_telegramChatId_key" ON "TelegramChatConnection"("workspaceId", "telegramChatId");
CREATE UNIQUE INDEX IF NOT EXISTS "TelegramInboundEvent_workspaceId_dedupeKey_key" ON "TelegramInboundEvent"("workspaceId", "dedupeKey");
CREATE UNIQUE INDEX IF NOT EXISTS "TelegramDailyAggregate_workspaceId_date_metricKey_dimensionKey_key" ON "TelegramDailyAggregate"("workspaceId", "date", "metricKey", "dimensionKey");
CREATE INDEX IF NOT EXISTS "TelegramTrackedLink_workspaceId_telegramChatId_isActive_idx" ON "TelegramTrackedLink"("workspaceId", "telegramChatId", "isActive");
CREATE INDEX IF NOT EXISTS "TelegramRedirectClick_workspaceId_clickDate_idx" ON "TelegramRedirectClick"("workspaceId", "clickDate");

CREATE INDEX IF NOT EXISTS "SmartLinkPage_workspaceId_status_updatedAt_idx" ON "SmartLinkPage"("workspaceId", "status", "updatedAt");
CREATE INDEX IF NOT EXISTS "TrackingProfile_workspaceId_isDefault_idx" ON "TrackingProfile"("workspaceId", "isDefault");
CREATE INDEX IF NOT EXISTS "TrackingProviderConfig_workspaceId_provider_idx" ON "TrackingProviderConfig"("workspaceId", "provider");
CREATE INDEX IF NOT EXISTS "SmartLinkPageEvent_workspaceId_createdAt_idx" ON "SmartLinkPageEvent"("workspaceId", "createdAt");

CREATE UNIQUE INDEX IF NOT EXISTS "Person_workspaceId_normalizedEmail_key" ON "Person"("workspaceId", "normalizedEmail");
CREATE UNIQUE INDEX IF NOT EXISTS "Person_workspaceId_normalizedPhone_key" ON "Person"("workspaceId", "normalizedPhone");
CREATE UNIQUE INDEX IF NOT EXISTS "PersonIdentity_workspaceId_provider_providerAccountId_providerUserId_key" ON "PersonIdentity"("workspaceId", "provider", "providerAccountId", "providerUserId");
CREATE UNIQUE INDEX IF NOT EXISTS "PersonIdentity_workspaceId_provider_externalId_key" ON "PersonIdentity"("workspaceId", "provider", "externalId");
CREATE UNIQUE INDEX IF NOT EXISTS "AudienceSource_workspaceId_provider_externalSourceId_key" ON "AudienceSource"("workspaceId", "provider", "externalSourceId");
CREATE UNIQUE INDEX IF NOT EXISTS "AudienceMembership_workspaceId_personId_audienceSourceId_key" ON "AudienceMembership"("workspaceId", "personId", "audienceSourceId");
CREATE UNIQUE INDEX IF NOT EXISTS "PersonEvent_workspaceId_provider_externalEventId_key" ON "PersonEvent"("workspaceId", "provider", "externalEventId");
CREATE UNIQUE INDEX IF NOT EXISTS "AudienceWebhookSecret_workspaceId_key" ON "AudienceWebhookSecret"("workspaceId");
CREATE INDEX IF NOT EXISTS "attributed_conversions_workspace_id_conversion_time_idx" ON "attributed_conversions"("workspace_id", "conversion_time");

CREATE UNIQUE INDEX IF NOT EXISTS "AdPulseAttributionTouch_workspaceId_profileId_fingerprint_key" ON "AdPulseAttributionTouch"("workspaceId", "profileId", "fingerprint");
CREATE UNIQUE INDEX IF NOT EXISTS "Conversation_workspaceId_conversationKey_key" ON "Conversation"("workspaceId", "conversationKey");
CREATE UNIQUE INDEX IF NOT EXISTS "AdPulsePurchase_workspaceId_provider_purchaseKind_externalId_key" ON "AdPulsePurchase"("workspaceId", "provider", "purchaseKind", "externalId");
CREATE UNIQUE INDEX IF NOT EXISTS "AdPulseEvent_workspaceId_dedupeKey_key" ON "AdPulseEvent"("workspaceId", "dedupeKey");
CREATE INDEX IF NOT EXISTS "AdPulseEvent_workspaceId_occurredAt_idx" ON "AdPulseEvent"("workspaceId", "occurredAt");
