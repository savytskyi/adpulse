-- Move billing provider identity and complimentary AdPulse access to workspace scope.
ALTER TABLE "Workspace" ADD COLUMN "stripeCustomerId" TEXT;
ALTER TABLE "Workspace" ADD COLUMN "complimentaryAccessUntil" TIMESTAMP(3);

UPDATE "Workspace" AS workspace
SET "complimentaryAccessUntil" = app_user."complimentaryAccessUntil"
FROM "User" AS app_user
WHERE workspace."ownerUserId" = app_user."id"
  AND app_user."complimentaryAccessUntil" IS NOT NULL;

WITH owner_workspace_counts AS (
  SELECT "ownerUserId", COUNT(*) AS workspace_count
  FROM "Workspace"
  GROUP BY "ownerUserId"
),
owner_stripe_workspace_counts AS (
  SELECT workspace."ownerUserId", COUNT(DISTINCT subscription."workspaceId") AS stripe_workspace_count
  FROM "Workspace" AS workspace
  JOIN "Subscription" AS subscription
    ON subscription."workspaceId" = workspace."id"
   AND subscription."provider" = 'STRIPE'
  GROUP BY workspace."ownerUserId"
)
UPDATE "Workspace" AS workspace
SET "stripeCustomerId" = app_user."stripeCustomerId"
FROM "User" AS app_user
JOIN owner_workspace_counts AS workspace_counts
  ON workspace_counts."ownerUserId" = app_user."id"
LEFT JOIN owner_stripe_workspace_counts AS stripe_workspace_counts
  ON stripe_workspace_counts."ownerUserId" = app_user."id"
WHERE workspace."ownerUserId" = app_user."id"
  AND app_user."stripeCustomerId" IS NOT NULL
  AND (
    workspace_counts.workspace_count = 1
    OR (
      COALESCE(stripe_workspace_counts.stripe_workspace_count, 0) = 1
      AND EXISTS (
        SELECT 1
        FROM "Subscription" AS subscription
        WHERE subscription."workspaceId" = workspace."id"
          AND subscription."provider" = 'STRIPE'
      )
    )
  );

CREATE UNIQUE INDEX "Workspace_stripeCustomerId_key" ON "Workspace"("stripeCustomerId");
