import { setTimeout as delay } from 'node:timers/promises';
import { awaitProviderRequest, getProviderSignal, withProviderSignal } from '../../../lib/providerRequests';
import type { PlatformConnection } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { buildConnectionContext, readMetadata, toNullableJson, type PlatformCredentialSnapshot } from './adPulseConnectionUtils';
import { getAdsProvider, isProviderReconnectError } from '../providers';
import { ProviderReconnectRequiredError } from '../providers/common';
import { isUsableAdPulseConnectionStatus } from './runtimePolicy';
import { runWithSchedulerLock } from '../../../lib/schedulerLock';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { workspaceTransaction } from '../workspace/workspaceTransaction';

const inFlight = new Map<string, Promise<PlatformConnection>>();

function assertUsable<T extends PlatformCredentialSnapshot>(connection: T | null): asserts connection is T {
  if (!connection || !isUsableAdPulseConnectionStatus(connection.status)) {
    throw new ProviderReconnectRequiredError('The platform connection was disconnected');
  }
}

export async function markPlatformReconnectRequired(
  connectionId: string,
  credentialRevision: number | undefined,
  client: typeof prisma = prisma,
) {
  if (credentialRevision === undefined) return;
  await client.platformConnection.updateMany({
    where: { id: connectionId, credentialRevision, status: 'CONNECTED' },
    data: { status: 'RECONNECT_REQUIRED', reconnectRequiredAt: new Date() },
  });
}

async function refreshCurrentConnection(snapshot: PlatformCredentialSnapshot, key: string, deadline: AbortSignal) {
  const readCurrent = () => prisma.platformConnection.findUnique({ where: { id: snapshot.id } });
  for (;;) {
    deadline.throwIfAborted();
    const execution = await runWithSchedulerLock(`oauth-refresh:${key}`, async (leaseSignal) => {
      const current = await readCurrent();
      assertUsable(current);
      if (current.credentialRevision !== snapshot.credentialRevision) return current;

      const context = buildConnectionContext(current);
      const signal = AbortSignal.any([deadline, leaseSignal]);
      let refreshed;
      try {
        refreshed = await withProviderSignal(signal, () =>
          awaitProviderRequest(signal, () => getAdsProvider(context.platform).refreshToken(context)));
      } catch (error) {
        signal.throwIfAborted();
        if (isProviderReconnectError(error)) {
          await markPlatformReconnectRequired(current.id, current.credentialRevision);
        }
        throw error;
      }

      return workspaceTransaction(current.workspaceId, async (tx) => {
        signal.throwIfAborted();
        const latest = await tx.platformConnection.findUnique({ where: { id: current.id } });
        assertUsable(latest);
        if (latest.credentialRevision !== current.credentialRevision || latest.status !== current.status) return latest;

        // OAuth start/claim can modify metadata while a refresh is in flight.
        const metadata = { ...refreshed.metadata };
        delete metadata.pendingState;
        delete metadata.pendingConnectionAttempt;
        const latestMetadata = readMetadata(latest.metadata);
        for (const field of ['pendingState', 'pendingConnectionAttempt']) {
          if (typeof latestMetadata?.[field] === 'string') metadata[field] = latestMetadata[field];
        }

        const saved = await tx.platformConnection.updateMany({
          where: { id: current.id, credentialRevision: current.credentialRevision, status: current.status },
          data: {
            encryptedAccessToken: tokenEncryptionService.encrypt(refreshed.accessToken),
            encryptedRefreshToken: tokenEncryptionService.encrypt(refreshed.refreshToken),
            tokenExpiresAt: refreshed.expiresAt,
            ...(refreshed.externalUserId ? { externalUserId: refreshed.externalUserId } : {}),
            metadata: toNullableJson(Object.keys(metadata).length ? metadata : null),
            credentialRevision: { increment: 1 },
            status: 'CONNECTED',
            reconnectRequiredAt: null,
          },
        });
        const result = await tx.platformConnection.findUnique({ where: { id: current.id } });
        assertUsable(result);
        if (saved.count) logger.info('platform_token_refresh_completed', { connectionId: current.id, platform: context.platform });
        return result;
      });
    });

    if (execution.result) return execution.result;
    const latest = await readCurrent();
    assertUsable(latest);
    if (latest.credentialRevision !== snapshot.credentialRevision) return latest;
    await delay(250, undefined, { signal: deadline });
  }
}

export async function refreshIfNeeded(connection: PlatformCredentialSnapshot, options: { allowRefresh?: boolean } = {}) {
  assertUsable(connection);
  const context = buildConnectionContext(connection);
  const windowMs = (context.platform === 'meta' ? 7 * 24 * 60 : 5) * 60_000;
  if (options.allowRefresh === false || !context.expiresAt || context.expiresAt.getTime() > Date.now() + windowMs) {
    return context;
  }

  const signal = getProviderSignal();
  signal?.throwIfAborted();
  const key = `${connection.id}:${connection.credentialRevision}`;
  let request = inFlight.get(key);
  if (!request) {
    // A caller losing its scheduler lease can stop waiting without cancelling the shared refresh.
    request = refreshCurrentConnection(connection, key, AbortSignal.timeout(60_000)).finally(() => inFlight.delete(key));
    inFlight.set(key, request);
  }

  const current = await (signal ? awaitProviderRequest(signal, () => request) : request);
  return buildConnectionContext(current);
}
