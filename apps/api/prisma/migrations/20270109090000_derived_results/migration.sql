-- CreateTable
CREATE TABLE "DerivedResult" (
    "workspaceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "variant" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DerivedResult_pkey" PRIMARY KEY ("workspaceId","kind","variant")
);

-- AddForeignKey
ALTER TABLE "DerivedResult" ADD CONSTRAINT "DerivedResult_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
