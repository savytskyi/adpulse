-- Apply only to a disposable verification workspace. Set the three session parameters first.
DO $fixture$
DECLARE
  owner_id text := current_setting('fixture.funnel_user');
  workspace_id text := current_setting('fixture.funnel_workspace');
  anchor date := current_setting('fixture.funnel_date')::date;
  prefix text := 'funnel-' || workspace_id || '-';
BEGIN
  IF current_database() NOT IN ('adpulse_demo', 'adpulse_test') OR NOT EXISTS (
    SELECT 1 FROM "Workspace" WHERE id = workspace_id AND "ownerUserId" = owner_id
  ) THEN
    RAISE EXCEPTION 'Funnel fixture requires a disposable workspace';
  END IF;

  INSERT INTO "SocialAudienceAuthConnection" (id, "userId", "workspaceId", provider, status, metadata, "updatedAt")
  VALUES (prefix || 'auth', owner_id, workspace_id, 'instagram', 'CONNECTED', '{"source":"mock"}', now());
  INSERT INTO "SocialAudienceConnection" (id, "userId", "workspaceId", "authConnectionId", provider,
    "externalAccountId", "externalAccountName", "isSelected", status, "updatedAt")
  VALUES (prefix || 'instagram', owner_id, workspace_id, prefix || 'auth', 'INSTAGRAM',
    'fixture-instagram', 'Funnel fixture Instagram', true, 'CONNECTED', now());

  INSERT INTO "SocialAudienceDailyMetric" (id, "userId", "workspaceId", "socialAudienceConnectionId", provider,
    "externalAccountId", date, "audienceCountEndOfDay", "netNewAudience", joins, leaves, "rawPayload", "updatedAt")
  SELECT prefix || 'day-' || day, owner_id, workspace_id, prefix || 'instagram', 'INSTAGRAM', 'fixture-instagram',
    anchor + day, ending, net, gained, lost, CASE WHEN gained IS NOT NULL
      THEN jsonb_build_object('movementMetricStatus', 'exact', 'newAudience', gained, 'audienceLoss', lost)
      ELSE '{}'::jsonb END, now()
  FROM (VALUES (-1, 100, 0, 0, 0), (0, 101, 1, 10, 9), (1, 101, 0, 4, 4),
    (2, 98, -3, 2, 5), (3, 95, -3, NULL, NULL)) AS movement(day, ending, net, gained, lost);

  INSERT INTO "PaymentIntegration" (id, "userId", "workspaceId", provider, status, "lastSyncedAt", "updatedAt")
  VALUES (prefix || 'stripe', owner_id, workspace_id, 'STRIPE', 'CONNECTED', now(), now()),
    (prefix || 'paddle', owner_id, workspace_id, 'PADDLE', 'CONNECTED', now(), now());
  INSERT INTO "PaymentCoverageWindow" ("paymentIntegrationId", generation, "coveredFrom", "coveredUntil")
  SELECT id, generation, anchor - 1, anchor + 5 FROM "PaymentIntegration"
  WHERE id IN (prefix || 'stripe', prefix || 'paddle');

  INSERT INTO "PaymentRecord" (id, "userId", "workspaceId", "paymentIntegrationId", provider, "paymentKind",
    "externalPaymentId", amount, currency, "occurredAt", "updatedAt")
  SELECT prefix || payment, owner_id, workspace_id, prefix || provider, provider, 'one_time',
    prefix || payment, amount, 'EUR', anchor + day + time '12:00', now()
  FROM (VALUES ('prior', 'stripe', -1, 120), ('current', 'stripe', 0, 20),
    ('equal', 'stripe', 1, 10), ('mixed', 'paddle', 3, 50)) AS charges(payment, provider, day, amount);

  INSERT INTO "PaymentRefund" (id, "userId", "workspaceId", "paymentIntegrationId", "paymentRecordId", provider,
    "externalRefundId", "externalPaymentId", amount, currency, "occurredAt", state, "updatedAt")
  SELECT prefix || 'refund-' || day || '-' || state, owner_id, workspace_id, prefix || 'stripe', prefix || payment,
    'stripe', prefix || 'refund-' || day || '-' || state, prefix || payment, amount, 'EUR',
    anchor + day + time '23:59:59', state, now()
  FROM (VALUES ('prior', 0, 100, 'SETTLED'), ('current', 0, 15, 'PENDING'), ('equal', 1, 10, 'SETTLED'),
    ('prior', 2, 7, 'SETTLED'), ('prior', 3, 10, 'SETTLED')) AS refunds(payment, day, amount, state);
END
$fixture$;
