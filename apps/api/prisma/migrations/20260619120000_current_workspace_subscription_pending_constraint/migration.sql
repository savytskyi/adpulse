UPDATE "Subscription"
SET "status" = 'EXPIRED',
    "canceledAt" = COALESCE("canceledAt", CURRENT_TIMESTAMP)
WHERE "status" IN ('ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELED', 'INCOMPLETE', 'UNPAID')
  AND (
    ("status" = 'CANCELED' AND "currentPeriodEnd" IS NULL)
    OR "currentPeriodEnd" <= CURRENT_TIMESTAMP
  );

DROP INDEX IF EXISTS "Subscription_active_workspace_key";

CREATE UNIQUE INDEX "Subscription_active_workspace_key"
ON "Subscription"("workspaceId")
WHERE "status" IN ('ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELED', 'INCOMPLETE', 'UNPAID');
