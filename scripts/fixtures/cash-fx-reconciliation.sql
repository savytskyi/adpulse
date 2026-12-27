-- Add the corrected acceptance cash movements to the disposable funnel browser workspace.
DO $fixture$
DECLARE
  owner_id text := current_setting('fixture.funnel_user');
  workspace_id text := current_setting('fixture.funnel_workspace');
  report_day date := current_setting('fixture.funnel_date')::date + 9;
  prefix text := 'funnel-' || workspace_id || '-';
BEGIN
  IF current_database() <> 'adpulse_demo' OR NOT EXISTS (
    SELECT 1 FROM "Workspace" WHERE id = workspace_id AND "ownerUserId" = owner_id
  ) THEN
    RAISE EXCEPTION 'Cash FX fixture requires a disposable demo workspace';
  END IF;

  INSERT INTO "FxRate" (id, provider, "rateDate", "baseCurrency", "quoteCurrency", rate, "updatedAt")
  VALUES (gen_random_uuid(), 'frankfurter:ECB', report_day - 1, 'USD', 'EUR', 0.79, now()),
    (gen_random_uuid(), 'frankfurter:ECB', report_day, 'USD', 'EUR', 0.80, now()),
    (gen_random_uuid(), 'frankfurter:ECB', report_day, 'JPY', 'EUR', 0.006, now());

  INSERT INTO "PaymentCoverageWindow" ("paymentIntegrationId", generation, "coveredFrom", "coveredUntil")
  SELECT id, generation, report_day - 1, report_day + 1 FROM "PaymentIntegration"
  WHERE id IN (prefix || 'stripe', prefix || 'paddle');

  INSERT INTO "PaymentRecord" (id, "userId", "workspaceId", "paymentIntegrationId", provider, "paymentKind",
    "externalPaymentId", amount, currency, "occurredAt", "updatedAt")
  SELECT prefix || charge, owner_id, workspace_id, prefix || 'stripe', 'stripe', 'one_time',
    prefix || charge, amount, currency, report_day + day_offset + time '08:30', now()
  FROM (VALUES ('fx-earlier', 200, 'USD', -1), ('fx-usd', 100.01, 'USD', 0),
    ('fx-jpy', 1000, 'JPY', 0), ('fx-eur', 0.01, 'EUR', 0)) AS charges(charge, amount, currency, day_offset);

  INSERT INTO "PaymentRefund" (id, "userId", "workspaceId", "paymentIntegrationId", "paymentRecordId", provider,
    "externalRefundId", "externalPaymentId", amount, currency, "occurredAt", state, "updatedAt")
  VALUES (prefix || 'fx-refund', owner_id, workspace_id, prefix || 'stripe', prefix || 'fx-earlier', 'stripe',
    prefix || 'fx-refund', prefix || 'fx-earlier', 150, 'USD', report_day + time '08:31', 'SETTLED', now());
END
$fixture$;
