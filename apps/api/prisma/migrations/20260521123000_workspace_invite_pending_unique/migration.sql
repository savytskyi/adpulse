CREATE UNIQUE INDEX IF NOT EXISTS "WorkspaceInvitation_workspace_pending_email_key"
ON "WorkspaceInvitation"("workspaceId", lower("email"))
WHERE "status" = 'PENDING';
