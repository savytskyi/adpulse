import prisma from '../../../lib/database';
import { CANONICAL_ATTRIBUTION_MODEL_VERSION, SUPPORTED_ATTRIBUTION_MODELS } from './attributionModels';
import { canonicalAttributionService } from './attributionService';

export type RecomputationScope = { workspaceId: string; fromDate: Date; toDate: Date };

const CHUNK_MS = 7 * 24 * 60 * 60 * 1000;

/** Read-only. How many purchases in the period still have no result from the current version, per model. */
export async function readRecomputationStatus({ workspaceId, fromDate, toDate }: RecomputationScope) {
  const purchases = { workspaceId, occurredAt: { gte: fromDate, lt: toDate } };
  const [total, ...remaining] = await Promise.all([
    prisma.adPulsePurchase.count({ where: purchases }),
    ...SUPPORTED_ATTRIBUTION_MODELS.map((attributionModel) => prisma.adPulsePurchase.count({ where: {
      ...purchases,
      events: { none: { attributedConversions: { some: { attributionModel, attributionModelVersion: CANONICAL_ATTRIBUTION_MODEL_VERSION } } } },
    } })),
  ]);
  return {
    version: CANONICAL_ATTRIBUTION_MODEL_VERSION,
    purchases: total,
    remaining: Object.fromEntries(SUPPORTED_ATTRIBUTION_MODELS.map((model, index) => [model, remaining[index]])),
  };
}

/**
 * Adds current-version results for past purchases, a week at a time. Repeating it gives the same result.
 * It deletes nothing and never writes to results of an older version, saved runs or sent messages.
 */
export async function recomputeAttribution({ workspaceId, fromDate, toDate }: RecomputationScope, signal?: AbortSignal) {
  let processed = 0;
  for (let start = fromDate; start < toDate; start = new Date(start.getTime() + CHUNK_MS)) {
    signal?.throwIfAborted();
    const end = new Date(Math.min(start.getTime() + CHUNK_MS, toDate.getTime()));
    processed += (await canonicalAttributionService.backfillConversions({
      workspaceId, fromDate: start, toDate: end, attributionModels: [...SUPPORTED_ATTRIBUTION_MODELS], signal,
    })).processed;
  }
  return { processed, ...await readRecomputationStatus({ workspaceId, fromDate, toDate }) };
}
