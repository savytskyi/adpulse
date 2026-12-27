CREATE TABLE "MessagingConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'disconnected',
    "providerAccountId" TEXT,
    "displayName" TEXT,
    "encryptedAccessToken" TEXT,
    "encryptedRefreshToken" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "webhookVerifyTokenHash" TEXT,
    "appSecretRef" TEXT,
    "permissions" JSONB,
    "metadata" JSONB,
    "lastEventAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MessagingConnection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MessagingConnection_userId_provider_providerAccountId_key" ON "MessagingConnection"("userId", "provider", "providerAccountId");
CREATE INDEX "MessagingConnection_provider_providerAccountId_idx" ON "MessagingConnection"("provider", "providerAccountId");
CREATE INDEX "MessagingConnection_userId_provider_status_idx" ON "MessagingConnection"("userId", "provider", "status");

ALTER TABLE "MessagingConnection" ADD CONSTRAINT "MessagingConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
