CREATE TABLE "BillingAccount" (
  "id" TEXT NOT NULL,
  "ownerUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BillingAccount_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BillingAccount_ownerUserId_fkey" FOREIGN KEY ("ownerUserId")
    REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "BillingAccount_ownerUserId_key" ON "BillingAccount"("ownerUserId");

CREATE TABLE "BillingAccountWorkspace" (
  "workspaceId" TEXT NOT NULL,
  "billingAccountId" TEXT NOT NULL,
  "activatedAt" TIMESTAMP(3),
  "endsAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BillingAccountWorkspace_pkey" PRIMARY KEY ("workspaceId"),
  CONSTRAINT "BillingAccountWorkspace_workspaceId_fkey" FOREIGN KEY ("workspaceId")
    REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "BillingAccountWorkspace_billingAccountId_fkey" FOREIGN KEY ("billingAccountId")
    REFERENCES "BillingAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "BillingAccountWorkspace_billingAccountId_idx" ON "BillingAccountWorkspace"("billingAccountId");

-- Existing rows keep their workspace, so nothing changes for them.
ALTER TABLE "Subscription" ALTER COLUMN "workspaceId" DROP NOT NULL;
ALTER TABLE "Subscription" ADD COLUMN "billingAccountId" TEXT;
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_billingAccountId_fkey" FOREIGN KEY ("billingAccountId")
  REFERENCES "BillingAccount"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_workspace_or_billing_account_check"
  CHECK ("workspaceId" IS NOT NULL OR "billingAccountId" IS NOT NULL);
CREATE INDEX "Subscription_billingAccountId_idx" ON "Subscription"("billingAccountId");

-- The statuses are those of "Subscription_active_workspace_key".
CREATE UNIQUE INDEX "Subscription_active_billing_account_key"
ON "Subscription"("billingAccountId")
WHERE "workspaceId" IS NULL
  AND "status" IN ('ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELED', 'INCOMPLETE', 'UNPAID');
