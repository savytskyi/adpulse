CREATE TABLE "MemberDigest" (
  "userId" TEXT NOT NULL,
  "isEnabled" BOOLEAN NOT NULL DEFAULT false,
  "timezone" TEXT NOT NULL,
  "deliveryTime" TEXT NOT NULL,
  "lastSlot" TEXT,
  "lastStatus" "ScheduledReportDeliveryStatus",
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "attemptedAt" TIMESTAMP(3),
  "retryAt" TIMESTAMP(3),
  "lastDeliveredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MemberDigest_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "MemberDigest_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "MemberDigest_isEnabled_idx" ON "MemberDigest"("isEnabled");
