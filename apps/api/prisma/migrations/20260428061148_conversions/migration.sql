-- CreateTable
CREATE TABLE "attributed_conversions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "conversion_event_id" TEXT NOT NULL,
    "revenue_amount" DECIMAL(18,6) NOT NULL,
    "currency" TEXT NOT NULL,
    "attribution_model" TEXT NOT NULL,
    "attribution_model_version" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "campaign_id" TEXT,
    "ad_id" TEXT,
    "touchpoint_id" TEXT,
    "conversion_time" TIMESTAMP(3) NOT NULL,
    "attributed_touch_time" TIMESTAMP(3),
    "attribution_window_days" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attributed_conversions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "attributed_conversions_project_id_conversion_time_idx" ON "attributed_conversions"("project_id", "conversion_time");

-- CreateIndex
CREATE INDEX "attributed_conversions_user_id_idx" ON "attributed_conversions"("user_id");

-- CreateIndex
CREATE INDEX "attributed_conversions_campaign_id_idx" ON "attributed_conversions"("campaign_id");

-- CreateIndex
CREATE INDEX "attributed_conversions_source_idx" ON "attributed_conversions"("source");

-- CreateIndex
CREATE UNIQUE INDEX "attributed_conversions_conversion_event_model_version_key" ON "attributed_conversions"("conversion_event_id", "attribution_model", "attribution_model_version");

-- AddForeignKey
ALTER TABLE "attributed_conversions" ADD CONSTRAINT "attributed_conversions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attributed_conversions" ADD CONSTRAINT "attributed_conversions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "AdPulseIdentityProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attributed_conversions" ADD CONSTRAINT "attributed_conversions_conversion_event_id_fkey" FOREIGN KEY ("conversion_event_id") REFERENCES "AdPulseEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attributed_conversions" ADD CONSTRAINT "attributed_conversions_touchpoint_id_fkey" FOREIGN KEY ("touchpoint_id") REFERENCES "AdPulseAttributionTouch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
