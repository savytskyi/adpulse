-- DropIndex
DROP INDEX "OrganicSocialDailyMetric_userId_provider_externalAccountId__key";

-- DropIndex
DROP INDEX "PersonIdentity_projectId_provider_providerAccountId_provide_key";

-- DropIndex
DROP INDEX "SocialAudienceDailyMetric_userId_provider_externalAccountId_key";

-- CreateIndex
CREATE INDEX "AdPulseAttributionTouch_workspaceId_occurredAt_idx" ON "AdPulseAttributionTouch"("workspaceId", "occurredAt");

-- CreateIndex
CREATE INDEX "AdPulsePurchase_workspaceId_occurredAt_idx" ON "AdPulsePurchase"("workspaceId", "occurredAt");

-- CreateIndex
CREATE INDEX "AudienceAuditLog_workspaceId_createdAt_idx" ON "AudienceAuditLog"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "AudienceAuditLog_workspaceId_action_createdAt_idx" ON "AudienceAuditLog"("workspaceId", "action", "createdAt");

-- CreateIndex
CREATE INDEX "AudienceMembership_workspaceId_audienceSourceId_status_idx" ON "AudienceMembership"("workspaceId", "audienceSourceId", "status");

-- CreateIndex
CREATE INDEX "AudienceMembership_workspaceId_campaignId_joinedAt_idx" ON "AudienceMembership"("workspaceId", "campaignId", "joinedAt");

-- CreateIndex
CREATE INDEX "AudienceMembership_workspaceId_acquisitionSource_joinedAt_idx" ON "AudienceMembership"("workspaceId", "acquisitionSource", "joinedAt");

-- CreateIndex
CREATE INDEX "AudiencePossibleDuplicate_workspaceId_status_createdAt_idx" ON "AudiencePossibleDuplicate"("workspaceId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "AudienceSource_workspaceId_provider_status_idx" ON "AudienceSource"("workspaceId", "provider", "status");

-- CreateIndex
CREATE INDEX "AudienceWebhookSecret_projectId_idx" ON "AudienceWebhookSecret"("projectId");

-- CreateIndex
CREATE INDEX "Conversation_workspaceId_provider_startedAt_idx" ON "Conversation"("workspaceId", "provider", "startedAt");

-- CreateIndex
CREATE INDEX "OrganicSocialAuthConnection_workspaceId_provider_status_idx" ON "OrganicSocialAuthConnection"("workspaceId", "provider", "status");

-- CreateIndex
CREATE INDEX "OrganicSocialConnection_workspaceId_provider_status_idx" ON "OrganicSocialConnection"("workspaceId", "provider", "status");

-- CreateIndex
CREATE INDEX "OrganicSocialDailyMetric_workspaceId_date_idx" ON "OrganicSocialDailyMetric"("workspaceId", "date");

-- CreateIndex
CREATE INDEX "Person_workspaceId_firstSeenAt_idx" ON "Person"("workspaceId", "firstSeenAt");

-- CreateIndex
CREATE INDEX "Person_workspaceId_lastSeenAt_idx" ON "Person"("workspaceId", "lastSeenAt");

-- CreateIndex
CREATE INDEX "Person_workspaceId_purchaseCount_idx" ON "Person"("workspaceId", "purchaseCount");

-- CreateIndex
CREATE INDEX "Person_workspaceId_ltvAmount_idx" ON "Person"("workspaceId", "ltvAmount");

-- CreateIndex
CREATE INDEX "PersonEvent_workspaceId_occurredAt_idx" ON "PersonEvent"("workspaceId", "occurredAt");

-- CreateIndex
CREATE INDEX "PersonEvent_workspaceId_eventType_occurredAt_idx" ON "PersonEvent"("workspaceId", "eventType", "occurredAt");

-- CreateIndex
CREATE INDEX "PersonIdentity_workspaceId_provider_idx" ON "PersonIdentity"("workspaceId", "provider");

-- CreateIndex
CREATE INDEX "SmartLinkPageExperiment_workspaceId_status_startedAt_idx" ON "SmartLinkPageExperiment"("workspaceId", "status", "startedAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageInsight_workspaceId_createdAt_idx" ON "SmartLinkPageInsight"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageRoutingRule_workspaceId_enabled_idx" ON "SmartLinkPageRoutingRule"("workspaceId", "enabled");

-- CreateIndex
CREATE INDEX "SocialAudienceAuthConnection_userId_provider_idx" ON "SocialAudienceAuthConnection"("userId", "provider");

-- CreateIndex
CREATE INDEX "TelegramChatConnection_workspaceId_chatType_isActive_idx" ON "TelegramChatConnection"("workspaceId", "chatType", "isActive");

-- CreateIndex
CREATE INDEX "TelegramCustomerBotSender_userId_idx" ON "TelegramCustomerBotSender"("userId");

-- CreateIndex
CREATE INDEX "TelegramDailyAggregate_workspaceId_date_idx" ON "TelegramDailyAggregate"("workspaceId", "date");

-- CreateIndex
CREATE INDEX "TelegramInboundEvent_workspaceId_eventDate_eventType_idx" ON "TelegramInboundEvent"("workspaceId", "eventDate", "eventType");

-- CreateIndex
CREATE INDEX "TelegramIntegration_userId_idx" ON "TelegramIntegration"("userId");

-- CreateIndex
CREATE INDEX "TrackingProfile_workspaceId_updatedAt_idx" ON "TrackingProfile"("workspaceId", "updatedAt");

-- RenameIndex
ALTER INDEX "AdPulsePurchase_workspaceId_provider_purchaseKind_externalId_ke" RENAME TO "AdPulsePurchase_workspaceId_provider_purchaseKind_externalI_key";

-- RenameIndex
ALTER INDEX "OrganicSocialConnection_workspaceId_provider_externalAccountId_" RENAME TO "OrganicSocialConnection_workspaceId_provider_externalAccoun_key";

-- RenameIndex
ALTER INDEX "OrganicSocialDailyMetric_workspaceId_provider_externalAccountId" RENAME TO "OrganicSocialDailyMetric_workspaceId_provider_externalAccou_key";

-- RenameIndex
ALTER INDEX "PersonIdentity_workspaceId_provider_providerAccountId_providerU" RENAME TO "PersonIdentity_workspaceId_provider_providerAccountId_provi_key";

-- RenameIndex
ALTER INDEX "SocialAudienceConnection_workspaceId_provider_externalAccountId" RENAME TO "SocialAudienceConnection_workspaceId_provider_externalAccou_key";

-- RenameIndex
ALTER INDEX "SocialAudienceDailyMetric_workspaceId_provider_externalAccountI" RENAME TO "SocialAudienceDailyMetric_workspaceId_provider_externalAcco_key";

-- RenameIndex
ALTER INDEX "TelegramDailyAggregate_workspaceId_date_metricKey_dimensionKey_" RENAME TO "TelegramDailyAggregate_workspaceId_date_metricKey_dimension_key";
