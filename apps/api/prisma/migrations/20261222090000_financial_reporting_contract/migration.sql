-- Records dates on which the FX source is known to have published no rate for a pair.
-- Additive only. Rows appear when a provider response shows a later publication.
CREATE TABLE "FxNonPublicationDate" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "rateDate" TIMESTAMP(3) NOT NULL,
    "baseCurrency" TEXT NOT NULL,
    "quoteCurrency" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FxNonPublicationDate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FxNonPublicationDate_pair_date_key"
ON "FxNonPublicationDate"("provider", "rateDate", "baseCurrency", "quoteCurrency");

-- Keeps the ad platform's own conversion value beside attributed revenue. Older rows stay null.
ALTER TABLE "ReportCampaignRow" ADD COLUMN "providerConversionValue" DOUBLE PRECISION;
