import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { webhookSecretService } from './webhookSecretService';

export const AD_PULSE_INGESTION_PROJECT_ID_HEADER = 'x-ad-pulse-ingestion-project-id';
export const AD_PULSE_INGESTION_SIGNATURE_HEADER = 'x-ad-pulse-ingestion-signature';
export const AD_PULSE_INGESTION_TIMESTAMP_HEADER = 'x-ad-pulse-ingestion-timestamp';
export const AD_PULSE_INGESTION_NONCE_HEADER = 'x-ad-pulse-ingestion-nonce';
export const AD_PULSE_INGESTION_PATHS = [
  '/api/ad-pulse/ingestion/events',
  '/api/ad-pulse/ingestion/purchases',
] as const;
const RAW_BODY_CAPTURE_PATHS = [
  ...AD_PULSE_INGESTION_PATHS,
  '/api/public/audience/events',
  '/api/integrations/telegram/customer-bot/webhook/',
  '/api/ad-pulse/integrations/slack/events',
  '/api/ad-pulse/integrations/discord/events',
  '/api/ad-pulse/integrations/meta/messaging/webhook',
  '/api/ad-pulse/integrations/meta-messaging/webhook',
  '/api/ad-pulse/integrations/whatsapp-messaging/webhook',
  '/api/ad-pulse/payments/shopify/webhook/',
  '/api/ad-pulse/payments/paddle/webhook/',
] as const;

type AdPulseIngestionRequest = Pick<Request, 'get'> & { rawBody?: string };
export type AdPulseIngestionAuthedRequest = Request & {
  adPulseIngestionProjectId?: string;
  adPulseIngestionWorkspaceId?: string;
  adPulseIngestionPublicProjectId?: string;
};

export function createAdPulseIngestionSignature(secret: string, timestamp: string, nonce: string, rawBody: string) {
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${nonce}.${rawBody}`)
    .digest('hex');
}

export function captureAdPulseIngestionRawBody(req: Request, _res: Response, buffer: Buffer, encoding: string) {
  const requestUrl = req.originalUrl || req.url;
  if (!RAW_BODY_CAPTURE_PATHS.some((path) => requestUrl.startsWith(path))) {
    return;
  }

  (req as Request & { rawBody?: string }).rawBody = buffer.toString((encoding || 'utf8') as BufferEncoding);
}

export async function assertAdPulseIngestionAuthorizedAsync(request: AdPulseIngestionRequest) {
  return webhookSecretService.authenticateProjectRequest(request as Request & { rawBody?: string }, {
    projectIdHeader: AD_PULSE_INGESTION_PROJECT_ID_HEADER,
    signatureHeader: AD_PULSE_INGESTION_SIGNATURE_HEADER,
    timestampHeader: AD_PULSE_INGESTION_TIMESTAMP_HEADER,
    nonceHeader: AD_PULSE_INGESTION_NONCE_HEADER,
    nonceScopePrefix: 'ad-pulse-ingestion',
    allowProjectIdFromRequest: false,
    messages: {
      projectIdRequired: 'AdPulse ingestion project id is required',
      invalidProjectOrSecret: 'Invalid AdPulse ingestion project or secret',
      secretUnavailable: 'AdPulse ingestion secret is unavailable',
      signatureRequired: 'AdPulse ingestion signature is required',
      replayHeadersRequired: 'AdPulse ingestion timestamp and nonce are required',
      timestampInvalid: 'AdPulse ingestion timestamp is invalid',
      signatureInvalid: 'Invalid AdPulse ingestion signature',
      replayDetected: 'Replay detected for AdPulse ingestion request',
    },
  });
}

export function requireAdPulseIngestionAuthorized(req: Request, _res: Response, next: NextFunction) {
  assertAdPulseIngestionAuthorizedAsync(req as AdPulseIngestionRequest)
    .then((auth) => {
      (req as AdPulseIngestionAuthedRequest).adPulseIngestionProjectId = auth.projectId;
      (req as AdPulseIngestionAuthedRequest).adPulseIngestionWorkspaceId = auth.workspaceId;
      (req as AdPulseIngestionAuthedRequest).adPulseIngestionPublicProjectId = auth.publicProjectId;
      next();
    })
    .catch(next);
}
