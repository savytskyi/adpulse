/*
  Warnings:

  - A unique constraint covering the columns `[targetChatId]` on the table `TelegramCustomerBotSender` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateIndex
CREATE UNIQUE INDEX "TelegramCustomerBotSender_targetChatId_key" ON "TelegramCustomerBotSender"("targetChatId");
