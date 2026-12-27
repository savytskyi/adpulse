-- Additive only. No existing row changes, and v1 attribution rows stay as they are.

-- The share of one conversion that each interaction earned.
CREATE TABLE "attributed_conversion_credits" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "attributed_conversion_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "touchpoint_id" TEXT,
    "source" TEXT NOT NULL,
    "ad_platform" TEXT,
    "ad_account_id" TEXT,
    "campaign_id" TEXT,
    "ad_id" TEXT,
    "touch_time" TIMESTAMP(3),
    "share" DECIMAL(13,12) NOT NULL,
    "revenue_amount" DECIMAL(18,6) NOT NULL,

    CONSTRAINT "attributed_conversion_credits_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "attributed_conversion_credits_conversion_position_key"
ON "attributed_conversion_credits"("attributed_conversion_id", "position");

CREATE INDEX "attributed_conversion_credits_touchpoint_id_idx"
ON "attributed_conversion_credits"("touchpoint_id");

ALTER TABLE "attributed_conversion_credits" ADD CONSTRAINT "attributed_conversion_credits_conversion_id_fkey"
FOREIGN KEY ("attributed_conversion_id") REFERENCES "attributed_conversions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "attributed_conversion_credits" ADD CONSTRAINT "attributed_conversion_credits_touchpoint_id_fkey"
FOREIGN KEY ("touchpoint_id") REFERENCES "AdPulseAttributionTouch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- mobile, tablet or desktop. Earlier visits stay null and use the device of their page view event.
ALTER TABLE "SmartLinkPageVisit" ADD COLUMN "device" TEXT;
