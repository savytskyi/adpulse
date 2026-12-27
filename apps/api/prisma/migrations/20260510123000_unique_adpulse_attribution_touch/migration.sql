-- Consolidate duplicate attribution touches before enforcing idempotency.
CREATE TEMP TABLE "_adpulse_duplicate_attribution_touches" AS
WITH ranked_touches AS (
    SELECT
        "id",
        FIRST_VALUE("id") OVER (
            PARTITION BY "profileId", "fingerprint"
            ORDER BY "createdAt" ASC, "id" ASC
        ) AS "keepId",
        ROW_NUMBER() OVER (
            PARTITION BY "profileId", "fingerprint"
            ORDER BY "createdAt" ASC, "id" ASC
        ) AS "rank"
    FROM "AdPulseAttributionTouch"
)
SELECT "id" AS "duplicateId", "keepId"
FROM ranked_touches
WHERE "rank" > 1;

UPDATE "SmartLinkPageVisit" AS target
SET "attributionTouchId" = duplicates."keepId"
FROM "_adpulse_duplicate_attribution_touches" AS duplicates
WHERE target."attributionTouchId" = duplicates."duplicateId";

UPDATE "SmartLinkTrackingToken" AS target
SET "attributionTouchId" = duplicates."keepId"
FROM "_adpulse_duplicate_attribution_touches" AS duplicates
WHERE target."attributionTouchId" = duplicates."duplicateId";

UPDATE "Conversation" AS target
SET "attributionTouchId" = duplicates."keepId"
FROM "_adpulse_duplicate_attribution_touches" AS duplicates
WHERE target."attributionTouchId" = duplicates."duplicateId";

UPDATE "AdPulsePurchase" AS target
SET "attributedTouchId" = duplicates."keepId"
FROM "_adpulse_duplicate_attribution_touches" AS duplicates
WHERE target."attributedTouchId" = duplicates."duplicateId";

CREATE TEMP TABLE "_adpulse_duplicate_attribution_credit_deletes" AS
WITH remapped_credits AS (
    SELECT
        credit."id",
        ROW_NUMBER() OVER (
            PARTITION BY credit."purchaseId", credit."model", COALESCE(duplicates."keepId", credit."touchId")
            ORDER BY
                CASE WHEN duplicates."duplicateId" IS NULL THEN 0 ELSE 1 END,
                credit."createdAt" ASC,
                credit."id" ASC
        ) AS "rank"
    FROM "AdPulsePurchaseAttributionCredit" AS credit
    LEFT JOIN "_adpulse_duplicate_attribution_touches" AS duplicates
        ON credit."touchId" = duplicates."duplicateId"
    WHERE credit."touchId" IN (
        SELECT "duplicateId" FROM "_adpulse_duplicate_attribution_touches"
        UNION
        SELECT "keepId" FROM "_adpulse_duplicate_attribution_touches"
    )
)
SELECT "id"
FROM remapped_credits
WHERE "rank" > 1;

DELETE FROM "AdPulsePurchaseAttributionCredit" AS credit
USING "_adpulse_duplicate_attribution_credit_deletes" AS deletes
WHERE credit."id" = deletes."id";

UPDATE "AdPulsePurchaseAttributionCredit" AS target
SET "touchId" = duplicates."keepId"
FROM "_adpulse_duplicate_attribution_touches" AS duplicates
WHERE target."touchId" = duplicates."duplicateId";

UPDATE "AdPulsePurchaseJourneyStep" AS target
SET "touchId" = duplicates."keepId"
FROM "_adpulse_duplicate_attribution_touches" AS duplicates
WHERE target."touchId" = duplicates."duplicateId";

UPDATE "AdPulseEvent" AS target
SET "attributionTouchId" = duplicates."keepId"
FROM "_adpulse_duplicate_attribution_touches" AS duplicates
WHERE target."attributionTouchId" = duplicates."duplicateId";

UPDATE "attributed_conversions" AS target
SET "touchpoint_id" = duplicates."keepId"
FROM "_adpulse_duplicate_attribution_touches" AS duplicates
WHERE target."touchpoint_id" = duplicates."duplicateId";

DELETE FROM "AdPulseAttributionTouch" AS target
USING "_adpulse_duplicate_attribution_touches" AS duplicates
WHERE target."id" = duplicates."duplicateId";

-- CreateIndex
CREATE UNIQUE INDEX "AdPulseAttributionTouch_profileId_fingerprint_key" ON "AdPulseAttributionTouch"("profileId", "fingerprint");

DROP TABLE "_adpulse_duplicate_attribution_credit_deletes";
DROP TABLE "_adpulse_duplicate_attribution_touches";
