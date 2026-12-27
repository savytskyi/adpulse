import crypto from 'node:crypto';
import type { Request } from 'express';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { UnauthorizedError } from '../../../middleware/errorHandler';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { reserveReplayNonce } from '../../../lib/replayNonceStore';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

type PrismaClientLike = typeof prisma | Prisma.TransactionClient;

export const AUDIENCE_PROJECT_ID_HEADER = 'x-adpulse-project-id';
export const AUDIENCE_SIGNATURE_HEADER = 'x-adpulse-signature';
export const AUDIENCE_TIMESTAMP_HEADER = 'x-adpulse-timestamp';
export const AUDIENCE_NONCE_HEADER = 'x-adpulse-nonce';
export const AUDIENCE_WEBHOOK_PATH = '/api/public/audience/events';

const TOKEN_RANDOM_BYTES = 24;
const REPLAY_MAX_AGE_MS = 5 * 60 * 1000;

type AudienceWebhookRequest = Request & { rawBody?: string };

type ProjectWebhookAuthMessages = {
  projectIdRequired: string;
  invalidProjectOrSecret: string;
  secretUnavailable: string;
  signatureRequired: string;
  replayHeadersRequired: string;
  timestampInvalid: string;
  signatureInvalid: string;
  replayDetected: string;
};

type ProjectWebhookAuthOptions = {
  projectIdHeader?: string;
  signatureHeader?: string;
  timestampHeader?: string;
  nonceHeader?: string;
  nonceScopePrefix?: string;
  allowProjectIdFromRequest?: boolean;
  messages?: Partial<ProjectWebhookAuthMessages>;
};

const defaultAuthMessages: ProjectWebhookAuthMessages = {
  projectIdRequired: 'Audience project id is required',
  invalidProjectOrSecret: 'Invalid audience project or secret',
  secretUnavailable: 'Audience webhook secret is unavailable',
  signatureRequired: 'Audience webhook signature is required',
  replayHeadersRequired: 'Audience webhook timestamp and nonce are required',
  timestampInvalid: 'Audience webhook timestamp is invalid',
  signatureInvalid: 'Invalid audience webhook signature',
  replayDetected: 'Replay detected for audience webhook request',
};

const defaultAuthOptions = {
  projectIdHeader: AUDIENCE_PROJECT_ID_HEADER,
  signatureHeader: AUDIENCE_SIGNATURE_HEADER,
  timestampHeader: AUDIENCE_TIMESTAMP_HEADER,
  nonceHeader: AUDIENCE_NONCE_HEADER,
  nonceScopePrefix: 'audience-webhook',
  allowProjectIdFromRequest: true,
} as const;

function sha256(value: string) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function secureEquals(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function generatePublicProjectId() {
  return `proj_${crypto.randomBytes(10).toString('hex')}`;
}

function generateSecretToken(publicProjectId: string) {
  return `ap_${publicProjectId}.${crypto.randomBytes(TOKEN_RANDOM_BYTES).toString('base64url')}`;
}

function buildSecretPreview(secretToken: string) {
  return `${secretToken.slice(0, 16)}...${secretToken.slice(-4)}`;
}

function parsePublicProjectIdFromToken(secretToken: string) {
  const match = secretToken.match(/^ap_(proj_[a-f0-9]+)\./i);
  return match?.[1] || null;
}

function readBearerToken(req: Request) {
  const authorization = typeof req.headers?.authorization === 'string'
    ? req.headers.authorization
    : req.get('authorization');
  if (typeof authorization !== 'string' || !authorization.toLowerCase().startsWith('bearer ')) {
    return null;
  }

  return authorization.slice(7).trim() || null;
}

function readHeader(req: Request, name: string) {
  return req.get(name)?.trim() || '';
}

function normalizeSignature(value: string) {
  return value.replace(/^sha256=/i, '').toLowerCase();
}

function parseReplayTimestamp(timestamp: string, nowMs: number, message: string) {
  const parsedTimestamp = Number(timestamp);
  if (!Number.isSafeInteger(parsedTimestamp) || Math.abs(nowMs - parsedTimestamp) > REPLAY_MAX_AGE_MS) {
    throw new UnauthorizedError(message);
  }

  return parsedTimestamp;
}

async function reserveProjectReplayNonce(
  scopePrefix: string,
  publicProjectId: string,
  nonce: string,
  parsedTimestamp: number,
  nowMs: number,
  message: string,
) {
  // Boundary-age requests are valid, but their nonce must not be stored as already expired.
  const expiresAtMs = Math.max(parsedTimestamp + REPLAY_MAX_AGE_MS, nowMs + 1);
  const reserved = await reserveReplayNonce(
    `${scopePrefix}:${publicProjectId}`,
    nonce,
    expiresAtMs,
    nowMs,
  );
  if (!reserved) {
    throw new UnauthorizedError(message);
  }
}

function buildEndpointUrl() {
  const configuredBaseUrl = process.env.PUBLIC_API_BASE_URL
    || process.env.API_BASE_URL
    || process.env.BACKEND_URL
    || 'http://localhost:3000';
  return `${configuredBaseUrl.replace(/\/+$/, '')}${AUDIENCE_WEBHOOK_PATH}`;
}

export class WebhookSecretService {
  private async createSecret(projectId: string, workspaceId: string, client: PrismaClientLike = prisma) {
    let publicProjectId = generatePublicProjectId();
    let secretToken = generateSecretToken(publicProjectId);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const secret = await client.audienceWebhookSecret.create({
          data: {
            projectId,
            workspaceId,
            publicProjectId,
            encryptedSecret: tokenEncryptionService.encrypt(secretToken)!,
            secretHash: sha256(secretToken),
            secretPreview: buildSecretPreview(secretToken),
          },
        });
        return { secret, secretToken };
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002' || attempt === 2) {
          throw error;
        }
        publicProjectId = generatePublicProjectId();
        secretToken = generateSecretToken(publicProjectId);
      }
    }

    throw new Error('Unable to create audience webhook secret');
  }

  async getSetup(scope: AdPulseTenantScope) {
    const { userId: projectId, workspaceId } = scope;
    let secret = await prisma.audienceWebhookSecret.findUnique({ where: { workspaceId } });
    let newSecretToken: string | null = null;

    if (!secret) {
      const created = await this.createSecret(projectId, workspaceId);
      secret = created.secret;
      newSecretToken = created.secretToken;
    }

    return this.buildSetupResponse(secret, newSecretToken);
  }

  async rotateSecret(scope: AdPulseTenantScope, actorUserId?: string | null) {
    const { userId: projectId, workspaceId } = scope;
    const existing = await prisma.audienceWebhookSecret.findUnique({ where: { workspaceId } });
    if (!existing) {
      const created = await this.createSecret(projectId, workspaceId);
      await prisma.audienceAuditLog.create({
        data: {
          projectId,
          workspaceId,
          actorUserId: actorUserId || null,
          action: 'audience_webhook_secret_created',
          metadata: { publicProjectId: created.secret.publicProjectId },
        },
      });
      return this.buildSetupResponse(created.secret, created.secretToken);
    }

    const secretToken = generateSecretToken(existing.publicProjectId);
    const secret = await prisma.audienceWebhookSecret.update({
      where: { workspaceId },
      data: {
        encryptedSecret: tokenEncryptionService.encrypt(secretToken)!,
        secretHash: sha256(secretToken),
        secretPreview: buildSecretPreview(secretToken),
        rotatedAt: new Date(),
      },
    });

    await prisma.audienceAuditLog.create({
      data: {
        projectId,
        workspaceId,
        actorUserId: actorUserId || null,
        action: 'audience_webhook_secret_rotated',
        metadata: { publicProjectId: secret.publicProjectId },
      },
    });

    return this.buildSetupResponse(secret, secretToken);
  }

  private buildSetupResponse(secret: {
    publicProjectId: string;
    secretPreview: string;
    rotatedAt: Date | null;
    lastUsedAt: Date | null;
    createdAt: Date;
  }, secretToken: string | null) {
    const endpointUrl = buildEndpointUrl();
    const displaySecret = secretToken || `<${secret.secretPreview}>`;
    const curlReplayHeaders = `-H "${AUDIENCE_TIMESTAMP_HEADER}: $(date +%s000)" -H "${AUDIENCE_NONCE_HEADER}: $(uuidgen)"`;
    const signupPayload = {
      event: 'signup',
      externalId: 'user_123',
      externalEventId: 'signup_user_123',
      email: 'john@example.com',
      phone: '+38640111222',
      name: 'John Smith',
      utmSource: 'meta',
      utmMedium: 'paid_social',
      utmCampaign: 'spring_sale',
      utmContent: 'video_1',
      properties: {
        plan: 'premium',
        landingPage: '/offer',
      },
      occurredAt: '2026-04-25T10:00:00Z',
    };

    return {
      endpointUrl,
      projectId: secret.publicProjectId,
      secretToken,
      secretPreview: secret.secretPreview,
      rotatedAt: secret.rotatedAt?.toISOString() || null,
      lastUsedAt: secret.lastUsedAt?.toISOString() || null,
      createdAt: secret.createdAt.toISOString(),
      examples: {
        curl: `curl -X POST ${endpointUrl} -H "Authorization: Bearer ${displaySecret}" ${curlReplayHeaders} -H "Content-Type: application/json" -d '${JSON.stringify(signupPayload)}'`,
        js: `const timestamp = Date.now().toString();\nconst nonce = crypto.randomUUID();\nawait fetch('${endpointUrl}', { method: 'POST', headers: { Authorization: 'Bearer ${displaySecret}', '${AUDIENCE_TIMESTAMP_HEADER}': timestamp, '${AUDIENCE_NONCE_HEADER}': nonce, 'Content-Type': 'application/json' }, body: JSON.stringify(${JSON.stringify(signupPayload, null, 2)}) });`,
        payloads: {
          signup: signupPayload,
          lead: { ...signupPayload, event: 'lead', externalEventId: 'lead_user_123', properties: { form: 'demo_request' } },
          purchase: { ...signupPayload, event: 'purchase', externalEventId: 'purchase_order_123', amount: 199, currency: 'EUR', properties: { orderId: 'order_123' } },
          refund: { ...signupPayload, event: 'refund', externalEventId: 'refund_order_123', amount: 49, currency: 'EUR', properties: { orderId: 'order_123' } },
        },
      },
    };
  }

  async authenticateProjectRequest(req: AudienceWebhookRequest, options: ProjectWebhookAuthOptions = {}) {
    const resolvedOptions = {
      ...defaultAuthOptions,
      ...options,
    };
    const messages = {
      ...defaultAuthMessages,
      ...(options.messages || {}),
    };
    const bearerToken = readBearerToken(req);
    const publicProjectId = parsePublicProjectIdFromToken(bearerToken || '')
      || readHeader(req, resolvedOptions.projectIdHeader)
      || (resolvedOptions.allowProjectIdFromRequest && typeof req.query.projectId === 'string' ? req.query.projectId : '')
      || (resolvedOptions.allowProjectIdFromRequest && typeof req.body?.projectId === 'string' ? req.body.projectId : '');

    if (!publicProjectId) {
      throw new UnauthorizedError(messages.projectIdRequired);
    }

    const secret = await prisma.audienceWebhookSecret.findUnique({
      where: { publicProjectId },
    });

    if (!secret) {
      throw new UnauthorizedError(messages.invalidProjectOrSecret);
    }

    if (!secret.workspaceId) {
      throw new UnauthorizedError(messages.invalidProjectOrSecret);
    }

    const storedSecretToken = tokenEncryptionService.decrypt(secret.encryptedSecret);
    if (!storedSecretToken) {
      throw new UnauthorizedError(messages.secretUnavailable);
    }

    if (bearerToken) {
      if (!secureEquals(sha256(bearerToken), secret.secretHash)) {
        throw new UnauthorizedError(messages.invalidProjectOrSecret);
      }

      const timestamp = readHeader(req, resolvedOptions.timestampHeader);
      const nonce = readHeader(req, resolvedOptions.nonceHeader);
      if (!timestamp || !nonce) {
        throw new UnauthorizedError(messages.replayHeadersRequired);
      }

      const nowMs = Date.now();
      const parsedTimestamp = parseReplayTimestamp(timestamp, nowMs, messages.timestampInvalid);
      await reserveProjectReplayNonce(
        resolvedOptions.nonceScopePrefix,
        secret.publicProjectId,
        nonce,
        parsedTimestamp,
        nowMs,
        messages.replayDetected,
      );
    } else {
      const timestamp = readHeader(req, resolvedOptions.timestampHeader);
      const nonce = readHeader(req, resolvedOptions.nonceHeader);
      const signature = normalizeSignature(readHeader(req, resolvedOptions.signatureHeader));
      if (!timestamp || !nonce || !signature || typeof req.rawBody !== 'string') {
        throw new UnauthorizedError(messages.signatureRequired);
      }

      const nowMs = Date.now();
      const parsedTimestamp = parseReplayTimestamp(timestamp, nowMs, messages.timestampInvalid);

      const expectedSignature = crypto
        .createHmac('sha256', storedSecretToken)
        .update(`${timestamp}.${nonce}.${req.rawBody}`)
        .digest('hex');

      if (!secureEquals(signature, expectedSignature)) {
        throw new UnauthorizedError(messages.signatureInvalid);
      }

      await reserveProjectReplayNonce(
        resolvedOptions.nonceScopePrefix,
        secret.publicProjectId,
        nonce,
        parsedTimestamp,
        nowMs,
        messages.replayDetected,
      );
    }

    await prisma.audienceWebhookSecret.update({
      where: { id: secret.id },
      data: { lastUsedAt: new Date() },
    });

    return {
      projectId: secret.projectId,
      workspaceId: secret.workspaceId,
      publicProjectId: secret.publicProjectId,
    };
  }

  async authenticateRequest(req: AudienceWebhookRequest) {
    return this.authenticateProjectRequest(req);
  }
}

export const webhookSecretService = new WebhookSecretService();
