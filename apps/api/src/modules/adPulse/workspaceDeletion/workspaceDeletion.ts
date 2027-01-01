import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { withProviderSignal, withProviderWorkspace } from '../../../lib/providerRequests';
import { NotFoundError } from '../../../middleware/errorHandler';
import { sameEmail } from '../../../services/userEmail';
import { serverExtension } from '../../../serverExtension';
import { messagingSubscriptionService } from '../conversations/messagingSubscriptionService';
import { shopifyPaymentService } from '../payments/shopifyPaymentService';
import { stripePaymentService } from '../payments/stripePaymentService';
import { eraseProviderCredentials, eraseWorkspaceCredentials } from './credentialErasure';
import { requestDeletion, type DeletionReason, type LedgerEntry } from '../lifecycle/deletionLedger';
import { readProviderGrants, revokeProviderGrants, type ProviderGrant, type RevocationResult } from '../lifecycle/grantRevocation';
import { findProviderPolicy } from '../lifecycle/retentionPolicies';

type Tx = Prisma.TransactionClient;

const REMOTE_CLEANUP_TIMEOUT_MS = 15_000;

/** Everything that has to be true at once: no access, no credentials, no running jobs, and a record of what is still to do. */
async function closeWorkspace(tx: Tx, workspaceId: string, reason: DeletionReason): Promise<ProviderGrant[]> {
  await tx.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId} FOR UPDATE`;
  const grants = await readProviderGrants(tx, { workspaceId });
  await eraseWorkspaceCredentials(tx, workspaceId);
  await tx.workspaceMember.deleteMany({ where: { workspaceId } });
  await tx.workspaceGrant.deleteMany({ where: { workspaceId } });
  await tx.clientPortal.deleteMany({ where: { workspaceId } });
  await tx.clientPortalDomain.deleteMany({ where: { workspaceId } });
  await tx.clientPortalSession.deleteMany({ where: { workspaceId } });
  await tx.reportConfig.updateMany({ where: { workspaceId }, data: { isEnabled: false } });
  await tx.smartLinkPage.updateMany({ where: { workspaceId }, data: { status: 'ARCHIVED', revision: { increment: 1 } } });
  const now = new Date();
  await tx.workspace.update({
    where: { id: workspaceId }, data: { deletionRequestedAt: now, name: 'Deleted workspace', domainRatingTarget: null },
  });
  await requestDeletion(tx, { kind: 'WORKSPACE', subjectId: workspaceId, reason, credentialsErasedAt: now });
  return grants;
}

/**
 * Removes the webhooks that AdPulse created in the customer's own accounts. It needs the credentials, so it runs before
 * they are erased. A provider that does not answer in time cannot stop the deletion.
 */
async function removeRemoteWebhooks(workspaces: Array<{ id: string; ownerUserId: string }>) {
  const signal = AbortSignal.timeout(REMOTE_CLEANUP_TIMEOUT_MS);
  const cleanup = Promise.allSettled(workspaces.map(({ id, ownerUserId }) => withProviderWorkspace(id, () => withProviderSignal(signal, async () => {
    const scope = { userId: ownerUserId, workspaceId: id };
    const [payments, messaging] = await Promise.all([
      prisma.paymentIntegration.findMany({
        where: { workspaceId: id, provider: { in: ['STRIPE', 'SHOPIFY'] }, encryptedApiKey: { not: null } }, select: { provider: true },
      }),
      prisma.messagingConnection.findMany({ where: { workspaceId: id }, select: { provider: true }, distinct: ['provider'] }),
    ]);
    const steps = await Promise.allSettled([
      ...payments.map(({ provider }) => (provider === 'STRIPE' ? stripePaymentService : shopifyPaymentService).disconnect(scope)),
      ...messaging.map(({ provider }) => messagingSubscriptionService.disconnectMessagingProvider(scope, provider)),
    ]);
    const failed = steps.filter(({ status }) => status === 'rejected').length;
    if (failed) logger.warn('workspace_remote_webhook_cleanup_failed', { workspaceId: id, failedCount: failed });
  }))));
  await Promise.race([cleanup, new Promise<void>((resolve) => { setTimeout(resolve, REMOTE_CLEANUP_TIMEOUT_MS).unref(); })]);
}

/** Asks the edition before anything is changed. Whatever it has to look up happens here, while no transaction is open. */
export async function assertDeletable(target: { workspaceId: string } | { userId: string }): Promise<void> {
  const { entitlements } = serverExtension();
  await entitlements.prepareDeletion?.(target);
  await entitlements.assertDeletable(prisma, target);
}

/** The owner loses access at once. The rows follow in the background, see lifecycleWorker.ts. */
export async function deleteWorkspace(workspaceId: string, ownerUserId: string): Promise<RevocationResult[]> {
  await assertDeletable({ workspaceId });
  await removeRemoteWebhooks([{ id: workspaceId, ownerUserId }]);
  const grants = await prisma.$transaction(async (tx) => {
    const workspace = await tx.workspace.findFirst({ where: { id: workspaceId, ownerUserId, deletionRequestedAt: null }, select: { id: true } });
    if (!workspace) throw new NotFoundError('Workspace not found');
    await serverExtension().entitlements.assertDeletable(tx, { workspaceId });
    return closeWorkspace(tx, workspaceId, 'owner_request');
  }, { timeout: 30_000 });
  return revokeProviderGrants(grants);
}

/** Removes the person: no name, contact detail, sign-in or session stays. The empty row keeps old charges consistent. */
async function eraseUser(tx: Tx, userId: string) {
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, deletedAt: true } });
  await tx.workspaceMember.deleteMany({ where: { userId } });
  await tx.workspaceGrant.deleteMany({ where: { OR: [{ userId }, { ownerUserId: userId }] } });
  await tx.workspaceGrantInvitation.deleteMany({
    where: { OR: [{ ownerUserId: userId }, { invitedByUserId: userId }, ...(user.email ? [{ email: sameEmail(user.email) }] : [])] },
  });
  await tx.workspaceGrantEvent.deleteMany({ where: { ownerUserId: userId } });
  if (user.email) await tx.workspaceInvitation.deleteMany({ where: { email: sameEmail(user.email) } });
  await tx.connectionInvitation.deleteMany({
    where: { OR: [{ acceptedByUserId: userId }, ...(user.email ? [{ recipientEmail: sameEmail(user.email) }] : [])] },
  });
  await tx.refreshTokenSession.deleteMany({ where: { userId } });
  await tx.clientPortalSession.deleteMany({ where: { userId } });
  await tx.emailVerification.deleteMany({ where: { userId } });
  await tx.paymentMethod.deleteMany({ where: { userId } });
  await tx.supportRequest.deleteMany({ where: { userId } });
  await tx.memberDigest.deleteMany({ where: { userId } });
  await tx.reportBrand.deleteMany({ where: { ownerUserId: userId } });
  // Incidents belong to the workspace and stay. Only the references to this person go.
  await tx.incident.updateMany({ where: { assigneeUserId: userId }, data: { assigneeUserId: null } });
  await tx.incidentEvent.updateMany({ where: { actorUserId: userId }, data: { actorUserId: null } });
  await tx.incidentNotice.deleteMany({ where: { recipientKey: userId } });
  await tx.alertPolicy.updateMany({ where: { escalationUserId: userId }, data: { escalationUserId: null } });
  await tx.$executeRaw`UPDATE "AlertPolicy" SET "recipientUserIds" = array_remove("recipientUserIds", ${userId}) WHERE ${userId} = ANY("recipientUserIds")`;
  await tx.user.update({
    where: { id: userId },
    data: {
      isDeleted: true, deletedAt: user.deletedAt || new Date(), isActive: false, isStaff: false, tokenVersion: { increment: 1 },
      name: 'Deleted user', email: null, phoneNumber: null, googleId: null, appleId: null, facebookId: null, bio: null,
      birthdate: null, passwordHash: null, profilePhotoUrl: null, emailVerified: false, emailVerifiedAt: null,
    },
  });
}

async function closeAccount(tx: Tx, userId: string, reason: DeletionReason) {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  const owned = await tx.workspace.findMany({ where: { ownerUserId: userId, deletionRequestedAt: null }, select: { id: true } });
  const grants: ProviderGrant[] = [];
  for (const { id } of owned) grants.push(...await closeWorkspace(tx, id, reason));
  await eraseUser(tx, userId);
  await requestDeletion(tx, { kind: 'ACCOUNT', subjectId: userId, reason, credentialsErasedAt: new Date() });
  return grants;
}

export async function deleteUserAccount(userId: string): Promise<RevocationResult[]> {
  await assertDeletable({ userId });
  const owned = await prisma.workspace.findMany({
    where: { ownerUserId: userId, deletionRequestedAt: null }, select: { id: true, ownerUserId: true },
  });
  await removeRemoteWebhooks(owned);
  const grants = await prisma.$transaction(async (tx) => {
    await serverExtension().entitlements.assertDeletable(tx, { userId });
    return closeAccount(tx, userId, 'account_deleted');
  }, { timeout: 60_000 });
  return revokeProviderGrants(grants);
}

/**
 * Closes a subject that is recorded as deleted but is open: an account that an earlier release deleted only in name, or
 * a row that came back with a backup. The providers are not called, because the tokens belong to the past.
 */
export async function closeRecordedSubject(kind: 'ACCOUNT' | 'WORKSPACE', subjectId: string, reason: DeletionReason) {
  await prisma.$transaction(async (tx) => {
    if (kind === 'ACCOUNT') {
      if (await tx.user.findUnique({ where: { id: subjectId }, select: { id: true } })) await closeAccount(tx, subjectId, reason);
      return;
    }
    const open = await tx.workspace.findFirst({ where: { id: subjectId, deletionRequestedAt: null }, select: { id: true } });
    if (open) await closeWorkspace(tx, subjectId, reason);
  }, { timeout: 60_000 });
}

/** Repeats one deletion that a restored backup does not know about: with the same dates, and with its hold. */
export async function replayDeletion({ kind, subjectId, provider, reason, holdReason, executeAfter, dueAt }: LedgerEntry) {
  if (kind !== 'PROVIDER') return closeRecordedSubject(kind, subjectId, 'restored_backup');
  const policy = findProviderPolicy(provider);
  if (!policy) throw new Error('Unknown provider in the deletion ledger');
  await prisma.$transaction(async (tx) => {
    const known = await tx.adPulseDeletionRecord.count({ where: { kind, subjectId, provider, completedAt: null, canceledAt: null } });
    // Otherwise the worker would take the connection from the backup for a new one, and keep the data.
    if (!known) await eraseProviderCredentials(tx, subjectId, policy);
    const record = await requestDeletion(tx, {
      kind, subjectId, provider, reason: reason as DeletionReason, executeAfter: new Date(executeAfter),
      dueAt: dueAt ? new Date(dueAt) : null, credentialsErasedAt: new Date(),
    });
    if (holdReason) await tx.adPulseDeletionRecord.update({ where: { id: record.id }, data: { holdReason } });
  });
}
