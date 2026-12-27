-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('ACTIVE', 'CANCELED', 'EXPIRED', 'PAST_DUE', 'TRIALING');

-- CreateEnum
CREATE TYPE "SubscriptionProvider" AS ENUM ('STRIPE');

-- CreateEnum
CREATE TYPE "SubscriptionInterval" AS ENUM ('MONTH', 'YEAR');

-- CreateEnum
CREATE TYPE "TransactionStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "TransactionType" AS ENUM ('CHARGE', 'REFUND');

-- CreateEnum
CREATE TYPE "PaymentMethodType" AS ENUM ('CARD', 'BANK_ACCOUNT');

-- CreateEnum
CREATE TYPE "AdPlatform" AS ENUM ('META', 'GOOGLE', 'TIKTOK', 'LINKEDIN', 'REDDIT');

-- CreateEnum
CREATE TYPE "ChangeMarkerType" AS ENUM ('CHANGED_LANDING_PAGE', 'UPDATED_CREATIVE', 'CHANGED_TARGETING', 'INCREASED_BUDGET', 'DECREASED_BUDGET', 'PAUSED_CAMPAIGN', 'RESUMED_CAMPAIGN', 'CHANGED_BIDDING', 'CHANGED_OFFER', 'OTHER');

-- CreateEnum
CREATE TYPE "ReportDeliveryCadence" AS ENUM ('DAILY', 'WEEKLY');

-- CreateEnum
CREATE TYPE "PlatformConnectionStatus" AS ENUM ('CONNECTED', 'RECONNECT_REQUIRED', 'DISCONNECTED');

-- CreateEnum
CREATE TYPE "SocialAudienceProvider" AS ENUM ('INSTAGRAM', 'FACEBOOK_PAGE', 'TELEGRAM', 'DISCORD', 'SLACK');

-- CreateEnum
CREATE TYPE "AdAccountStatus" AS ENUM ('ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "NotificationChannelType" AS ENUM ('EMAIL', 'TELEGRAM');

-- CreateEnum
CREATE TYPE "NotificationChannelStatus" AS ENUM ('PENDING', 'CONNECTED', 'DISABLED');

-- CreateEnum
CREATE TYPE "TelegramIntegrationMode" AS ENUM ('SHARED_BOT', 'USER_BOT_TOKEN');

-- CreateEnum
CREATE TYPE "TelegramWebhookStatus" AS ENUM ('NOT_CONFIGURED', 'CONFIGURED', 'ERROR');

-- CreateEnum
CREATE TYPE "TelegramChatType" AS ENUM ('CHANNEL', 'SUPERGROUP', 'BOT');

-- CreateEnum
CREATE TYPE "TelegramConnectionMethod" AS ENUM ('USERNAME', 'BOT_START');

-- CreateEnum
CREATE TYPE "TelegramDestinationType" AS ENUM ('CHANNEL', 'BOT', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "TelegramEventType" AS ENUM ('CHANNEL_JOIN', 'JOIN_REQUEST', 'BOT_START', 'MEMBER_COUNT_SNAPSHOT');

-- CreateEnum
CREATE TYPE "TelegramMetricKey" AS ENUM ('ACQUIRED_USERS', 'OBSERVED_JOINS', 'BOT_STARTS', 'MEMBER_COUNT_DELTA', 'MEMBER_COUNT_TOTAL');

-- CreateEnum
CREATE TYPE "ReportPeriod" AS ENUM ('YESTERDAY', 'LAST_3_DAYS', 'LAST_7_DAYS');

-- CreateEnum
CREATE TYPE "ReportComparisonMode" AS ENUM ('NONE', 'PREVIOUS_PERIOD', 'PREVIOUS_DAY');

-- CreateEnum
CREATE TYPE "ReportRunStatus" AS ENUM ('SUCCESS', 'FAILED', 'PARTIAL');

-- CreateEnum
CREATE TYPE "PaymentIntegrationProvider" AS ENUM ('STRIPE', 'APPLE_IAP', 'GOOGLE_PLAY', 'WAYFORPAY');

-- CreateEnum
CREATE TYPE "PaymentIntegrationStatus" AS ENUM ('CONNECTED', 'DISCONNECTED', 'RECONNECT_REQUIRED');

-- CreateEnum
CREATE TYPE "ReportMetricEntityLevel" AS ENUM ('CAMPAIGN', 'SUBCAMPAIGN');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT,
    "phoneNumber" TEXT,
    "googleId" TEXT,
    "appleId" TEXT,
    "facebookId" TEXT,
    "name" TEXT NOT NULL,
    "bio" TEXT,
    "birthdate" TIMESTAMP(3),
    "passwordHash" TEXT,
    "profilePhotoUrl" TEXT,
    "stripeCustomerId" TEXT,
    "complimentaryAccessUntil" TIMESTAMP(3),
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "emailVerifiedAt" TIMESTAMP(3),
    "preferredCurrency" TEXT NOT NULL DEFAULT 'EUR',
    "tokenVersion" INTEGER NOT NULL DEFAULT 0,
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "isStaff" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3),
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefreshTokenSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "replacedBySessionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RefreshTokenSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubscriptionPlan" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "priceCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "interval" "SubscriptionInterval" NOT NULL,
    "stripePriceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubscriptionPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "provider" "SubscriptionProvider" NOT NULL,
    "stripeSubscriptionId" TEXT,
    "currentPeriodStart" TIMESTAMP(3),
    "currentPeriodEnd" TIMESTAMP(3),
    "canceledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentMethod" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "PaymentMethodType" NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'stripe',
    "stripePaymentMethodId" TEXT,
    "last4" TEXT,
    "expMonth" INTEGER,
    "expYear" INTEGER,
    "brand" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentMethod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Transaction" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "paymentMethodId" TEXT,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" "TransactionStatus" NOT NULL,
    "type" "TransactionType" NOT NULL DEFAULT 'CHARGE',
    "provider" "SubscriptionProvider" NOT NULL,
    "stripePaymentIntentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Transaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportRequest" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "isBugReport" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupportRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FAQ" (
    "id" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "category" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FAQ_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailVerification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "isUsed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailVerification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "platform" "AdPlatform" NOT NULL,
    "externalUserId" TEXT,
    "encryptedAccessToken" TEXT,
    "encryptedRefreshToken" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "status" "PlatformConnectionStatus" NOT NULL DEFAULT 'DISCONNECTED',
    "lastSyncedAt" TIMESTAMP(3),
    "reconnectRequiredAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentIntegration" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "PaymentIntegrationProvider" NOT NULL,
    "status" "PaymentIntegrationStatus" NOT NULL DEFAULT 'DISCONNECTED',
    "externalAccountId" TEXT,
    "accountName" TEXT,
    "encryptedApiKey" TEXT,
    "webhookEndpointId" TEXT,
    "encryptedWebhookSecret" TEXT,
    "connectedAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "reconnectRequiredAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentIntegration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentWebhookEvent" (
    "id" TEXT NOT NULL,
    "paymentIntegrationId" TEXT NOT NULL,
    "provider" "PaymentIntegrationProvider" NOT NULL,
    "externalEventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "processedAt" TIMESTAMP(3),
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentRecord" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "paymentIntegrationId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "paymentKind" TEXT NOT NULL,
    "externalPaymentId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "externalCustomerId" TEXT,
    "customerEmail" TEXT,
    "customerName" TEXT,
    "sourceType" TEXT,
    "sourceLabel" TEXT,
    "productId" TEXT,
    "productName" TEXT,
    "priceId" TEXT,
    "priceName" TEXT,
    "subscriptionId" TEXT,
    "invoiceId" TEXT,
    "paymentLinkId" TEXT,
    "metadata" JSONB,
    "rawPayload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentRefund" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "paymentIntegrationId" TEXT NOT NULL,
    "paymentRecordId" TEXT,
    "provider" TEXT NOT NULL,
    "externalRefundId" TEXT NOT NULL,
    "externalPaymentId" TEXT,
    "amount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "reason" TEXT,
    "metadata" JSONB,
    "rawPayload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentRefund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialAudienceAuthConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalUserId" TEXT,
    "encryptedAccessToken" TEXT,
    "encryptedRefreshToken" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "status" "PlatformConnectionStatus" NOT NULL DEFAULT 'DISCONNECTED',
    "lastSyncedAt" TIMESTAMP(3),
    "reconnectRequiredAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialAudienceAuthConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialAudienceConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "authConnectionId" TEXT NOT NULL,
    "provider" "SocialAudienceProvider" NOT NULL,
    "externalAccountId" TEXT NOT NULL,
    "externalAccountName" TEXT NOT NULL,
    "parentConnectionId" TEXT,
    "encryptedAccessToken" TEXT,
    "encryptedRefreshToken" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "isSelected" BOOLEAN NOT NULL DEFAULT false,
    "status" "PlatformConnectionStatus" NOT NULL DEFAULT 'DISCONNECTED',
    "lastSyncedAt" TIMESTAMP(3),
    "reconnectRequiredAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialAudienceConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialAudienceDailyMetric" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "socialAudienceConnectionId" TEXT NOT NULL,
    "provider" "SocialAudienceProvider" NOT NULL,
    "externalAccountId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "audienceCountEndOfDay" INTEGER,
    "netNewAudience" INTEGER,
    "rawPayload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialAudienceDailyMetric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "platformConnectionId" TEXT NOT NULL,
    "externalAccountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currency" TEXT,
    "timezone" TEXT,
    "isSelected" BOOLEAN NOT NULL DEFAULT false,
    "status" "AdAccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationChannel" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "NotificationChannelType" NOT NULL,
    "status" "NotificationChannelStatus" NOT NULL DEFAULT 'PENDING',
    "address" TEXT,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "verificationToken" TEXT,
    "verificationExpiresAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationChannel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramIntegration" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "mode" "TelegramIntegrationMode" NOT NULL DEFAULT 'SHARED_BOT',
    "encryptedBotToken" TEXT,
    "botUsername" TEXT NOT NULL,
    "webhookStatus" "TelegramWebhookStatus" NOT NULL DEFAULT 'NOT_CONFIGURED',
    "webhookKey" TEXT NOT NULL,
    "connectedAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramIntegration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramChatConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "telegramIntegrationId" TEXT NOT NULL,
    "telegramChatId" TEXT NOT NULL,
    "telegramChatUsername" TEXT,
    "telegramChatTitle" TEXT NOT NULL,
    "chatType" "TelegramChatType" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "connectionMethod" "TelegramConnectionMethod" NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramChatConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramTrackedLink" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "telegramIntegrationId" TEXT NOT NULL,
    "telegramChatConnectionId" TEXT NOT NULL,
    "telegramChatId" TEXT NOT NULL,
    "inviteLinkHash" TEXT,
    "inviteLinkUrl" TEXT,
    "destinationUrl" TEXT,
    "source" TEXT,
    "medium" TEXT,
    "campaign" TEXT,
    "content" TEXT,
    "term" TEXT,
    "adPlatform" TEXT,
    "adAccountId" TEXT,
    "campaignId" TEXT,
    "adSetId" TEXT,
    "adId" TEXT,
    "destinationType" "TelegramDestinationType" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramTrackedLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramInboundEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "telegramIntegrationId" TEXT NOT NULL,
    "telegramTrackedLinkId" TEXT,
    "telegramChatConnectionId" TEXT,
    "platform" TEXT NOT NULL DEFAULT 'telegram',
    "eventType" "TelegramEventType" NOT NULL,
    "telegramUserId" TEXT,
    "telegramChatId" TEXT NOT NULL,
    "inviteLinkUrl" TEXT,
    "inviteLinkName" TEXT,
    "startParameter" TEXT,
    "memberCount" INTEGER,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "eventDate" TIMESTAMP(3) NOT NULL,
    "rawPayload" JSONB NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramInboundEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramDailyAggregate" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "telegramIntegrationId" TEXT NOT NULL,
    "telegramChatConnectionId" TEXT,
    "date" TIMESTAMP(3) NOT NULL,
    "metricKey" "TelegramMetricKey" NOT NULL,
    "metricValue" INTEGER NOT NULL,
    "dimensionKey" TEXT NOT NULL DEFAULT 'all',
    "dimensions" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramDailyAggregate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramRedirectClick" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "telegramIntegrationId" TEXT NOT NULL,
    "telegramTrackedLinkId" TEXT NOT NULL,
    "clickedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clickDate" TIMESTAMP(3) NOT NULL,
    "referrer" TEXT,
    "userAgent" TEXT,
    "rawQuery" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramRedirectClick_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportConfig" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "deliveryTime" TEXT NOT NULL DEFAULT '08:00',
    "deliveryCadence" "ReportDeliveryCadence" NOT NULL DEFAULT 'DAILY',
    "deliveryWeekday" INTEGER NOT NULL DEFAULT 1,
    "reportPeriod" "ReportPeriod" NOT NULL DEFAULT 'YESTERDAY',
    "comparisonMode" "ReportComparisonMode" NOT NULL DEFAULT 'PREVIOUS_PERIOD',
    "funnelType" TEXT NOT NULL DEFAULT 'directResponse',
    "primaryKpi" TEXT NOT NULL DEFAULT 'purchase',
    "includedPlatforms" JSONB,
    "includedAccountIds" JSONB,
    "deliveryChannels" JSONB,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "lastDeliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportRun" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reportConfigId" TEXT,
    "status" "ReportRunStatus" NOT NULL DEFAULT 'SUCCESS',
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "comparisonStart" TIMESTAMP(3),
    "comparisonEnd" TIMESTAMP(3),
    "summary" JSONB NOT NULL,
    "message" TEXT,
    "deliveryChannels" JSONB,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FxRate" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "rateDate" TIMESTAMP(3) NOT NULL,
    "baseCurrency" TEXT NOT NULL,
    "quoteCurrency" TEXT NOT NULL,
    "rate" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FxRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChangeMarker" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "platform" "AdPlatform",
    "campaignId" TEXT,
    "subcampaignId" TEXT,
    "date" TIMESTAMP(3) NOT NULL,
    "type" "ChangeMarkerType" NOT NULL,
    "note" VARCHAR(160),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChangeMarker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyInsightSnapshot" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyInsightSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportCampaignRow" (
    "id" TEXT NOT NULL,
    "reportRunId" TEXT NOT NULL,
    "platform" "AdPlatform" NOT NULL,
    "accountId" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "campaignName" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "spend" DOUBLE PRECISION NOT NULL,
    "impressions" INTEGER NOT NULL,
    "clicks" INTEGER NOT NULL,
    "ctr" DOUBLE PRECISION NOT NULL,
    "cpc" DOUBLE PRECISION NOT NULL,
    "cpm" DOUBLE PRECISION NOT NULL,
    "conversions" DOUBLE PRECISION,
    "cpa" DOUBLE PRECISION,
    "instagramFollows" DOUBLE PRECISION,
    "costPerInstagramFollow" DOUBLE PRECISION,
    "instagramProfileVisits" DOUBLE PRECISION,
    "costPerInstagramProfileVisit" DOUBLE PRECISION,
    "revenue" DOUBLE PRECISION,
    "roas" DOUBLE PRECISION,
    "deltas" JSONB,
    "flags" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportCampaignRow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportMetricRow" (
    "id" TEXT NOT NULL,
    "reportRunId" TEXT NOT NULL,
    "platform" "AdPlatform" NOT NULL,
    "accountId" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "entityLevel" "ReportMetricEntityLevel" NOT NULL,
    "entityId" TEXT NOT NULL,
    "entityName" TEXT NOT NULL,
    "entityType" TEXT,
    "adSetId" TEXT,
    "adSetName" TEXT,
    "campaignId" TEXT NOT NULL,
    "campaignName" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "spend" DOUBLE PRECISION NOT NULL,
    "impressions" INTEGER NOT NULL,
    "clicks" INTEGER NOT NULL,
    "ctr" DOUBLE PRECISION NOT NULL,
    "cpc" DOUBLE PRECISION NOT NULL,
    "cpm" DOUBLE PRECISION NOT NULL,
    "conversions" DOUBLE PRECISION,
    "cpa" DOUBLE PRECISION,
    "instagramFollows" DOUBLE PRECISION,
    "costPerInstagramFollow" DOUBLE PRECISION,
    "instagramProfileVisits" DOUBLE PRECISION,
    "costPerInstagramProfileVisit" DOUBLE PRECISION,
    "revenue" DOUBLE PRECISION,
    "roas" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportMetricRow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserAttribution" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" TEXT,
    "medium" TEXT,
    "campaign" TEXT,
    "content" TEXT,
    "term" TEXT,
    "referrer" TEXT,
    "landingPath" TEXT,
    "landingUrl" TEXT,
    "gclid" TEXT,
    "fbclid" TEXT,
    "ttclid" TEXT,
    "msclkid" TEXT,
    "adId" TEXT,
    "adSetId" TEXT,
    "externalCampaignId" TEXT,
    "rawParams" JSONB,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserAttribution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdPulseIdentityProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdPulseIdentityProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdPulseExternalIdentity" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "metadata" JSONB,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdPulseExternalIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdPulseAttributionTouch" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "userId" TEXT,
    "sourceApp" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourcePlatform" TEXT,
    "externalSourceId" TEXT,
    "fingerprint" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "source" TEXT,
    "medium" TEXT,
    "campaign" TEXT,
    "content" TEXT,
    "term" TEXT,
    "referrer" TEXT,
    "landingPath" TEXT,
    "landingUrl" TEXT,
    "gclid" TEXT,
    "fbclid" TEXT,
    "ttclid" TEXT,
    "msclkid" TEXT,
    "adId" TEXT,
    "adSetId" TEXT,
    "externalCampaignId" TEXT,
    "rawParams" JSONB,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdPulseAttributionTouch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdPulsePurchase" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "userId" TEXT,
    "provider" TEXT NOT NULL,
    "purchaseKind" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "email" TEXT,
    "productId" TEXT,
    "planId" TEXT,
    "metadata" JSONB,
    "rawPayload" JSONB,
    "attributedTouchId" TEXT,
    "attributionMethod" TEXT,
    "attributionConfidence" DOUBLE PRECISION,
    "attributedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdPulsePurchase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdPulseEvent" (
    "id" TEXT NOT NULL,
    "profileId" TEXT,
    "userId" TEXT,
    "type" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "sourceApp" TEXT NOT NULL,
    "sourcePlatform" TEXT,
    "externalSourceId" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "dedupeKey" TEXT,
    "metadata" JSONB,
    "rawPayload" JSONB,
    "attributionTouchId" TEXT,
    "purchaseId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdPulseEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "User_phoneNumber_key" ON "User"("phoneNumber");

-- CreateIndex
CREATE UNIQUE INDEX "User_googleId_key" ON "User"("googleId");

-- CreateIndex
CREATE UNIQUE INDEX "User_appleId_key" ON "User"("appleId");

-- CreateIndex
CREATE UNIQUE INDEX "User_facebookId_key" ON "User"("facebookId");

-- CreateIndex
CREATE UNIQUE INDEX "User_stripeCustomerId_key" ON "User"("stripeCustomerId");

-- CreateIndex
CREATE UNIQUE INDEX "RefreshTokenSession_tokenHash_key" ON "RefreshTokenSession"("tokenHash");

-- CreateIndex
CREATE INDEX "RefreshTokenSession_userId_idx" ON "RefreshTokenSession"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_stripeSubscriptionId_key" ON "Subscription"("stripeSubscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentMethod_stripePaymentMethodId_key" ON "PaymentMethod"("stripePaymentMethodId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailVerification_token_key" ON "EmailVerification"("token");

-- CreateIndex
CREATE UNIQUE INDEX "PlatformConnection_userId_platform_key" ON "PlatformConnection"("userId", "platform");

-- CreateIndex
CREATE INDEX "PaymentIntegration_userId_status_idx" ON "PaymentIntegration"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentIntegration_userId_provider_key" ON "PaymentIntegration"("userId", "provider");

-- CreateIndex
CREATE INDEX "PaymentWebhookEvent_paymentIntegrationId_createdAt_idx" ON "PaymentWebhookEvent"("paymentIntegrationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentWebhookEvent_paymentIntegrationId_externalEventId_key" ON "PaymentWebhookEvent"("paymentIntegrationId", "externalEventId");

-- CreateIndex
CREATE INDEX "PaymentRecord_userId_occurredAt_idx" ON "PaymentRecord"("userId", "occurredAt");

-- CreateIndex
CREATE INDEX "PaymentRecord_paymentIntegrationId_occurredAt_idx" ON "PaymentRecord"("paymentIntegrationId", "occurredAt");

-- CreateIndex
CREATE INDEX "PaymentRecord_userId_provider_occurredAt_idx" ON "PaymentRecord"("userId", "provider", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentRecord_paymentIntegrationId_externalPaymentId_key" ON "PaymentRecord"("paymentIntegrationId", "externalPaymentId");

-- CreateIndex
CREATE INDEX "PaymentRefund_userId_occurredAt_idx" ON "PaymentRefund"("userId", "occurredAt");

-- CreateIndex
CREATE INDEX "PaymentRefund_paymentIntegrationId_occurredAt_idx" ON "PaymentRefund"("paymentIntegrationId", "occurredAt");

-- CreateIndex
CREATE INDEX "PaymentRefund_paymentRecordId_occurredAt_idx" ON "PaymentRefund"("paymentRecordId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentRefund_paymentIntegrationId_externalRefundId_key" ON "PaymentRefund"("paymentIntegrationId", "externalRefundId");

-- CreateIndex
CREATE INDEX "SocialAudienceAuthConnection_status_updatedAt_idx" ON "SocialAudienceAuthConnection"("status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SocialAudienceAuthConnection_userId_provider_key" ON "SocialAudienceAuthConnection"("userId", "provider");

-- CreateIndex
CREATE INDEX "SocialAudienceConnection_userId_provider_isSelected_idx" ON "SocialAudienceConnection"("userId", "provider", "isSelected");

-- CreateIndex
CREATE INDEX "SocialAudienceConnection_status_updatedAt_idx" ON "SocialAudienceConnection"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "SocialAudienceConnection_authConnectionId_provider_idx" ON "SocialAudienceConnection"("authConnectionId", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "SocialAudienceConnection_userId_provider_externalAccountId_key" ON "SocialAudienceConnection"("userId", "provider", "externalAccountId");

-- CreateIndex
CREATE INDEX "SocialAudienceDailyMetric_userId_date_idx" ON "SocialAudienceDailyMetric"("userId", "date");

-- CreateIndex
CREATE INDEX "SocialAudienceDailyMetric_socialAudienceConnectionId_date_idx" ON "SocialAudienceDailyMetric"("socialAudienceConnectionId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "SocialAudienceDailyMetric_userId_provider_externalAccountId_key" ON "SocialAudienceDailyMetric"("userId", "provider", "externalAccountId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "AdAccount_platformConnectionId_externalAccountId_key" ON "AdAccount"("platformConnectionId", "externalAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationChannel_verificationToken_key" ON "NotificationChannel"("verificationToken");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationChannel_userId_type_key" ON "NotificationChannel"("userId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramIntegration_userId_key" ON "TelegramIntegration"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramIntegration_webhookKey_key" ON "TelegramIntegration"("webhookKey");

-- CreateIndex
CREATE INDEX "TelegramIntegration_webhookStatus_updatedAt_idx" ON "TelegramIntegration"("webhookStatus", "updatedAt");

-- CreateIndex
CREATE INDEX "TelegramChatConnection_userId_chatType_isActive_idx" ON "TelegramChatConnection"("userId", "chatType", "isActive");

-- CreateIndex
CREATE INDEX "TelegramChatConnection_telegramIntegrationId_isActive_idx" ON "TelegramChatConnection"("telegramIntegrationId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramChatConnection_userId_telegramChatId_key" ON "TelegramChatConnection"("userId", "telegramChatId");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramTrackedLink_inviteLinkHash_key" ON "TelegramTrackedLink"("inviteLinkHash");

-- CreateIndex
CREATE INDEX "TelegramTrackedLink_userId_telegramChatId_isActive_idx" ON "TelegramTrackedLink"("userId", "telegramChatId", "isActive");

-- CreateIndex
CREATE INDEX "TelegramTrackedLink_telegramChatConnectionId_isActive_idx" ON "TelegramTrackedLink"("telegramChatConnectionId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramInboundEvent_dedupeKey_key" ON "TelegramInboundEvent"("dedupeKey");

-- CreateIndex
CREATE INDEX "TelegramInboundEvent_userId_eventDate_eventType_idx" ON "TelegramInboundEvent"("userId", "eventDate", "eventType");

-- CreateIndex
CREATE INDEX "TelegramInboundEvent_userId_telegramChatId_eventType_eventD_idx" ON "TelegramInboundEvent"("userId", "telegramChatId", "eventType", "eventDate");

-- CreateIndex
CREATE INDEX "TelegramInboundEvent_telegramChatConnectionId_eventDate_idx" ON "TelegramInboundEvent"("telegramChatConnectionId", "eventDate");

-- CreateIndex
CREATE INDEX "TelegramDailyAggregate_userId_date_idx" ON "TelegramDailyAggregate"("userId", "date");

-- CreateIndex
CREATE INDEX "TelegramDailyAggregate_userId_metricKey_date_idx" ON "TelegramDailyAggregate"("userId", "metricKey", "date");

-- CreateIndex
CREATE INDEX "TelegramDailyAggregate_telegramChatConnectionId_date_idx" ON "TelegramDailyAggregate"("telegramChatConnectionId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramDailyAggregate_userId_date_metricKey_dimensionKey_key" ON "TelegramDailyAggregate"("userId", "date", "metricKey", "dimensionKey");

-- CreateIndex
CREATE INDEX "TelegramRedirectClick_userId_clickDate_idx" ON "TelegramRedirectClick"("userId", "clickDate");

-- CreateIndex
CREATE INDEX "TelegramRedirectClick_telegramTrackedLinkId_clickedAt_idx" ON "TelegramRedirectClick"("telegramTrackedLinkId", "clickedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReportConfig_userId_key" ON "ReportConfig"("userId");

-- CreateIndex
CREATE INDEX "FxRate_provider_rateDate_idx" ON "FxRate"("provider", "rateDate");

-- CreateIndex
CREATE INDEX "FxRate_provider_baseCurrency_quoteCurrency_idx" ON "FxRate"("provider", "baseCurrency", "quoteCurrency");

-- CreateIndex
CREATE UNIQUE INDEX "FxRate_provider_rateDate_baseCurrency_quoteCurrency_key" ON "FxRate"("provider", "rateDate", "baseCurrency", "quoteCurrency");

-- CreateIndex
CREATE INDEX "ChangeMarker_userId_date_idx" ON "ChangeMarker"("userId", "date");

-- CreateIndex
CREATE INDEX "ChangeMarker_userId_platform_accountId_date_idx" ON "ChangeMarker"("userId", "platform", "accountId", "date");

-- CreateIndex
CREATE INDEX "ChangeMarker_userId_platform_campaignId_date_idx" ON "ChangeMarker"("userId", "platform", "campaignId", "date");

-- CreateIndex
CREATE INDEX "DailyInsightSnapshot_userId_periodStart_periodEnd_idx" ON "DailyInsightSnapshot"("userId", "periodStart", "periodEnd");

-- CreateIndex
CREATE UNIQUE INDEX "DailyInsightSnapshot_userId_scopeKey_periodStart_periodEnd_key" ON "DailyInsightSnapshot"("userId", "scopeKey", "periodStart", "periodEnd");

-- CreateIndex
CREATE UNIQUE INDEX "UserAttribution_userId_key" ON "UserAttribution"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "AdPulseIdentityProfile_userId_key" ON "AdPulseIdentityProfile"("userId");

-- CreateIndex
CREATE INDEX "AdPulseExternalIdentity_profileId_type_idx" ON "AdPulseExternalIdentity"("profileId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "AdPulseExternalIdentity_type_value_key" ON "AdPulseExternalIdentity"("type", "value");

-- CreateIndex
CREATE INDEX "AdPulseAttributionTouch_profileId_occurredAt_idx" ON "AdPulseAttributionTouch"("profileId", "occurredAt");

-- CreateIndex
CREATE INDEX "AdPulseAttributionTouch_userId_occurredAt_idx" ON "AdPulseAttributionTouch"("userId", "occurredAt");

-- CreateIndex
CREATE INDEX "AdPulseAttributionTouch_fingerprint_idx" ON "AdPulseAttributionTouch"("fingerprint");

-- CreateIndex
CREATE INDEX "AdPulseAttributionTouch_externalCampaignId_occurredAt_idx" ON "AdPulseAttributionTouch"("externalCampaignId", "occurredAt");

-- CreateIndex
CREATE INDEX "AdPulsePurchase_profileId_occurredAt_idx" ON "AdPulsePurchase"("profileId", "occurredAt");

-- CreateIndex
CREATE INDEX "AdPulsePurchase_userId_occurredAt_idx" ON "AdPulsePurchase"("userId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "AdPulsePurchase_provider_purchaseKind_externalId_key" ON "AdPulsePurchase"("provider", "purchaseKind", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "AdPulseEvent_dedupeKey_key" ON "AdPulseEvent"("dedupeKey");

-- CreateIndex
CREATE INDEX "AdPulseEvent_profileId_occurredAt_idx" ON "AdPulseEvent"("profileId", "occurredAt");

-- CreateIndex
CREATE INDEX "AdPulseEvent_userId_occurredAt_idx" ON "AdPulseEvent"("userId", "occurredAt");

-- CreateIndex
CREATE INDEX "AdPulseEvent_domain_type_occurredAt_idx" ON "AdPulseEvent"("domain", "type", "occurredAt");

-- AddForeignKey
ALTER TABLE "RefreshTokenSession" ADD CONSTRAINT "RefreshTokenSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_planId_fkey" FOREIGN KEY ("planId") REFERENCES "SubscriptionPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentMethod" ADD CONSTRAINT "PaymentMethod_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "PaymentMethod"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportRequest" ADD CONSTRAINT "SupportRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlatformConnection" ADD CONSTRAINT "PlatformConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentIntegration" ADD CONSTRAINT "PaymentIntegration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentWebhookEvent" ADD CONSTRAINT "PaymentWebhookEvent_paymentIntegrationId_fkey" FOREIGN KEY ("paymentIntegrationId") REFERENCES "PaymentIntegration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRecord" ADD CONSTRAINT "PaymentRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRecord" ADD CONSTRAINT "PaymentRecord_paymentIntegrationId_fkey" FOREIGN KEY ("paymentIntegrationId") REFERENCES "PaymentIntegration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_paymentIntegrationId_fkey" FOREIGN KEY ("paymentIntegrationId") REFERENCES "PaymentIntegration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_paymentRecordId_fkey" FOREIGN KEY ("paymentRecordId") REFERENCES "PaymentRecord"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAudienceAuthConnection" ADD CONSTRAINT "SocialAudienceAuthConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAudienceConnection" ADD CONSTRAINT "SocialAudienceConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAudienceConnection" ADD CONSTRAINT "SocialAudienceConnection_authConnectionId_fkey" FOREIGN KEY ("authConnectionId") REFERENCES "SocialAudienceAuthConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAudienceConnection" ADD CONSTRAINT "SocialAudienceConnection_parentConnectionId_fkey" FOREIGN KEY ("parentConnectionId") REFERENCES "SocialAudienceConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAudienceDailyMetric" ADD CONSTRAINT "SocialAudienceDailyMetric_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAudienceDailyMetric" ADD CONSTRAINT "SocialAudienceDailyMetric_socialAudienceConnectionId_fkey" FOREIGN KEY ("socialAudienceConnectionId") REFERENCES "SocialAudienceConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdAccount" ADD CONSTRAINT "AdAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdAccount" ADD CONSTRAINT "AdAccount_platformConnectionId_fkey" FOREIGN KEY ("platformConnectionId") REFERENCES "PlatformConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationChannel" ADD CONSTRAINT "NotificationChannel_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramIntegration" ADD CONSTRAINT "TelegramIntegration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramChatConnection" ADD CONSTRAINT "TelegramChatConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramChatConnection" ADD CONSTRAINT "TelegramChatConnection_telegramIntegrationId_fkey" FOREIGN KEY ("telegramIntegrationId") REFERENCES "TelegramIntegration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramTrackedLink" ADD CONSTRAINT "TelegramTrackedLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramTrackedLink" ADD CONSTRAINT "TelegramTrackedLink_telegramIntegrationId_fkey" FOREIGN KEY ("telegramIntegrationId") REFERENCES "TelegramIntegration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramTrackedLink" ADD CONSTRAINT "TelegramTrackedLink_telegramChatConnectionId_fkey" FOREIGN KEY ("telegramChatConnectionId") REFERENCES "TelegramChatConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramInboundEvent" ADD CONSTRAINT "TelegramInboundEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramInboundEvent" ADD CONSTRAINT "TelegramInboundEvent_telegramIntegrationId_fkey" FOREIGN KEY ("telegramIntegrationId") REFERENCES "TelegramIntegration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramInboundEvent" ADD CONSTRAINT "TelegramInboundEvent_telegramTrackedLinkId_fkey" FOREIGN KEY ("telegramTrackedLinkId") REFERENCES "TelegramTrackedLink"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramInboundEvent" ADD CONSTRAINT "TelegramInboundEvent_telegramChatConnectionId_fkey" FOREIGN KEY ("telegramChatConnectionId") REFERENCES "TelegramChatConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramDailyAggregate" ADD CONSTRAINT "TelegramDailyAggregate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramDailyAggregate" ADD CONSTRAINT "TelegramDailyAggregate_telegramIntegrationId_fkey" FOREIGN KEY ("telegramIntegrationId") REFERENCES "TelegramIntegration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramDailyAggregate" ADD CONSTRAINT "TelegramDailyAggregate_telegramChatConnectionId_fkey" FOREIGN KEY ("telegramChatConnectionId") REFERENCES "TelegramChatConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramRedirectClick" ADD CONSTRAINT "TelegramRedirectClick_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramRedirectClick" ADD CONSTRAINT "TelegramRedirectClick_telegramIntegrationId_fkey" FOREIGN KEY ("telegramIntegrationId") REFERENCES "TelegramIntegration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramRedirectClick" ADD CONSTRAINT "TelegramRedirectClick_telegramTrackedLinkId_fkey" FOREIGN KEY ("telegramTrackedLinkId") REFERENCES "TelegramTrackedLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportConfig" ADD CONSTRAINT "ReportConfig_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_reportConfigId_fkey" FOREIGN KEY ("reportConfigId") REFERENCES "ReportConfig"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeMarker" ADD CONSTRAINT "ChangeMarker_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyInsightSnapshot" ADD CONSTRAINT "DailyInsightSnapshot_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportCampaignRow" ADD CONSTRAINT "ReportCampaignRow_reportRunId_fkey" FOREIGN KEY ("reportRunId") REFERENCES "ReportRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportMetricRow" ADD CONSTRAINT "ReportMetricRow_reportRunId_fkey" FOREIGN KEY ("reportRunId") REFERENCES "ReportRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserAttribution" ADD CONSTRAINT "UserAttribution_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulseIdentityProfile" ADD CONSTRAINT "AdPulseIdentityProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulseExternalIdentity" ADD CONSTRAINT "AdPulseExternalIdentity_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "AdPulseIdentityProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulseAttributionTouch" ADD CONSTRAINT "AdPulseAttributionTouch_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "AdPulseIdentityProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulseAttributionTouch" ADD CONSTRAINT "AdPulseAttributionTouch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulsePurchase" ADD CONSTRAINT "AdPulsePurchase_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "AdPulseIdentityProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulsePurchase" ADD CONSTRAINT "AdPulsePurchase_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulsePurchase" ADD CONSTRAINT "AdPulsePurchase_attributedTouchId_fkey" FOREIGN KEY ("attributedTouchId") REFERENCES "AdPulseAttributionTouch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulseEvent" ADD CONSTRAINT "AdPulseEvent_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "AdPulseIdentityProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulseEvent" ADD CONSTRAINT "AdPulseEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulseEvent" ADD CONSTRAINT "AdPulseEvent_attributionTouchId_fkey" FOREIGN KEY ("attributionTouchId") REFERENCES "AdPulseAttributionTouch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulseEvent" ADD CONSTRAINT "AdPulseEvent_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "AdPulsePurchase"("id") ON DELETE SET NULL ON UPDATE CASCADE;
