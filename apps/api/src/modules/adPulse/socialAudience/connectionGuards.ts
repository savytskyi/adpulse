import type { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError } from '../../../middleware/errorHandler';

/** A provider request can outlive the connection it was made for. Its result must not bring a disconnected one back. */
export const notDisconnected = { status: { not: 'DISCONNECTED' } } as const;

export class StaleAudienceConnectionError extends BadRequestError {
  constructor() {
    super('The audience connection changed while a provider request was in progress');
  }
}

/**
 * Call this inside `workspaceTransaction`, which a disconnect takes as well. Every stored token has its own random IV,
 * so an equal ciphertext proves that nobody refreshed, replaced or removed the credential in the meantime.
 */
export async function assertCurrentAuthConnection(
  tx: Prisma.TransactionClient,
  authConnectionId: string,
  encryptedAccessToken: string | null,
) {
  const current = await tx.socialAudienceAuthConnection.count({
    where: { id: authConnectionId, encryptedAccessToken, ...notDisconnected },
  });
  if (!current) throw new StaleAudienceConnectionError();
}

type StoredCredential = { id: string; encryptedAccessToken: string | null };

/**
 * Both functions below flag a connection only while it still holds the credential that the provider refused.
 * A newer sign-in or a disconnect in the meantime wins.
 */
export function markSourceReconnectRequired({ id, encryptedAccessToken }: StoredCredential) {
  return prisma.socialAudienceConnection.updateMany({
    where: { id, encryptedAccessToken, ...notDisconnected },
    data: { status: 'RECONNECT_REQUIRED', reconnectRequiredAt: new Date() },
  });
}

export async function markAuthReconnectRequired({ id, encryptedAccessToken }: StoredCredential) {
  const marked = await prisma.socialAudienceAuthConnection.updateMany({
    where: { id, encryptedAccessToken, ...notDisconnected },
    data: { status: 'RECONNECT_REQUIRED', reconnectRequiredAt: new Date() },
  });
  if (marked.count) logger.warn('social_audience_auth_marked_reconnect_required', { authConnectionId: id });
}

/** Call this first in the transaction that stores the synced rows. Its row lock makes a disconnect win here or wait. */
export async function markMetaSourceSynced(tx: Prisma.TransactionClient, source: { id: string; authConnectionId: string }) {
  const data = { status: 'CONNECTED', lastSyncedAt: new Date(), reconnectRequiredAt: null } as const;
  const synced = await tx.socialAudienceConnection.updateMany({ where: { id: source.id, ...notDisconnected }, data });
  if (!synced.count) throw new StaleAudienceConnectionError();
  await tx.socialAudienceAuthConnection.updateMany({ where: { id: source.authConnectionId, ...notDisconnected }, data });
}
