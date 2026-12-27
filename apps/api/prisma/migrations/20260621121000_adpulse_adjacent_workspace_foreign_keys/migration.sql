CREATE OR REPLACE FUNCTION _adpulse_add_workspace_fkey(table_name text, workspace_column text, constraint_name text)
RETURNS void AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = constraint_name
      AND conrelid = to_regclass(format('%I', table_name))
  ) THEN
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE',
      table_name,
      constraint_name,
      workspace_column
    );
  END IF;
END;
$$ LANGUAGE plpgsql;

SELECT _adpulse_add_workspace_fkey('AttributionProviderAccount', 'workspaceId', 'AttributionProviderAccount_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('AttributionApp', 'workspaceId', 'AttributionApp_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('AttributionTouchpoint', 'workspaceId', 'AttributionTouchpoint_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('AttributionEvent', 'workspaceId', 'AttributionEvent_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('AttributionCohort', 'workspaceId', 'AttributionCohort_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('AttributionLink', 'workspaceId', 'AttributionLink_workspaceId_fkey');

SELECT _adpulse_add_workspace_fkey('SocialAudienceAuthConnection', 'workspaceId', 'SocialAudienceAuthConnection_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('SocialAudienceConnection', 'workspaceId', 'SocialAudienceConnection_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('SocialAudienceDailyMetric', 'workspaceId', 'SocialAudienceDailyMetric_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('MessagingConnection', 'workspaceId', 'MessagingConnection_workspaceId_fkey');

SELECT _adpulse_add_workspace_fkey('OrganicSocialAuthConnection', 'workspaceId', 'OrganicSocialAuthConnection_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('OrganicSocialConnection', 'workspaceId', 'OrganicSocialConnection_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('OrganicSocialDailyMetric', 'workspaceId', 'OrganicSocialDailyMetric_workspaceId_fkey');

SELECT _adpulse_add_workspace_fkey('TelegramIntegration', 'workspaceId', 'TelegramIntegration_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('TelegramCustomerBotSender', 'workspaceId', 'TelegramCustomerBotSender_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('TelegramChatConnection', 'workspaceId', 'TelegramChatConnection_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('TelegramTrackedLink', 'workspaceId', 'TelegramTrackedLink_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('TelegramInboundEvent', 'workspaceId', 'TelegramInboundEvent_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('TelegramDailyAggregate', 'workspaceId', 'TelegramDailyAggregate_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('TelegramRedirectClick', 'workspaceId', 'TelegramRedirectClick_workspaceId_fkey');

SELECT _adpulse_add_workspace_fkey('SmartLinkPage', 'workspaceId', 'SmartLinkPage_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('TrackingProfile', 'workspaceId', 'TrackingProfile_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('TrackingProviderConfig', 'workspaceId', 'TrackingProviderConfig_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('SmartLinkPageEvent', 'workspaceId', 'SmartLinkPageEvent_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('SmartLinkPageExperiment', 'workspaceId', 'SmartLinkPageExperiment_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('SmartLinkPageRoutingRule', 'workspaceId', 'SmartLinkPageRoutingRule_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('SmartLinkPageInsight', 'workspaceId', 'SmartLinkPageInsight_workspaceId_fkey');

SELECT _adpulse_add_workspace_fkey('Person', 'workspaceId', 'Person_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('PersonIdentity', 'workspaceId', 'PersonIdentity_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('AudienceSource', 'workspaceId', 'AudienceSource_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('AudienceMembership', 'workspaceId', 'AudienceMembership_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('PersonEvent', 'workspaceId', 'PersonEvent_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('AudienceWebhookSecret', 'workspaceId', 'AudienceWebhookSecret_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('AudienceAuditLog', 'workspaceId', 'AudienceAuditLog_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('AudiencePossibleDuplicate', 'workspaceId', 'AudiencePossibleDuplicate_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('attributed_conversions', 'workspace_id', 'attributed_conversions_workspace_id_fkey');

SELECT _adpulse_add_workspace_fkey('AdPulseAttributionTouch', 'workspaceId', 'AdPulseAttributionTouch_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('Conversation', 'workspaceId', 'Conversation_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('AdPulsePurchase', 'workspaceId', 'AdPulsePurchase_workspaceId_fkey');
SELECT _adpulse_add_workspace_fkey('AdPulseEvent', 'workspaceId', 'AdPulseEvent_workspaceId_fkey');

DROP FUNCTION _adpulse_add_workspace_fkey(text, text, text);
