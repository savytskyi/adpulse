import { randomUUID } from 'node:crypto';
import type { AdPulseDeletionKind, AdPulseDeletionRecord, Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { daysAfter, type ProviderPolicy } from './retentionPolicies';

type Client = Prisma.TransactionClient | typeof prisma;

export type DeletionReason = 'owner_request' | 'account_deleted' | 'disconnected' | 'provider_request' | 'historical_cleanup' | 'restored_backup';

export type DeletionRequest = {
  kind: AdPulseDeletionKind;
  subjectId: string;
  provider?: string;
  reason: DeletionReason;
  executeAfter?: Date;
  dueAt?: Date | null;
  credentialsErasedAt?: Date | null;
};

/** Repeating a request never postpones it. A partial unique index keeps one open record per subject. */
export async function requestDeletion(client: Client, input: DeletionRequest): Promise<AdPulseDeletionRecord> {
  const now = new Date();
  const [record] = await client.$queryRaw<AdPulseDeletionRecord[]>`
    INSERT INTO "AdPulseDeletionRecord"
      ("id", "kind", "subjectId", "provider", "reason", "requestedAt", "executeAfter", "dueAt", "credentialsErasedAt", "updatedAt")
    VALUES (${randomUUID()}, ${input.kind}::"AdPulseDeletionKind", ${input.subjectId}, ${input.provider || ''}, ${input.reason},
      ${now}, ${input.executeAfter || now}, ${input.dueAt || null}, ${input.credentialsErasedAt || null}, ${now})
    ON CONFLICT ("kind", "subjectId", "provider") WHERE "completedAt" IS NULL AND "canceledAt" IS NULL DO UPDATE SET
      "executeAfter" = LEAST("AdPulseDeletionRecord"."executeAfter", EXCLUDED."executeAfter"),
      "dueAt" = LEAST("AdPulseDeletionRecord"."dueAt", EXCLUDED."dueAt"),
      "credentialsErasedAt" = COALESCE("AdPulseDeletionRecord"."credentialsErasedAt", EXCLUDED."credentialsErasedAt"),
      "updatedAt" = EXCLUDED."updatedAt"
    RETURNING *`;
  return record!;
}

/** Schedules what the provider asks for after a disconnect. Most providers publish no period, and then nothing is scheduled. */
export async function scheduleDisconnectPurge(client: Client, workspaceId: string, policy: ProviderPolicy | undefined, now = new Date()) {
  if (!policy?.afterDisconnect) return null;
  return requestDeletion(client, {
    kind: 'PROVIDER', subjectId: workspaceId, provider: policy.key, reason: 'disconnected',
    executeAfter: daysAfter(now, policy.afterDisconnect.startDays),
    dueAt: daysAfter(now, policy.afterDisconnect.deadlineDays),
    credentialsErasedAt: now,
  });
}

/** What an account deletion of an earlier release left behind. */
export const unfinishedAccountDeletion: Prisma.UserWhereInput[] = [
  { email: { not: null } }, { phoneNumber: { not: null } }, { passwordHash: { not: null } }, { googleId: { not: null } },
  { appleId: { not: null } }, { facebookId: { not: null } }, { ownedWorkspaces: { some: { deletionRequestedAt: null } } },
];

const open = { completedAt: null, canceledAt: null } as const;

export function findOpenProviderDeletion(workspaceId: string, provider: string) {
  return prisma.adPulseDeletionRecord.findFirst({ where: { ...open, kind: 'PROVIDER', subjectId: workspaceId, provider } });
}

export function listOpenDeletions(subjectId?: string) {
  return prisma.adPulseDeletionRecord.findMany({
    where: { ...open, ...(subjectId ? { subjectId } : {}) }, orderBy: { executeAfter: 'asc' },
  });
}

/** A hold keeps the data until it is lifted. Everything that is on hold is still reported as open. */
export function findDueDeletions(now = new Date()) {
  return prisma.adPulseDeletionRecord.findMany({
    where: { ...open, holdReason: null, executeAfter: { lte: now } }, orderBy: { executeAfter: 'asc' }, take: 100,
  });
}

const HOLD_REASON_MAX_LENGTH = 200;

/** Only provider data can be held: a person who deletes an account or a workspace gets the deletion. */
export async function setDeletionHold(id: string, reason: string | null) {
  const { count } = await prisma.adPulseDeletionRecord.updateMany({
    where: { id, kind: 'PROVIDER', ...open }, data: { holdReason: reason?.trim().slice(0, HOLD_REASON_MAX_LENGTH) || null },
  });
  if (!count) throw new Error('No open provider deletion has this ID');
}

export type LedgerEntry = Pick<AdPulseDeletionRecord, 'kind' | 'subjectId' | 'provider' | 'reason' | 'holdReason'> & {
  requestedAt: string; executeAfter: string; dueAt: string | null;
};

/** Everything that was ever deleted. Keep the file outside the database: a restored backup does not know about it. */
export async function exportDeletionLedger(): Promise<LedgerEntry[]> {
  const records = await prisma.adPulseDeletionRecord.findMany({ where: { canceledAt: null }, orderBy: { requestedAt: 'asc' } });
  return records.map(({ kind, subjectId, provider, reason, holdReason, requestedAt, executeAfter, dueAt }) => ({
    kind, subjectId, provider, reason, holdReason,
    requestedAt: requestedAt.toISOString(), executeAfter: executeAfter.toISOString(), dueAt: dueAt?.toISOString() ?? null,
  }));
}

/**
 * Finds the entries that a restored backup does not know about. A backup that knows a PROVIDER entry was made after the
 * disconnect, so a connection in it is a new one and stays.
 */
export async function planLedgerReplay(entries: LedgerEntry[]): Promise<LedgerEntry[]> {
  const latest = new Map<string, LedgerEntry>();
  for (const entry of entries) latest.set(`${entry.kind}:${entry.subjectId}:${entry.provider}`, entry);
  const unique = [...latest.values()];
  const idsOf = (kind: AdPulseDeletionKind) => unique.filter((entry) => entry.kind === kind).map(({ subjectId }) => subjectId);
  const [users, workspaces, known] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: idsOf('ACCOUNT') }, OR: [{ isDeleted: false }, ...unfinishedAccountDeletion] }, select: { id: true },
    }),
    prisma.workspace.findMany({
      where: { id: { in: [...idsOf('WORKSPACE'), ...idsOf('PROVIDER')] }, deletionRequestedAt: null }, select: { id: true },
    }),
    prisma.adPulseDeletionRecord.findMany({ where: { kind: 'PROVIDER', subjectId: { in: idsOf('PROVIDER') } } }),
  ]);
  const existing = new Set([...users, ...workspaces].map(({ id }) => id));
  return unique.filter((entry) => {
    if (!existing.has(entry.subjectId)) return false;
    if (entry.kind !== 'PROVIDER') return true;
    const records = known.filter((record) => record.subjectId === entry.subjectId && record.provider === entry.provider
      && record.requestedAt >= new Date(entry.requestedAt));
    // The hold can be newer than the backup, and without it the data would go.
    return !records.length || Boolean(entry.holdReason && records.some((record) => (
      !record.completedAt && !record.canceledAt && !record.holdReason)));
  });
}
