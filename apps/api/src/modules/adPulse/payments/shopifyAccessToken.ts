import { setTimeout as delay } from 'node:timers/promises';
import axios from 'axios';
import type { PaymentIntegration } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { providerAxios } from '../../../lib/providerRequests';
import { BadRequestError } from '../../../middleware/errorHandler';
import { runWithSchedulerLock } from '../../../lib/schedulerLock';
import { requireShopifyAppConfig } from './shopifyPaymentUtils';
import { paymentConnectionBefore } from './paymentConnectionGeneration';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';

/**
 * Shopify offline tokens expire after an hour and come with a refresh token that changes on every use.
 * https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/offline-access-tokens
 */
const REFRESH_AHEAD_MS = 5 * 60 * 1000;
const RECONNECT_MESSAGE = 'Reconnect Shopify before syncing payments';

export type ShopifyToken = { accessToken: string; refreshToken: string | null; expiresAt: Date | null; scope: string | null };

async function requestToken(shopDomain: string, parameters: Record<string, string>): Promise<ShopifyToken> {
  const { clientId, clientSecret } = requireShopifyAppConfig();
  const { data } = await providerAxios.post<unknown>(`https://${shopDomain}/admin/oauth/access_token`,
    new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...parameters }).toString(),
    { headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' } });
  if (typeof data !== 'object' || data === null || !('access_token' in data)
    || typeof data.access_token !== 'string' || !data.access_token.trim()) {
    throw new BadRequestError('Shopify did not return an access token');
  }
  const expiresIn = 'expires_in' in data && (typeof data.expires_in === 'number' || typeof data.expires_in === 'string') ? Number(data.expires_in) : 0;
  const expiration = new Date(Date.now() + expiresIn * 1000);
  return {
    accessToken: data.access_token,
    refreshToken: 'refresh_token' in data && typeof data.refresh_token === 'string' ? data.refresh_token || null : null,
    expiresAt: expiresIn > 0 && Number.isFinite(expiration.getTime()) ? expiration : null,
    scope: 'scope' in data && typeof data.scope === 'string' ? data.scope || null : null,
  };
}

export function exchangeShopifyCode(shopDomain: string, code: string) {
  return requestToken(shopDomain, { code, expiring: '1' });
}

export function shopifyTokenColumns(token: ShopifyToken) {
  return {
    encryptedApiKey: tokenEncryptionService.encrypt(token.accessToken),
    encryptedRefreshToken: tokenEncryptionService.encrypt(token.refreshToken),
    tokenExpiresAt: token.expiresAt,
  };
}

type TokenRow = Pick<PaymentIntegration, 'id' | 'encryptedApiKey' | 'encryptedRefreshToken' | 'tokenExpiresAt' | 'status' | 'generation' | 'workspaceId' | 'externalAccountId'>;

const select = { id: true, generation: true, workspaceId: true, externalAccountId: true, encryptedApiKey: true, encryptedRefreshToken: true, tokenExpiresAt: true, status: true } as const;

/** Tokens of earlier releases have no end date. They work until Shopify ends them, and then a reconnect replaces them. */
const isFresh = (row: TokenRow) => !row.tokenExpiresAt || row.tokenExpiresAt.getTime() > Date.now() + REFRESH_AHEAD_MS;

function readToken(row: TokenRow | null): string | null {
  if (!row || row.status === 'DISCONNECTED') throw new BadRequestError(RECONNECT_MESSAGE);
  return isFresh(row) ? tokenEncryptionService.decrypt(row.encryptedApiKey) : null;
}

/** Shopify answers 400 or 401 when the refresh token itself is not valid any more. */
const isRefreshRejected = (error: unknown) => axios.isAxiosError(error) && [400, 401].includes(error.response?.status || 0);

/**
 * Returns a token that is valid for at least a few minutes. A lease lets one process refresh at a time, because Shopify
 * asks for that: two refreshes side by side can leave the older refresh token in the database.
 */
export async function getShopifyAccessToken(integrationId: string, shopDomain: string, signal?: AbortSignal, generation?: number): Promise<string> {
  const read = async () => {
    const row = await prisma.paymentIntegration.findUnique({ where: { id: integrationId }, select });
    if (row?.externalAccountId !== shopDomain || (generation !== undefined && row.generation !== generation)) {
      throw new BadRequestError(RECONNECT_MESSAGE);
    }
    return row;
  };
  for (let attempt = 0; attempt < 120; attempt += 1) {
    signal?.throwIfAborted();
    const usable = readToken(await read());
    if (usable) return usable;

    const { executed } = await runWithSchedulerLock(`shopify-token:${integrationId}`, async () => {
      const current = await read();
      if (!current || readToken(current)) return;
      const refreshToken = tokenEncryptionService.decrypt(current.encryptedRefreshToken);
      const startedAt = new Date();
      const same = { id: integrationId, generation: current.generation, externalAccountId: shopDomain, status: current.status, encryptedRefreshToken: current.encryptedRefreshToken };
      const askForReconnect = async () => {
        await prisma.paymentIntegration.updateMany({ where: { ...paymentConnectionBefore(current, startedAt), ...same }, data: { status: 'RECONNECT_REQUIRED', reconnectRequiredAt: new Date() } });
        throw new BadRequestError(RECONNECT_MESSAGE);
      };
      if (!refreshToken) return askForReconnect();
      let token: ShopifyToken;
      try {
        token = await requestToken(shopDomain, { grant_type: 'refresh_token', refresh_token: refreshToken });
      } catch (error) {
        if (isRefreshRejected(error)) return askForReconnect();
        throw error;
      }
      // A disconnect in the meantime wins: the condition no longer matches, and the new token is dropped.
      await prisma.paymentIntegration.updateMany({ where: same, data: shopifyTokenColumns(token) });
    });
    if (!executed) await delay(250, undefined, { signal });
  }
  throw new Error('Another process did not finish the Shopify token refresh in time');
}
