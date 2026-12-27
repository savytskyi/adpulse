-- CreateTable
CREATE TABLE "TelegramCustomerBotSender" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "encryptedBotToken" TEXT NOT NULL,
    "botUsername" TEXT NOT NULL,
    "targetChatId" TEXT NOT NULL,
    "targetChatUsername" TEXT,
    "targetChatTitle" TEXT NOT NULL,
    "targetChatType" "TelegramChatType" NOT NULL,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSentAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramCustomerBotSender_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TelegramCustomerBotSender_userId_key" ON "TelegramCustomerBotSender"("userId");

-- CreateIndex
CREATE INDEX "TelegramCustomerBotSender_botUsername_idx" ON "TelegramCustomerBotSender"("botUsername");

-- CreateIndex
CREATE INDEX "TelegramCustomerBotSender_targetChatId_idx" ON "TelegramCustomerBotSender"("targetChatId");

-- AddForeignKey
ALTER TABLE "TelegramCustomerBotSender" ADD CONSTRAINT "TelegramCustomerBotSender_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
