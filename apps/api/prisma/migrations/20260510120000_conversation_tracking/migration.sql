-- CreateTable
CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "personId" TEXT,
    "provider" TEXT NOT NULL,
    "providerAccountId" TEXT,
    "externalConversationId" TEXT NOT NULL,
    "conversationKey" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "latestActivityAt" TIMESTAMP(3) NOT NULL,
    "direction" TEXT NOT NULL DEFAULT 'unknown',
    "sourceToken" TEXT,
    "sourceType" TEXT DEFAULT 'unknown',
    "trackedLinkId" TEXT,
    "attributionTouchId" TEXT,
    "attributionConfidence" TEXT NOT NULL DEFAULT 'unknown',
    "metadata" JSONB,
    "rawPayload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_conversationKey_key" ON "Conversation"("conversationKey");

-- CreateIndex
CREATE INDEX "Conversation_userId_provider_startedAt_idx" ON "Conversation"("userId", "provider", "startedAt");

-- CreateIndex
CREATE INDEX "Conversation_personId_startedAt_idx" ON "Conversation"("personId", "startedAt");

-- CreateIndex
CREATE INDEX "Conversation_sourceToken_startedAt_idx" ON "Conversation"("sourceToken", "startedAt");

-- CreateIndex
CREATE INDEX "Conversation_userId_sourceType_startedAt_idx" ON "Conversation"("userId", "sourceType", "startedAt");

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_attributionTouchId_fkey" FOREIGN KEY ("attributionTouchId") REFERENCES "AdPulseAttributionTouch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
