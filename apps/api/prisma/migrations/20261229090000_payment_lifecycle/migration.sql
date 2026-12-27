ALTER TABLE "PaymentIntegration"
  ADD COLUMN "generation" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "pendingAuthorization" TEXT,
  ADD COLUMN "pendingShopDomain" TEXT,
  ADD COLUMN "pendingExpiresAt" TIMESTAMP(3),
  ADD COLUMN "pendingClaimed" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "PaymentRecord"
  ADD COLUMN "shopifyPurchaseId" TEXT,
  ADD COLUMN "shopifyRedactedAt" TIMESTAMP(3);
CREATE INDEX "AdPulseAttributionTouch_workspaceId_externalSourceId_idx"
  ON "AdPulseAttributionTouch"("workspaceId", "externalSourceId");
CREATE UNIQUE INDEX "PaymentRecord_shopifyPurchaseId_key" ON "PaymentRecord"("shopifyPurchaseId");
ALTER TABLE "PaymentRecord" ADD CONSTRAINT "PaymentRecord_shopifyPurchaseId_fkey"
  FOREIGN KEY ("shopifyPurchaseId") REFERENCES "AdPulsePurchase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "AdPulseExternalIdentity" ADD COLUMN "sources" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "ShopifyRedaction" (
  "workspaceId" TEXT NOT NULL,
  "shopDomain" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "digest" TEXT NOT NULL,
  CONSTRAINT "ShopifyRedaction_pkey" PRIMARY KEY ("workspaceId", "shopDomain", "kind", "digest"),
  CONSTRAINT "ShopifyRedaction_workspaceId_fkey" FOREIGN KEY ("workspaceId")
    REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Earlier builds wrote the attempted domain over the active domain. Restore the original domain when
-- the successful callback left its canonical domain. An unverified binding requires operator review.
UPDATE "PaymentIntegration"
SET "externalAccountId" = COALESCE("metadata"->>'myshopifyDomain', "externalAccountId"),
    "status" = CASE WHEN "metadata"->>'myshopifyDomain' IS NULL AND "status" <> 'DISCONNECTED'
                    THEN 'RECONNECT_REQUIRED'::"PaymentIntegrationStatus" ELSE "status" END,
    "encryptedApiKey" = CASE WHEN "metadata"->>'myshopifyDomain' IS NULL THEN NULL ELSE "encryptedApiKey" END,
    "encryptedRefreshToken" = CASE WHEN "metadata"->>'myshopifyDomain' IS NULL THEN NULL ELSE "encryptedRefreshToken" END,
    "encryptedWebhookSecret" = CASE WHEN "metadata"->>'myshopifyDomain' IS NULL THEN NULL ELSE "encryptedWebhookSecret" END,
    "metadata" = ("metadata"::jsonb - 'pendingState' - 'pendingShopDomain' - 'shopDomain')
      || jsonb_build_object('shopDomain', "metadata"->>'myshopifyDomain',
                            'bindingNeedsReview', "metadata"->>'myshopifyDomain' IS NULL)
WHERE "provider" = 'SHOPIFY' AND "metadata"::jsonb ? 'pendingState';

UPDATE "PaymentIntegration"
SET "externalAccountId" = COALESCE("metadata"->>'myshopifyDomain', "metadata"->>'shopDomain')
WHERE "provider" = 'SHOPIFY' AND "externalAccountId" IS NULL
  AND COALESCE("metadata"->>'myshopifyDomain', "metadata"->>'shopDomain') ~ '^[a-z0-9-]+\.myshopify\.com$'
  AND "metadata"->>'bindingNeedsReview' IS DISTINCT FROM 'true';
