import type { Request, Response } from 'express';
import { BadRequestError, ConflictError } from '../../../middleware/errorHandler';
import { appleIapPaymentService } from './appleIapPaymentService';
import { googlePlayPaymentService } from './googlePlayPaymentService';
import { paddlePaymentService } from './paddlePaymentService';
import { paymentConnectionsService } from './paymentConnectionsService';
import { exportPaymentsReportCsv, paymentReportingService } from './paymentReportingService';
import { handleShopifyCompliance } from './shopifyCompliance';
import { shopifyPaymentService } from './shopifyPaymentService';
import { stripePaymentService } from './stripePaymentService';
import { paymentProviderSlugs, type PaymentProviderSlug } from './paymentTypes';
import { readOptionalReportRange } from '../reportContract/reportDateRange';
import { wayForPayPaymentService } from './wayForPayPaymentService';
import { ADPULSE_WEBHOOK_TOKEN_HEADER, ADPULSE_WEBHOOK_TOKEN_QUERY_PARAM } from './paymentUtils';
import { getWorkspaceTenantScope } from '../workspace/workspaceScope';

const webhookTokenLocationMessage = `${ADPULSE_WEBHOOK_TOKEN_HEADER} header or ${ADPULSE_WEBHOOK_TOKEN_QUERY_PARAM} query parameter`;

function readWebhookToken(req: Request) {
  const headerValue = req.headers[ADPULSE_WEBHOOK_TOKEN_HEADER];
  if (typeof headerValue === 'string' && headerValue.trim()) {
    return headerValue.trim();
  }

  const queryValue = req.query[ADPULSE_WEBHOOK_TOKEN_QUERY_PARAM];
  return typeof queryValue === 'string' && queryValue.trim() ? queryValue.trim() : undefined;
}

function readPaymentProvidersQuery(value: unknown): PaymentProviderSlug[] | undefined {
  if (value === undefined) return undefined;
  const values: unknown[] = Array.isArray(value) ? value : [value];
  if (!values.length || !values.every((item) => paymentProviderSlugs.includes(item as PaymentProviderSlug))) {
    throw new BadRequestError('paymentProviders must contain only supported payment providers');
  }
  return [...new Set(values as PaymentProviderSlug[])];
}

export async function getPaymentConnectionsOverview(req: Request, res: Response): Promise<void> {
  res.json(await paymentConnectionsService.getOverview(getWorkspaceTenantScope(req), {
    allowReadMaintenance: req.workspace?.canWrite !== false,
  }));
}

export async function connectStripePayments(req: Request, res: Response): Promise<void> {
  res.json(await stripePaymentService.connect(getWorkspaceTenantScope(req), req.body.apiKey));
}

export async function connectAppleIapPayments(req: Request, res: Response): Promise<void> {
  res.json(await appleIapPaymentService.connect(getWorkspaceTenantScope(req), req.body));
}

export async function connectGooglePlayPayments(req: Request, res: Response): Promise<void> {
  res.json(await googlePlayPaymentService.connect(getWorkspaceTenantScope(req), req.body));
}

export async function connectWayForPayPayments(req: Request, res: Response): Promise<void> {
  res.json(await wayForPayPaymentService.connect(getWorkspaceTenantScope(req), req.body));
}

export async function connectPaddlePayments(req: Request, res: Response): Promise<void> {
  res.json(await paddlePaymentService.connect(getWorkspaceTenantScope(req), req.body));
}

export async function startShopifyPayments(req: Request, res: Response): Promise<void> {
  res.json(await shopifyPaymentService.startOAuth(getWorkspaceTenantScope(req), req.body));
}

export async function completeShopifyPayments(req: Request, res: Response): Promise<void> {
  res.json(await shopifyPaymentService.completeOAuth(getWorkspaceTenantScope(req), req.body));
}

export async function syncStripePayments(req: Request, res: Response): Promise<void> {
  res.json(await stripePaymentService.syncAll(getWorkspaceTenantScope(req)));
}

export async function syncWayForPayPayments(req: Request, res: Response): Promise<void> {
  res.json(await wayForPayPaymentService.syncAll(getWorkspaceTenantScope(req)));
}

export async function syncShopifyPayments(req: Request, res: Response): Promise<void> {
  res.json(await shopifyPaymentService.syncAll(getWorkspaceTenantScope(req)));
}

export async function syncPaddlePayments(req: Request, res: Response): Promise<void> {
  res.json(await paddlePaymentService.syncAll(getWorkspaceTenantScope(req)));
}

export async function disconnectStripePayments(req: Request, res: Response): Promise<void> {
  res.json(await stripePaymentService.disconnect(getWorkspaceTenantScope(req)));
}

export async function disconnectAppleIapPayments(req: Request, res: Response): Promise<void> {
  res.json(await appleIapPaymentService.disconnect(getWorkspaceTenantScope(req)));
}

export async function disconnectGooglePlayPayments(req: Request, res: Response): Promise<void> {
  res.json(await googlePlayPaymentService.disconnect(getWorkspaceTenantScope(req)));
}

export async function disconnectWayForPayPayments(req: Request, res: Response): Promise<void> {
  res.json(await wayForPayPaymentService.disconnect(getWorkspaceTenantScope(req)));
}

export async function disconnectShopifyPayments(req: Request, res: Response): Promise<void> {
  res.json(await shopifyPaymentService.disconnect(getWorkspaceTenantScope(req)));
}

export async function disconnectPaddlePayments(req: Request, res: Response): Promise<void> {
  res.json(await paddlePaymentService.disconnect(getWorkspaceTenantScope(req)));
}

export async function stripePaymentsWebhook(req: Request, res: Response): Promise<void> {
  const signature = req.headers['stripe-signature'];
  if (typeof signature !== 'string' || !signature) {
    throw new BadRequestError('Missing Stripe signature');
  }

  res.json(await stripePaymentService.handleWebhook(req.params.integrationId, req.body, signature));
}

export async function appleIapPaymentsWebhook(req: Request, res: Response): Promise<void> {
  const token = readWebhookToken(req);
  if (!token) {
    throw new BadRequestError(`Missing Apple App Store webhook token (${webhookTokenLocationMessage})`);
  }

  res.json(await appleIapPaymentService.handleWebhook(req.params.integrationId, token, req.body));
}

export async function googlePlayPaymentsWebhook(req: Request, res: Response): Promise<void> {
  const token = readWebhookToken(req);
  if (!token) {
    throw new BadRequestError(`Missing Google Play webhook token (${webhookTokenLocationMessage})`);
  }

  res.json(await googlePlayPaymentService.handleWebhook(req.params.integrationId, token, req.body));
}

export async function shopifyComplianceWebhook(req: Request, res: Response): Promise<void> {
  const header = (name: string) => (typeof req.headers[name] === 'string' ? req.headers[name] as string : undefined);
  res.json(await handleShopifyCompliance({
    rawBody: (req as Request & { rawBody?: string }).rawBody,
    signature: header('x-shopify-hmac-sha256'),
    topic: header('x-shopify-topic'),
    webhookId: header('x-shopify-webhook-id'),
  }));
}

export async function shopifyPaymentsWebhook(req: Request, res: Response): Promise<void> {
  const signature = req.headers['x-shopify-hmac-sha256'];
  if (typeof signature !== 'string' || !signature) {
    throw new BadRequestError('Missing Shopify webhook signature');
  }

  const topic = typeof req.headers['x-shopify-topic'] === 'string' ? req.headers['x-shopify-topic'] : undefined;
  const webhookId = typeof req.headers['x-shopify-webhook-id'] === 'string' ? req.headers['x-shopify-webhook-id'] : undefined;
  const shopDomain = typeof req.headers['x-shopify-shop-domain'] === 'string' ? req.headers['x-shopify-shop-domain'] : undefined;
  const rawBody = (req as Request & { rawBody?: string }).rawBody;

  res.json(await shopifyPaymentService.handleWebhook(req.params.integrationId, {
    rawBody,
    body: req.body,
    signature,
    topic,
    webhookId,
    shopDomain,
    generation: typeof req.query?.generation === 'string' ? req.query.generation : undefined,
  }));
}

export async function paddlePaymentsWebhook(req: Request, res: Response): Promise<void> {
  const signature = req.headers['paddle-signature'];
  if (typeof signature !== 'string' || !signature) {
    throw new BadRequestError('Missing Paddle signature');
  }

  const rawBody = (req as Request & { rawBody?: string }).rawBody;
  res.json(await paddlePaymentService.handleWebhook(req.params.integrationId, rawBody, signature,
    typeof req.query?.generation === 'string' ? req.query.generation : undefined));
}

async function loadPaymentsReport(req: Request, query = req.query) {
  const { startDate, endDate, paymentProviders, includeSourceContributionPoints, ...unknown } = query;
  if (Object.keys(unknown).length) throw new BadRequestError('Unknown payment reporting parameter');
  const range = readOptionalReportRange(startDate, endDate, 'for the payments report');
  if (includeSourceContributionPoints !== undefined && includeSourceContributionPoints !== 'true' && includeSourceContributionPoints !== 'false') {
    throw new BadRequestError('includeSourceContributionPoints must be true or false');
  }

  return paymentReportingService.getPaymentsReport(getWorkspaceTenantScope(req), {
    startDate: range?.start,
    endDate: range?.end,
    ...(includeSourceContributionPoints === 'true' ? { includeSourceContributionPoints: true } : {}),
    paymentProviders: readPaymentProvidersQuery(paymentProviders),
    allowRateOutage: true,
  });
}


export async function getPaymentsReport(req: Request, res: Response): Promise<void> {
  res.json(await loadPaymentsReport(req));
}

export async function getPaymentsReportCsv(req: Request, res: Response): Promise<void> {
  const { readRevision, ...query } = req.query;
  if (readRevision !== undefined && (typeof readRevision !== 'string' || !/^[0-9a-f]{64}$/.test(readRevision))) {
    throw new BadRequestError('Invalid cash report revision.');
  }
  const report = await loadPaymentsReport(req, query);
  if (readRevision !== undefined && readRevision !== report.provenance?.readRevision) {
    throw new ConflictError('Cash figures changed. Reload Sales and download the updated report.');
  }
  res.type('text/csv');
  res.attachment(`adpulse-payments-${report.startDate}-${report.endDate}.csv`);
  res.send(exportPaymentsReportCsv(report));
}
