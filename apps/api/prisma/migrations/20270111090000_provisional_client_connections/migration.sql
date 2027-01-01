ALTER TABLE "PlatformConnection" ADD COLUMN "importedAccountIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "ConnectionInvitationStep" ADD COLUMN "encryptedAuthorization" TEXT, ADD COLUMN "authorizationExpiresAt" TIMESTAMP(3);
CREATE INDEX "ConnectionInvitationStep_authorizationExpiresAt_idx" ON "ConnectionInvitationStep"("authorizationExpiresAt");

-- Until now a sign-in by invitation was stored before its accounts were chosen. Where the person finished the choice, the
-- selected accounts become the limit. Everywhere else nobody agreed to anything, so the credentials go.
UPDATE "PlatformConnection" connection SET "importedAccountIds" = ARRAY(
  SELECT account."externalAccountId" FROM "AdAccount" account
  WHERE account."platformConnectionId" = connection."id" AND account."isSelected" AND account."status" = 'ACTIVE' ORDER BY 1)
WHERE connection."importsSelectedOnly" AND EXISTS (
  SELECT 1 FROM "ConnectionInvitationStep" step JOIN "ConnectionInvitation" invitation ON invitation."id" = step."invitationId"
  WHERE invitation."workspaceId" = connection."workspaceId" AND step."connector" = lower(connection."platform"::TEXT) AND step."status" = 'COMPLETED');

UPDATE "PlatformConnection" SET "externalUserId" = NULL, "encryptedAccessToken" = NULL, "encryptedRefreshToken" = NULL, "tokenExpiresAt" = NULL,
  "status" = 'DISCONNECTED', "reconnectRequiredAt" = NULL, "lastSyncedAt" = NULL, "metadata" = NULL, "credentialRevision" = "credentialRevision" + 1
WHERE "importsSelectedOnly" AND "importedAccountIds" = ARRAY[]::TEXT[];

UPDATE "AdAccount" account SET "isSelected" = false, "status" = 'DISABLED' FROM "PlatformConnection" connection
WHERE connection."id" = account."platformConnectionId" AND connection."importsSelectedOnly" AND account."externalAccountId" <> ALL (connection."importedAccountIds");

-- Instagram keeps the same limit in the sign-in that it shares with Facebook Pages.
UPDATE "SocialAudienceAuthConnection" auth SET "metadata" = jsonb_set(auth."metadata"::JSONB, '{importsSelectedOnly}', jsonb_build_object('instagram', (
  SELECT coalesce(jsonb_agg(source."externalAccountId" ORDER BY source."externalAccountId"), '[]'::JSONB) FROM "SocialAudienceConnection" source
  WHERE source."authConnectionId" = auth."id" AND source."provider" = 'INSTAGRAM' AND source."isSelected" AND source."status" <> 'DISCONNECTED'
    AND EXISTS (
      SELECT 1 FROM "ConnectionInvitationStep" step JOIN "ConnectionInvitation" invitation ON invitation."id" = step."invitationId"
      WHERE invitation."workspaceId" = auth."workspaceId" AND step."connector" = 'instagram' AND step."status" = 'COMPLETED'))))
WHERE auth."provider" = 'meta' AND jsonb_typeof(auth."metadata"::JSONB -> 'importsSelectedOnly') = 'array' AND auth."metadata"::JSONB -> 'importsSelectedOnly' ? 'instagram';

UPDATE "SocialAudienceConnection" source SET "isSelected" = false, "encryptedAccessToken" = NULL, "encryptedRefreshToken" = NULL, "tokenExpiresAt" = NULL,
  "status" = 'DISCONNECTED', "lastSyncedAt" = NULL, "reconnectRequiredAt" = NULL
FROM "SocialAudienceAuthConnection" auth
WHERE auth."id" = source."authConnectionId" AND source."provider" = 'INSTAGRAM' AND auth."metadata"::JSONB -> 'importsSelectedOnly' ? 'instagram'
  AND NOT auth."metadata"::JSONB -> 'importsSelectedOnly' -> 'instagram' ? source."externalAccountId";

UPDATE "SocialAudienceAuthConnection" auth SET "externalUserId" = NULL, "encryptedAccessToken" = NULL, "encryptedRefreshToken" = NULL, "tokenExpiresAt" = NULL,
  "status" = 'DISCONNECTED', "lastSyncedAt" = NULL, "reconnectRequiredAt" = NULL, "metadata" = NULL
WHERE auth."provider" = 'meta' AND auth."metadata"::JSONB -> 'importsSelectedOnly' -> 'instagram' = '[]'::JSONB
  AND NOT EXISTS (SELECT 1 FROM "SocialAudienceConnection" source WHERE source."authConnectionId" = auth."id" AND source."status" <> 'DISCONNECTED');

UPDATE "ConnectionInvitationStep" SET "status" = 'PENDING', "connectionKey" = NULL WHERE "status" = 'CHOOSING_ACCOUNTS';
