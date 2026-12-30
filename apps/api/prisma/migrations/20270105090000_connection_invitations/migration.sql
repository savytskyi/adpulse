ALTER TABLE "PlatformConnection" ADD COLUMN "importsSelectedOnly" BOOLEAN NOT NULL DEFAULT false;

CREATE TYPE "ConnectionInvitationStepStatus" AS ENUM ('PENDING', 'CHOOSING_ACCOUNTS', 'COMPLETED');

CREATE TABLE "ConnectionInvitation" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "issuedByUserId" TEXT NOT NULL,
  "requesterName" VARCHAR(120) NOT NULL,
  "recipientEmail" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "acceptedByUserId" TEXT,
  "acceptedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "declinedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ConnectionInvitation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ConnectionInvitation_workspaceId_fkey" FOREIGN KEY ("workspaceId")
    REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ConnectionInvitation_issuedByUserId_fkey" FOREIGN KEY ("issuedByUserId")
    REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ConnectionInvitation_acceptedByUserId_fkey" FOREIGN KEY ("acceptedByUserId")
    REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ConnectionInvitation_tokenHash_key" ON "ConnectionInvitation"("tokenHash");
CREATE INDEX "ConnectionInvitation_workspaceId_createdAt_idx" ON "ConnectionInvitation"("workspaceId", "createdAt");
CREATE INDEX "ConnectionInvitation_recipientEmail_idx" ON "ConnectionInvitation"("recipientEmail");
CREATE INDEX "ConnectionInvitation_issuedByUserId_idx" ON "ConnectionInvitation"("issuedByUserId");
CREATE INDEX "ConnectionInvitation_acceptedByUserId_idx" ON "ConnectionInvitation"("acceptedByUserId");

CREATE TABLE "ConnectionInvitationStep" (
  "id" TEXT NOT NULL,
  "invitationId" TEXT NOT NULL,
  "connector" TEXT NOT NULL,
  "status" "ConnectionInvitationStepStatus" NOT NULL DEFAULT 'PENDING',
  "stateHash" TEXT,
  "stateExpiresAt" TIMESTAMP(3),
  "stateUsedAt" TIMESTAMP(3),
  "connectionKey" TEXT,
  "problem" TEXT,
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ConnectionInvitationStep_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ConnectionInvitationStep_invitationId_fkey" FOREIGN KEY ("invitationId")
    REFERENCES "ConnectionInvitation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ConnectionInvitationStep_stateHash_key" ON "ConnectionInvitationStep"("stateHash");
CREATE UNIQUE INDEX "ConnectionInvitationStep_invitationId_connector_key" ON "ConnectionInvitationStep"("invitationId", "connector");
