-- CreateTable
CREATE TABLE "RateLimitBucket" (
    "key" TEXT NOT NULL,
    "totalHits" INTEGER NOT NULL DEFAULT 0,
    "resetTime" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "WebhookReplayNonce" (
    "scope" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebhookReplayNonce_pkey" PRIMARY KEY ("scope","nonce")
);

-- CreateIndex
CREATE INDEX "RateLimitBucket_resetTime_idx" ON "RateLimitBucket"("resetTime");

-- CreateIndex
CREATE INDEX "WebhookReplayNonce_expiresAt_idx" ON "WebhookReplayNonce"("expiresAt");
