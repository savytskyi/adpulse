CREATE TABLE "OrganicSocialAuthConnection" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "externalUserId" TEXT,
  "encryptedAccessToken" TEXT,
  "encryptedRefreshToken" TEXT,
  "tokenExpiresAt" TIMESTAMP(3),
  "scopes" JSONB,
  "status" "PlatformConnectionStatus" NOT NULL DEFAULT 'DISCONNECTED',
  "lastSyncedAt" TIMESTAMP(3),
  "reconnectRequiredAt" TIMESTAMP(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OrganicSocialAuthConnection_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrganicSocialAuthConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "OrganicSocialConnection" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "authConnectionId" TEXT,
  "provider" TEXT NOT NULL,
  "externalAccountId" TEXT NOT NULL,
  "externalAccountName" TEXT NOT NULL,
  "encryptedAccessToken" TEXT,
  "encryptedRefreshToken" TEXT,
  "tokenExpiresAt" TIMESTAMP(3),
  "scopes" JSONB,
  "status" "PlatformConnectionStatus" NOT NULL DEFAULT 'DISCONNECTED',
  "lastSyncedAt" TIMESTAMP(3),
  "reconnectRequiredAt" TIMESTAMP(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OrganicSocialConnection_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrganicSocialConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "OrganicSocialConnection_authConnectionId_fkey" FOREIGN KEY ("authConnectionId") REFERENCES "OrganicSocialAuthConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "OrganicSocialDailyMetric" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "externalAccountId" TEXT NOT NULL,
  "sourceName" TEXT,
  "date" TIMESTAMP(3) NOT NULL,
  "timezone" TEXT,
  "postsPublished" INTEGER,
  "repliesSent" INTEGER,
  "repliesReceived" INTEGER,
  "followerCount" INTEGER,
  "followerDelta" INTEGER,
  "impressions" INTEGER,
  "views" INTEGER,
  "profileViews" INTEGER,
  "reach" INTEGER,
  "engagements" INTEGER,
  "rawMetrics" JSONB,
  "rawPayload" JSONB,
  "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OrganicSocialDailyMetric_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrganicSocialDailyMetric_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "OrganicSocialAuthConnection_userId_provider_key" ON "OrganicSocialAuthConnection"("userId", "provider");
CREATE INDEX "OrganicSocialAuthConnection_userId_provider_status_idx" ON "OrganicSocialAuthConnection"("userId", "provider", "status");
CREATE UNIQUE INDEX "OrganicSocialConnection_userId_provider_externalAccountId_key" ON "OrganicSocialConnection"("userId", "provider", "externalAccountId");
CREATE INDEX "OrganicSocialConnection_userId_provider_status_idx" ON "OrganicSocialConnection"("userId", "provider", "status");
CREATE INDEX "OrganicSocialConnection_authConnectionId_provider_idx" ON "OrganicSocialConnection"("authConnectionId", "provider");
CREATE UNIQUE INDEX "OrganicSocialDailyMetric_userId_provider_externalAccountId_date_key" ON "OrganicSocialDailyMetric"("userId", "provider", "externalAccountId", "date");
CREATE INDEX "OrganicSocialDailyMetric_userId_date_idx" ON "OrganicSocialDailyMetric"("userId", "date");
CREATE INDEX "OrganicSocialDailyMetric_userId_provider_date_idx" ON "OrganicSocialDailyMetric"("userId", "provider", "date");
