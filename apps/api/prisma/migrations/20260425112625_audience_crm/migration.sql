-- AlterTable
ALTER TABLE "AdPulsePurchase" ADD COLUMN     "personId" TEXT;

-- AlterTable
ALTER TABLE "PaymentRecord" ADD COLUMN     "personId" TEXT;

-- AlterTable
ALTER TABLE "PaymentRefund" ADD COLUMN     "personId" TEXT;

-- CreateTable
CREATE TABLE "Person" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "displayName" TEXT,
    "firstName" TEXT,
    "lastName" TEXT,
    "email" TEXT,
    "normalizedEmail" TEXT,
    "phone" TEXT,
    "normalizedPhone" TEXT,
    "avatarUrl" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ltvAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "ltvCurrency" TEXT,
    "purchaseCount" INTEGER NOT NULL DEFAULT 0,
    "lastPurchaseAt" TIMESTAMP(3),
    "metadata" JSONB,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PersonIdentity" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerAccountId" TEXT,
    "providerUserId" TEXT,
    "externalId" TEXT,
    "username" TEXT,
    "email" TEXT,
    "normalizedEmail" TEXT,
    "phone" TEXT,
    "normalizedPhone" TEXT,
    "displayName" TEXT,
    "identityConfidence" TEXT NOT NULL DEFAULT 'weak',
    "rawPayload" JSONB,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PersonIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudienceSource" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "externalSourceId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AudienceSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudienceMembership" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "audienceSourceId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerUserId" TEXT,
    "joinedAt" TIMESTAMP(3),
    "leftAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'unknown',
    "rawPayload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AudienceMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PersonEvent" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "personId" TEXT,
    "eventType" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "audienceSourceId" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "externalEventId" TEXT,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "utmContent" TEXT,
    "utmTerm" TEXT,
    "clickId" TEXT,
    "sessionId" TEXT,
    "amount" DOUBLE PRECISION,
    "currency" TEXT,
    "properties" JSONB,
    "rawPayload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PersonEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudienceWebhookSecret" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "publicProjectId" TEXT NOT NULL,
    "encryptedSecret" TEXT NOT NULL,
    "secretHash" TEXT NOT NULL,
    "secretPreview" TEXT NOT NULL,
    "rotatedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AudienceWebhookSecret_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudienceAuditLog" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "actorUserId" TEXT,
    "action" TEXT NOT NULL,
    "subjectPersonId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AudienceAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudiencePossibleDuplicate" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "personIds" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "rawPayload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AudiencePossibleDuplicate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Person_projectId_firstSeenAt_idx" ON "Person"("projectId", "firstSeenAt");

-- CreateIndex
CREATE INDEX "Person_projectId_lastSeenAt_idx" ON "Person"("projectId", "lastSeenAt");

-- CreateIndex
CREATE INDEX "Person_projectId_purchaseCount_idx" ON "Person"("projectId", "purchaseCount");

-- CreateIndex
CREATE INDEX "Person_projectId_ltvAmount_idx" ON "Person"("projectId", "ltvAmount");

-- CreateIndex
CREATE UNIQUE INDEX "Person_projectId_normalizedEmail_key" ON "Person"("projectId", "normalizedEmail");

-- CreateIndex
CREATE UNIQUE INDEX "Person_projectId_normalizedPhone_key" ON "Person"("projectId", "normalizedPhone");

-- CreateIndex
CREATE INDEX "PersonIdentity_personId_provider_idx" ON "PersonIdentity"("personId", "provider");

-- CreateIndex
CREATE INDEX "PersonIdentity_projectId_provider_idx" ON "PersonIdentity"("projectId", "provider");

-- CreateIndex
CREATE INDEX "PersonIdentity_projectId_normalizedEmail_idx" ON "PersonIdentity"("projectId", "normalizedEmail");

-- CreateIndex
CREATE INDEX "PersonIdentity_projectId_normalizedPhone_idx" ON "PersonIdentity"("projectId", "normalizedPhone");

-- CreateIndex
CREATE UNIQUE INDEX "PersonIdentity_projectId_provider_providerAccountId_provide_key" ON "PersonIdentity"("projectId", "provider", "providerAccountId", "providerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "PersonIdentity_projectId_provider_externalId_key" ON "PersonIdentity"("projectId", "provider", "externalId");

-- CreateIndex
CREATE INDEX "AudienceSource_projectId_provider_status_idx" ON "AudienceSource"("projectId", "provider", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AudienceSource_projectId_provider_externalSourceId_key" ON "AudienceSource"("projectId", "provider", "externalSourceId");

-- CreateIndex
CREATE INDEX "AudienceMembership_projectId_audienceSourceId_status_idx" ON "AudienceMembership"("projectId", "audienceSourceId", "status");

-- CreateIndex
CREATE INDEX "AudienceMembership_personId_status_idx" ON "AudienceMembership"("personId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AudienceMembership_projectId_personId_audienceSourceId_key" ON "AudienceMembership"("projectId", "personId", "audienceSourceId");

-- CreateIndex
CREATE INDEX "PersonEvent_projectId_occurredAt_idx" ON "PersonEvent"("projectId", "occurredAt");

-- CreateIndex
CREATE INDEX "PersonEvent_projectId_eventType_occurredAt_idx" ON "PersonEvent"("projectId", "eventType", "occurredAt");

-- CreateIndex
CREATE INDEX "PersonEvent_personId_occurredAt_idx" ON "PersonEvent"("personId", "occurredAt");

-- CreateIndex
CREATE INDEX "PersonEvent_audienceSourceId_occurredAt_idx" ON "PersonEvent"("audienceSourceId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "PersonEvent_projectId_provider_externalEventId_key" ON "PersonEvent"("projectId", "provider", "externalEventId");

-- CreateIndex
CREATE UNIQUE INDEX "AudienceWebhookSecret_projectId_key" ON "AudienceWebhookSecret"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "AudienceWebhookSecret_publicProjectId_key" ON "AudienceWebhookSecret"("publicProjectId");

-- CreateIndex
CREATE INDEX "AudienceAuditLog_projectId_createdAt_idx" ON "AudienceAuditLog"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "AudienceAuditLog_projectId_action_createdAt_idx" ON "AudienceAuditLog"("projectId", "action", "createdAt");

-- CreateIndex
CREATE INDEX "AudiencePossibleDuplicate_projectId_status_createdAt_idx" ON "AudiencePossibleDuplicate"("projectId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "AdPulsePurchase_personId_occurredAt_idx" ON "AdPulsePurchase"("personId", "occurredAt");

-- CreateIndex
CREATE INDEX "PaymentRecord_personId_occurredAt_idx" ON "PaymentRecord"("personId", "occurredAt");

-- CreateIndex
CREATE INDEX "PaymentRefund_personId_occurredAt_idx" ON "PaymentRefund"("personId", "occurredAt");

-- AddForeignKey
ALTER TABLE "PaymentRecord" ADD CONSTRAINT "PaymentRecord_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Person" ADD CONSTRAINT "Person_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonIdentity" ADD CONSTRAINT "PersonIdentity_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonIdentity" ADD CONSTRAINT "PersonIdentity_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceSource" ADD CONSTRAINT "AudienceSource_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceMembership" ADD CONSTRAINT "AudienceMembership_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceMembership" ADD CONSTRAINT "AudienceMembership_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceMembership" ADD CONSTRAINT "AudienceMembership_audienceSourceId_fkey" FOREIGN KEY ("audienceSourceId") REFERENCES "AudienceSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonEvent" ADD CONSTRAINT "PersonEvent_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonEvent" ADD CONSTRAINT "PersonEvent_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonEvent" ADD CONSTRAINT "PersonEvent_audienceSourceId_fkey" FOREIGN KEY ("audienceSourceId") REFERENCES "AudienceSource"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceWebhookSecret" ADD CONSTRAINT "AudienceWebhookSecret_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceAuditLog" ADD CONSTRAINT "AudienceAuditLog_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudiencePossibleDuplicate" ADD CONSTRAINT "AudiencePossibleDuplicate_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulsePurchase" ADD CONSTRAINT "AdPulsePurchase_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;
