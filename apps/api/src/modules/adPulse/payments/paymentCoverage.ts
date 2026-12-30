import prisma from '../../../lib/database';
import type { Prisma } from '../../../generated/prisma/client';
import { getProviderSignal } from '../../../lib/providerRequests';
import { reportingTimestampFilter } from '../reportContract/reportCalendar';
import type { DateRange } from '../types';
import { lockPaymentConnection, paymentConnectionBefore, type PaymentConnection } from './paymentConnectionGeneration';
import { recordProviderSyncCompletion } from '../workspace/providerSyncCompletion';
import { paymentTenantWhere, type PaymentTenantScope } from './paymentWorkspaceScope';
import { getPaymentProviderLabel, paymentProviderDbToSlug, paymentProviderSlugs, paymentProviderSlugToDb, type PaymentCoverage, type PaymentProviderSlug } from './paymentTypes';

type Interval = { coveredFrom: Date; coveredUntil: Date };

type CoverageSource = {
  status: string;
  generation: number;
  lastSyncedAt: Date | null;
  provider: keyof typeof paymentProviderDbToSlug;
  coverageWindows: (Interval & { generation: number })[];
};

export async function readPaymentCoverageSources(
  scope: PaymentTenantScope, bounds: { gte: Date; lt: Date }, providers?: PaymentProviderSlug[],
  db: Prisma.TransactionClient = prisma,
): Promise<CoverageSource[]> {
  return db.paymentIntegration.findMany({
    where: {
      ...paymentTenantWhere(scope),
      status: { in: ['CONNECTED', 'RECONNECT_REQUIRED'] },
      provider: providers?.length ? { in: providers.map((provider) => paymentProviderSlugToDb[provider]) } : undefined,
    },
    select: {
      status: true, generation: true, lastSyncedAt: true, provider: true,
      coverageWindows: {
        where: { coveredFrom: { lt: bounds.lt }, coveredUntil: { gt: bounds.gte } },
        orderBy: { coveredFrom: 'asc' },
        select: { generation: true, coveredFrom: true, coveredUntil: true },
      },
    },
  });
}

function coversPeriod(windows: Interval[], bounds: { gte: Date; lt: Date }) {
  let through = bounds.gte;
  for (const window of windows) {
    if (window.coveredFrom > through) break;
    if (window.coveredUntil > through) through = window.coveredUntil;
    if (through >= bounds.lt) return true;
  }
  return false;
}

export function evaluatePaymentCoverage(
  sources: CoverageSource[], range: DateRange, timezone: string,
  measuredMovements: number, excludedMovements: number, observedProviders: Iterable<string> = [],
): PaymentCoverage {
  const bounds = reportingTimestampFilter(range, timezone);
  const configured = new Set(sources.map(({ provider }) => paymentProviderDbToSlug[provider]));
  const unconfigured = new Set([...observedProviders].map((provider) => provider.trim().toLowerCase())
    .filter((provider) => !configured.has(provider as PaymentProviderSlug)));
  const uncoveredProviders = sources.filter((source) => !coversPeriod(
    source.coverageWindows.filter(({ generation }) => generation === source.generation), bounds,
  )).map(({ provider }) => paymentProviderDbToSlug[provider]);
  const complete = sources.length > 0 && !uncoveredProviders.length && !excludedMovements && !unconfigured.size;
  const connectedCount = sources.filter(({ status }) => status === 'CONNECTED').length;
  const state = complete ? measuredMovements ? 'complete' : 'verified_zero'
    : measuredMovements ? 'partial'
    : excludedMovements ? 'unavailable'
    : !sources.length ? 'no_source'
    : connectedCount === sources.length && sources.every(({ lastSyncedAt }) => !lastSyncedAt) ? 'never_synced'
    : 'unavailable';
  return {
    state, configuredCount: sources.length, connectedCount, measuredMovements, excludedMovements,
    uncoveredProviders: [...new Set([...uncoveredProviders, ...paymentProviderSlugs.filter((provider) => unconfigured.has(provider))])].sort(),
    data: complete ? 'available' : measuredMovements ? 'partial' : 'unavailable',
  };
}

export function isCompletePaymentCoverage(coverage: PaymentCoverage) {
  return coverage.state === 'complete' || coverage.state === 'verified_zero';
}

export function paymentCoverageWarning(coverage: PaymentCoverage): string | null {
  switch (coverage.state) {
    case 'no_source': return 'No payment source is configured.';
    case 'never_synced': return 'The configured payment sources have not synchronized.';
    case 'unavailable': return 'Cash measurement is unavailable for this period.';
    case 'partial': return coverage.uncoveredProviders.length
      ? `Cash totals include measured movements only. Coverage is unverified for ${coverage.uncoveredProviders.map(getPaymentProviderLabel).join(', ')} in this period.`
      : 'Cash totals include measured movements only. Full coverage is unverified for this period.';
    default: return null;
  }
}

/** Marks a complete sync of a provider that has no coverage windows. False if the connection was replaced. */
export function markPaymentSyncComplete(connection: PaymentConnection, startedAt: Date, provider: PaymentProviderSlug): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.paymentIntegration.updateMany({
      where: paymentConnectionBefore(connection, startedAt),
      data: { status: 'CONNECTED', lastSyncedAt: startedAt, reconnectRequiredAt: null },
    });
    if (count) await recordProviderSyncCompletion(tx, connection.workspaceId, provider);
    return count > 0;
  });
}

/**
 * Called only after both enumerations have completed. A webhook or interrupted sync provides no interval. False if the
 * connection was replaced. Test-mode data passes no provider.
 */
export async function recordPaymentCoverage(connection: PaymentConnection, coveredFrom: Date, coveredUntil: Date, provider: PaymentProviderSlug | null): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    if (!await lockPaymentConnection(tx, connection)) return false;
    getProviderSignal()?.throwIfAborted();
    await tx.paymentIntegration.updateMany({
      where: paymentConnectionBefore(connection, coveredUntil),
      data: { status: 'CONNECTED', lastSyncedAt: coveredUntil, reconnectRequiredAt: null },
    });
    if (provider) await recordProviderSyncCompletion(tx, connection.workspaceId, provider);
    if (coveredFrom >= coveredUntil) return true;
    // Merge overlapping windows, preserving actual gaps and keeping one row per contiguous interval.
    const windows = await tx.paymentCoverageWindow.findMany({
      where: { paymentIntegrationId: connection.id, generation: connection.generation, coveredFrom: { lte: coveredUntil }, coveredUntil: { gte: coveredFrom } },
    });
    const data = {
      paymentIntegrationId: connection.id, generation: connection.generation,
      coveredFrom: new Date(Math.min(+coveredFrom, ...windows.map((window) => +window.coveredFrom))),
      coveredUntil: new Date(Math.max(+coveredUntil, ...windows.map((window) => +window.coveredUntil))),
    };
    await tx.paymentCoverageWindow.deleteMany({
      where: { paymentIntegrationId: connection.id, OR: [
        { generation: { lt: connection.generation } },
        ...windows.map(({ generation, coveredFrom, coveredUntil }) => ({ generation, coveredFrom, coveredUntil })),
      ] },
    });
    await tx.paymentCoverageWindow.create({ data });
    getProviderSignal()?.throwIfAborted();
    return true;
  });
}
