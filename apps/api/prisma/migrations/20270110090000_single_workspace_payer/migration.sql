-- A workspace has one payer: a Stripe subscription of its own, or the billing account that selected it. The unique
-- indexes cover each kind alone. These triggers refuse a new conflict between the two. Rows that are already in conflict
-- stay as they are and can still be updated, because only a person can decide which of two payers goes.
CREATE FUNCTION "refuse_second_workspace_payer"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  has_other_payer BOOLEAN;
BEGIN
  -- Two writers for the same workspace wait for each other, and the second one sees the row of the first.
  PERFORM 1 FROM "Workspace" WHERE "id" = NEW."workspaceId" FOR NO KEY UPDATE;
  IF TG_TABLE_NAME = 'Subscription' THEN
    SELECT EXISTS (
      SELECT 1 FROM "BillingAccountWorkspace"
      WHERE "workspaceId" = NEW."workspaceId" AND ("endsAt" IS NULL OR "endsAt" > (clock_timestamp() AT TIME ZONE 'UTC'))
    ) INTO has_other_payer;
  ELSE
    SELECT EXISTS (
      SELECT 1 FROM "Subscription"
      WHERE "workspaceId" = NEW."workspaceId" AND "provider" = 'STRIPE' AND "stripeSubscriptionId" IS NOT NULL
        AND "status" IN ('ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELED', 'INCOMPLETE', 'UNPAID')
    ) INTO has_other_payer;
  END IF;
  IF has_other_payer THEN
    RAISE EXCEPTION 'The workspace already has a payer'
      USING ERRCODE = 'unique_violation', CONSTRAINT = 'Workspace_single_payer',
        DETAIL = format('Key ("workspaceId")=(%s) already exists.', NEW."workspaceId");
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Subscription_single_payer_insert"
BEFORE INSERT ON "Subscription" FOR EACH ROW
WHEN (NEW."workspaceId" IS NOT NULL AND NEW."provider" = 'STRIPE' AND NEW."stripeSubscriptionId" IS NOT NULL
  AND NEW."status" IN ('ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELED', 'INCOMPLETE', 'UNPAID'))
EXECUTE FUNCTION "refuse_second_workspace_payer"();

-- Only a row that starts to cover a workspace is checked.
CREATE TRIGGER "Subscription_single_payer_update"
BEFORE UPDATE OF "workspaceId", "provider", "stripeSubscriptionId", "status" ON "Subscription" FOR EACH ROW
WHEN (NEW."workspaceId" IS NOT NULL AND NEW."provider" = 'STRIPE' AND NEW."stripeSubscriptionId" IS NOT NULL
  AND NEW."status" IN ('ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELED', 'INCOMPLETE', 'UNPAID')
  AND NOT (OLD."workspaceId" IS NOT DISTINCT FROM NEW."workspaceId" AND OLD."provider" = 'STRIPE' AND OLD."stripeSubscriptionId" IS NOT NULL
    AND OLD."status" IN ('ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELED', 'INCOMPLETE', 'UNPAID')))
EXECUTE FUNCTION "refuse_second_workspace_payer"();

CREATE TRIGGER "BillingAccountWorkspace_single_payer_insert"
BEFORE INSERT ON "BillingAccountWorkspace" FOR EACH ROW
WHEN (NEW."endsAt" IS NULL)
EXECUTE FUNCTION "refuse_second_workspace_payer"();

CREATE TRIGGER "BillingAccountWorkspace_single_payer_update"
BEFORE UPDATE OF "workspaceId", "billingAccountId", "endsAt" ON "BillingAccountWorkspace" FOR EACH ROW
WHEN (NEW."endsAt" IS NULL
  AND (OLD."endsAt" IS NOT NULL OR OLD."workspaceId" <> NEW."workspaceId" OR OLD."billingAccountId" <> NEW."billingAccountId"))
EXECUTE FUNCTION "refuse_second_workspace_payer"();
