DROP INDEX IF EXISTS "MessagingConnection_provider_providerAccountId_idx";
CREATE UNIQUE INDEX IF NOT EXISTS "MessagingConnection_provider_providerAccountId_key" ON "MessagingConnection"("provider", "providerAccountId");
