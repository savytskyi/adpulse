CREATE INDEX "ShopifyRedaction_archived_store_idx" ON "ShopifyRedaction"("shopDomain")
WHERE "kind" = 'store_binding' AND "digest" = '';

-- Older purges retained customer markers but removed the store connection.
INSERT INTO "ShopifyRedaction" ("workspaceId", "shopDomain", "kind", "digest")
SELECT DISTINCT "workspaceId", "shopDomain", 'store_binding', ''
FROM "ShopifyRedaction"
WHERE "kind" <> 'store_binding'
ON CONFLICT DO NOTHING;
