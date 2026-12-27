-- CreateTable
CREATE TABLE "AdPulsePurchaseAttributionCredit" (
    "id" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "touchId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "credit" DOUBLE PRECISION NOT NULL,
    "revenueCredit" DOUBLE PRECISION NOT NULL,
    "confidence" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdPulsePurchaseAttributionCredit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdPulsePurchaseAttributionCredit_model_idx" ON "AdPulsePurchaseAttributionCredit"("model");

-- CreateIndex
CREATE INDEX "AdPulsePurchaseAttributionCredit_touchId_model_idx" ON "AdPulsePurchaseAttributionCredit"("touchId", "model");

-- CreateIndex
CREATE UNIQUE INDEX "AdPulsePurchaseAttributionCredit_purchaseId_model_touchId_key" ON "AdPulsePurchaseAttributionCredit"("purchaseId", "model", "touchId");

-- AddForeignKey
ALTER TABLE "AdPulsePurchaseAttributionCredit" ADD CONSTRAINT "AdPulsePurchaseAttributionCredit_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "AdPulsePurchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulsePurchaseAttributionCredit" ADD CONSTRAINT "AdPulsePurchaseAttributionCredit_touchId_fkey" FOREIGN KEY ("touchId") REFERENCES "AdPulseAttributionTouch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
