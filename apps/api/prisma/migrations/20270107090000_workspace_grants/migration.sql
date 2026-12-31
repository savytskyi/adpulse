-- AlterTable
ALTER TABLE "ClientReport" ADD COLUMN "clientVisibleAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ClientReportShare" ADD COLUMN "requestedByUserId" TEXT;

-- CreateTable
CREATE TABLE "WorkspaceGrant" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "workspaceId" TEXT,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceGrantInvitation" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "workspaceIds" TEXT[],
    "tokenHash" TEXT NOT NULL,
    "invitedByUserId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceGrantInvitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceGrantEvent" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "workspaceId" TEXT,
    "actorUserId" TEXT NOT NULL,
    "subjectUserId" TEXT,
    "action" TEXT NOT NULL,
    "fromRole" TEXT,
    "toRole" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceGrantEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkspaceGrant_userId_idx" ON "WorkspaceGrant"("userId");

-- CreateIndex
CREATE INDEX "WorkspaceGrant_ownerUserId_idx" ON "WorkspaceGrant"("ownerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceGrant_workspaceId_userId_key" ON "WorkspaceGrant"("workspaceId", "userId");

-- One grant without a workspace per owner and person. Prisma cannot express a partial index.
CREATE UNIQUE INDEX "WorkspaceGrant_ownerUserId_userId_all_key" ON "WorkspaceGrant"("ownerUserId", "userId") WHERE "workspaceId" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceGrantInvitation_tokenHash_key" ON "WorkspaceGrantInvitation"("tokenHash");

-- CreateIndex
CREATE INDEX "WorkspaceGrantInvitation_ownerUserId_idx" ON "WorkspaceGrantInvitation"("ownerUserId");

-- CreateIndex
CREATE INDEX "WorkspaceGrantInvitation_invitedByUserId_idx" ON "WorkspaceGrantInvitation"("invitedByUserId");

-- CreateIndex
CREATE INDEX "WorkspaceGrantEvent_ownerUserId_createdAt_idx" ON "WorkspaceGrantEvent"("ownerUserId", "createdAt");

-- CreateIndex
CREATE INDEX "WorkspaceGrantEvent_workspaceId_idx" ON "WorkspaceGrantEvent"("workspaceId");

-- AddForeignKey
ALTER TABLE "WorkspaceGrant" ADD CONSTRAINT "WorkspaceGrant_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceGrant" ADD CONSTRAINT "WorkspaceGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceGrant" ADD CONSTRAINT "WorkspaceGrant_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceGrantInvitation" ADD CONSTRAINT "WorkspaceGrantInvitation_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceGrantInvitation" ADD CONSTRAINT "WorkspaceGrantInvitation_invitedByUserId_fkey" FOREIGN KEY ("invitedByUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceGrantEvent" ADD CONSTRAINT "WorkspaceGrantEvent_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceGrantEvent" ADD CONSTRAINT "WorkspaceGrantEvent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
