import { logger } from '../../../lib/logger';
import prisma from '../../../lib/database';
import type { AttributionModel } from '../attribution/attributionModels';
import { resolveAccountInterpretation } from '../adMetrics/accountInterpretation';
import { readOptionalReportRange } from '../reportContract/reportDateRange';
import type { ReportBreakdownFilters } from '../reportContract/reportRequestFilters';
import { assertActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';
import {
  type AdPlatformSlug,
  type ComparisonModeSlug,
  type DateRange,
  type ReportDataWarning,
  type ReportPeriodSlug,
  comparisonModeSlugToDb,
  reportPeriodSlugToDb,
} from '../types';
import { type AdPulseTenantScope, getTenantUserId, resolveTenantWorkspaceScope } from '../workspace/workspaceTenant';
import { getReportConfigRecord } from './reportConfigService';
import type { ReportDataReader } from './reportDataReader';
import type { ReportReadMaintenanceOptions } from './reportingAccounts';
import { buildReportProvenance } from '../reportContract/reportProvenance';
import { resolveComparisonRange, resolveReportRanges } from '../reportContract/reportRanges';
import { resolveMoneyCurrency } from '../money/reportCurrency';

export type ReportViewInput = {
  startDate?: string;
  endDate?: string;
  reportPeriod?: ReportPeriodSlug;
  platform?: AdPlatformSlug;
  platforms?: AdPlatformSlug[];
  accountId?: string;
  accountIds?: string[];
  accountScopeKeys?: string[];
  status?: 'all' | 'enabled' | 'paused' | 'removed';
  attributionModel?: AttributionModel;
  createConfigIfMissing?: boolean;
  allowReadMaintenance?: boolean;
};

export type ReportComparisonInput = {
  includeComparison?: boolean;
  comparisonMode?: ComparisonModeSlug;
};

export type ReportBreakdownInput = Omit<ReportViewInput, 'platforms' | 'accountIds' | 'accountScopeKeys'> & {
  campaignId?: string;
  entityLevel?: 'campaign' | 'adset' | 'ad';
};

export type ReportReadContext = Awaited<ReturnType<typeof resolveReportReadContext>>;

/**
 * Everything a live view needs before it reads provider data. The checks run in a fixed order:
 * workspace, subscription, dates, then accounts.
 */
export async function resolveReportReadContext(
  reader: ReportDataReader,
  scope: AdPulseTenantScope,
  input: ReportViewInput & ReportBreakdownInput,
  view: { event: string; name: string; logFields?: Record<string, unknown> },
) {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  const userId = getTenantUserId(resolvedScope);
  logger.info(view.event, {
    userId,
    requestedReportPeriod: input.reportPeriod || null,
    startDate: input.startDate || null,
    endDate: input.endDate || null,
    ...view.logFields,
  });

  await assertActiveWorkspaceSubscription({ id: resolvedScope.workspaceId, ownerUserId: userId });

  const [config, user] = await Promise.all([
    getReportConfigRecord(resolvedScope, { createIfMissing: input.createConfigIfMissing !== false }),
    prisma.user.findUnique({ where: { id: userId } }),
  ]);
  const currency = resolveMoneyCurrency((user as typeof user & { preferredCurrency?: string | null })?.preferredCurrency);
  const selectedRange = readOptionalReportRange(input.startDate, input.endDate, `for the ${view.name}`);
  const reportPeriod = input.reportPeriod ? reportPeriodSlugToDb[input.reportPeriod] : config.reportPeriod;
  const { currentRange } = resolveReportRanges(config.timezone, reportPeriod, 'NONE', new Date(), selectedRange);

  const filters: ReportBreakdownFilters = {
    platform: input.platform,
    platforms: input.platforms,
    accountId: input.accountId,
    accountIds: input.accountIds,
    accountScopeKeys: input.accountScopeKeys,
    status: input.status,
    attributionModel: input.attributionModel,
    campaignId: input.campaignId,
    entityLevel: input.entityLevel,
  };
  const { allAccounts, filteredAccounts, scopeWarnings } = await reader.resolveRequestAccounts(userId, config, filters, view.name);
  const readOptions: ReportReadMaintenanceOptions = {
    allowReadMaintenance: input.allowReadMaintenance,
    reportingTimezone: config.timezone,
    allowRateOutage: true,
    narrowedAccounts: filteredAccounts.length < allAccounts.length,
  };

  return {
    scope: resolvedScope,
    userId,
    config,
    interpretation: resolveAccountInterpretation({ funnelType: config.funnelType, primaryKpi: config.primaryKpi }),
    currency,
    range: currentRange,
    filters,
    allAccounts,
    accounts: filteredAccounts,
    scopeWarnings,
    readOptions,
    reconnectMessage: `Reconnect your ad platform accounts before using the ${view.name}`,
  };
}

export function resolveViewComparisonRange(context: ReportReadContext, input: ReportComparisonInput): DateRange | null {
  if (!input.includeComparison) return null;
  const mode = input.comparisonMode ? comparisonModeSlugToDb[input.comparisonMode] : (context.config.comparisonMode || 'PREVIOUS_PERIOD');
  return resolveComparisonRange(context.range, mode);
}

export function buildViewProvenance(
  context: ReportReadContext,
  warnings: ReportDataWarning[],
  options: { range?: DateRange; completeness?: 'partial' } = {},
) {
  return buildReportProvenance(
    context.scope.workspaceId, context.accounts, options.range || context.range, context.currency, context.config.timezone, warnings,
    { completeness: options.completeness, statusFilter: context.filters.status, attributionModel: context.filters.attributionModel },
  );
}
