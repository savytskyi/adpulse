-- Ensure OrganicSocialDailyMetric unique index uses Prisma's expected truncated name.
DO $$
BEGIN
  IF to_regclass('"OrganicSocialDailyMetric_userId_provider_externalAccountId__key"') IS NULL THEN
    IF to_regclass('"OrganicSocialDailyMetric_userId_provider_externalAccountId_date_key"') IS NOT NULL THEN
      ALTER INDEX "OrganicSocialDailyMetric_userId_provider_externalAccountId_date_key" RENAME TO "OrganicSocialDailyMetric_userId_provider_externalAccountId__key";
    ELSIF to_regclass('"OrganicSocialDailyMetric_userId_provider_externalAccountId_date"') IS NOT NULL THEN
      ALTER INDEX "OrganicSocialDailyMetric_userId_provider_externalAccountId_date" RENAME TO "OrganicSocialDailyMetric_userId_provider_externalAccountId__key";
    ELSE
      RAISE EXCEPTION 'Missing OrganicSocialDailyMetric unique index; expected target or legacy index name';
    END IF;
  END IF;
END;
$$;
