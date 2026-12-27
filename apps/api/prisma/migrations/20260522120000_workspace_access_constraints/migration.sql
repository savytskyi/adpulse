UPDATE "WorkspaceMember" wm
SET "role" = 'GUEST'
FROM "Workspace" w
WHERE wm."workspaceId" = w."id"
  AND wm."role" = 'OWNER'
  AND wm."userId" <> w."ownerUserId";

DELETE FROM "Subscription"
WHERE "workspaceId" IS NULL;

UPDATE "WorkspaceMember" wm
SET "role" = 'OWNER'
FROM "Workspace" w
WHERE wm."workspaceId" = w."id"
  AND wm."userId" = w."ownerUserId"
  AND wm."role" <> 'OWNER';

WITH ranked_workspace_subscriptions AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "workspaceId"
      ORDER BY
        CASE WHEN "provider" = 'STRIPE' AND "stripeSubscriptionId" IS NOT NULL THEN 0 ELSE 1 END,
        CASE WHEN "currentPeriodEnd" IS NULL THEN 0 ELSE 1 END,
        "currentPeriodEnd" DESC NULLS LAST,
        "createdAt" DESC
    ) AS row_number
  FROM "Subscription"
  WHERE "status" IN ('ACTIVE', 'TRIALING', 'PAST_DUE')
), duplicate_workspace_subscriptions AS (
  SELECT s."id"
  FROM "Subscription" s
  INNER JOIN ranked_workspace_subscriptions ranked ON ranked."id" = s."id"
  WHERE ranked.row_number > 1
    AND (s."provider" = 'MANUAL' OR s."stripeSubscriptionId" IS NULL)
)
UPDATE "Subscription" s
SET "status" = 'EXPIRED',
    "currentPeriodEnd" = CASE
      WHEN s."currentPeriodEnd" IS NULL OR s."currentPeriodEnd" > CURRENT_TIMESTAMP THEN CURRENT_TIMESTAMP
      ELSE s."currentPeriodEnd"
    END,
    "canceledAt" = COALESCE(s."canceledAt", CURRENT_TIMESTAMP)
WHERE s."id" IN (SELECT "id" FROM duplicate_workspace_subscriptions);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "Subscription"
    WHERE "status" IN ('ACTIVE', 'TRIALING', 'PAST_DUE')
    GROUP BY "workspaceId"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate active Stripe workspace subscriptions must be resolved before applying workspace access constraints';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "WorkspaceMember_single_owner_role_key"
ON "WorkspaceMember"("workspaceId")
WHERE "role" = 'OWNER';

CREATE UNIQUE INDEX IF NOT EXISTS "Subscription_active_workspace_key"
ON "Subscription"("workspaceId")
WHERE "status" IN ('ACTIVE', 'TRIALING', 'PAST_DUE');
