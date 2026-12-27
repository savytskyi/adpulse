import { invalidateDailyInsightSnapshots } from '../adAccounts/adPulseConnectionUtils';
import { workspaceTransaction } from '../workspace/workspaceTransaction';
import { canonicalReportingTimezone, shiftDateString, zonedDateString } from '../reportContract/reportCalendar';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError } from '../../../middleware/errorHandler';
import { resolveAccountInterpretation, type FunnelType, type PrimaryKpi } from '../adMetrics/accountInterpretation';
import {
  DEFAULT_CUSTOM_REPORT_TEMPLATE,
  normalizeCustomReportTemplate,
  type ReportContentMode,
  validateCustomReportTemplate,
} from './customReportTemplate';
import { assertDeliverableChannels } from '../delivery/deliveryChannels';
import { filterSupportedPlatformDbValues } from '../adMetrics/platformCatalog';
import { findDueSnapshotDates, loadReportScope } from './dailySnapshots';
import { reportScopeAccountSelect, resolveReportScope, toReportScopeStatus } from './reportScope';
import { buildDefaultReportConfigCreateInput } from '../delivery/reportConfigDefaults';
import { assertActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';
import {
  comparisonModeDbToSlug,
  comparisonModeSlugToDb,
  deliveryCadenceDbToSlug,
  deliveryCadenceSlugToDb,
  deliveryChannelSlugToDb,
  platformDbToSlug,
  platformSlugToDb,
  reportPeriodDbToSlug,
  reportPeriodSlugToDb,
  type ComparisonModeSlug,
  type DeliveryCadenceSlug,
  type DeliveryChannelSlug,
  type OperatorMinimumSeverity,
} from '../types';
import { type AdPulseTenantScope, type AdPulseWorkspaceScope, getTenantUserId, getTenantWorkspaceId, resolveTenantWorkspaceScope, tenantCreate, tenantWhere } from '../workspace/workspaceTenant';

const operatorMinimumSeverities: OperatorMinimumSeverity[] = ['critical', 'high', 'medium', 'low'];
const configurableFunnelTypes = new Set<FunnelType>(['directResponse', 'leadGenDelayedConversion', 'audienceGrowth']);

function parseJsonStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((item): item is string => typeof item === 'string');
}

function normalizeConfigDeliveryChannels(channels: unknown) {
  return parseJsonStringArray(channels)
    .map((channel) => channel.toLowerCase())
    .filter((channel): channel is DeliveryChannelSlug => channel === 'email' || channel === 'telegram' || channel === 'slack');
}

function normalizeConfigIncludedPlatforms(platforms: unknown) {
  return filterSupportedPlatformDbValues(parseJsonStringArray(platforms)).map(
    (platform) => platformDbToSlug[platform],
  );
}

function normalizeMinimumSeverity(value: unknown): OperatorMinimumSeverity {
  return typeof value === 'string' && (operatorMinimumSeverities as string[]).includes(value)
    ? value as OperatorMinimumSeverity
    : 'high';
}

function normalizeReportContentMode(value: unknown): ReportContentMode {
  return value === 'custom' ? 'custom' : 'standard';
}

function readCustomReportTemplate(value: unknown) {
  const template = typeof value === 'string' ? value : DEFAULT_CUSTOM_REPORT_TEMPLATE;
  return template.trim() ? template : DEFAULT_CUSTOM_REPORT_TEMPLATE;
}

function normalizeConfigFunnelType(value: string | null | undefined): FunnelType | undefined {
  return value && configurableFunnelTypes.has(value as FunnelType) ? value as FunnelType : undefined;
}

function resolveConfigInterpretationInput(funnelType: string | null | undefined, primaryKpi: string | null | undefined) {
  const normalizedFunnelType = normalizeConfigFunnelType(funnelType);

  return {
    funnelType: normalizedFunnelType,
    primaryKpi: funnelType && !normalizedFunnelType ? undefined : primaryKpi,
  };
}

function normalizeQuietHour(value: string | null | undefined) {
  return value && value.trim() ? value.trim() : null;
}

function buildRecentSeedDates(days: number, timezone: string, now = new Date()) {
  const today = zonedDateString(now, timezone);
  return Array.from({ length: days }, (_, index) => shiftDateString(today, index - days));
}

function mapReportConfig(config: Awaited<ReturnType<typeof getReportConfigRecord>>) {
  const interpretation = resolveAccountInterpretation(resolveConfigInterpretationInput(config.funnelType, config.primaryKpi));

  return {
    id: config.id,
    timezone: config.timezone,
    deliveryTime: config.deliveryTime,
    deliveryCadence: deliveryCadenceDbToSlug[config.deliveryCadence],
    deliveryWeekday: config.deliveryWeekday,
    reportPeriod: reportPeriodDbToSlug[config.reportPeriod],
    comparisonMode: comparisonModeDbToSlug[config.comparisonMode],
    funnelType: interpretation.funnelType,
    primaryKpi: interpretation.primaryKpi,
    primaryKpiMode: config.primaryKpi === 'auto' ? 'auto' as const : 'manual' as const,
    includedPlatforms: normalizeConfigIncludedPlatforms(config.includedPlatforms),
    includedAccountIds: parseJsonStringArray(config.includedAccountIds),
    deliveryChannels: normalizeConfigDeliveryChannels(config.deliveryChannels),
    reportContentMode: normalizeReportContentMode(config.reportContentMode),
    customReportTemplate: readCustomReportTemplate(config.customReportTemplate),
    isEnabled: config.isEnabled,
    dailyBriefEnabled: config.dailyBriefEnabled ?? true,
    urgentAlertsEnabled: config.urgentAlertsEnabled ?? true,
    quietHoursStart: normalizeQuietHour(config.quietHoursStart),
    quietHoursEnd: normalizeQuietHour(config.quietHoursEnd),
    minimumSeverity: normalizeMinimumSeverity(config.minimumSeverity),
    weakSignalAlertsEnabled: config.weakSignalAlertsEnabled ?? false,
  };
}

async function assertActiveTenantSubscription(scope: AdPulseTenantScope) {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  await assertActiveWorkspaceSubscription({ id: resolvedScope.workspaceId, ownerUserId: resolvedScope.userId });
}

function reportConfigUniqueWhere(scope: AdPulseWorkspaceScope) {
  return { workspaceId: scope.workspaceId };
}

export function buildDefaultReportConfigRecord(scope: AdPulseTenantScope, email?: string | null) {
  const userId = getTenantUserId(scope);
  const defaults = buildDefaultReportConfigCreateInput({ userId, email });

  return {
    id: 'default',
    userId,
    workspaceId: getTenantWorkspaceId(scope),
    timezone: 'UTC',
    deliveryTime: '08:00',
    deliveryCadence: 'DAILY' as const,
    deliveryWeekday: 1,
    reportPeriod: 'YESTERDAY' as const,
    comparisonMode: 'PREVIOUS_PERIOD' as const,
    funnelType: defaults.funnelType,
    primaryKpi: defaults.primaryKpi,
    includedPlatforms: defaults.includedPlatforms,
    includedAccountIds: [],
    deliveryChannels: defaults.deliveryChannels,
    reportContentMode: 'standard',
    customReportTemplate: DEFAULT_CUSTOM_REPORT_TEMPLATE,
    isEnabled: defaults.isEnabled,
    dailyBriefEnabled: true,
    urgentAlertsEnabled: true,
    quietHoursStart: null,
    quietHoursEnd: null,
    minimumSeverity: 'high',
    weakSignalAlertsEnabled: false,
  };
}

export async function getReportConfigRecord(scope: AdPulseTenantScope, options: { createIfMissing?: boolean } = {}) {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  const userId = getTenantUserId(resolvedScope);
  const existingConfig = await prisma.reportConfig.findUnique({ where: reportConfigUniqueWhere(resolvedScope) });
  if (existingConfig) {
    return existingConfig;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true },
  });

  if (options.createIfMissing === false) {
    return buildDefaultReportConfigRecord(resolvedScope, user?.email);
  }

  return workspaceTransaction(resolvedScope.workspaceId, async (tx) => {
    const where = reportConfigUniqueWhere(resolvedScope);
    const config = await tx.reportConfig.findUnique({ where });
    return config || tx.reportConfig.create({
      data: {
        ...buildDefaultReportConfigCreateInput({ userId, email: user?.email }),
        ...tenantCreate(resolvedScope),
      },
    });
  });
}

export async function getConfig(scope: AdPulseTenantScope, options: { createIfMissing?: boolean } = {}) {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  const config = await getReportConfigRecord(resolvedScope, options);
  const accounts = await prisma.adAccount.findMany({
    where: tenantWhere(resolvedScope), select: reportScopeAccountSelect, orderBy: { createdAt: 'asc' },
  });
  return { ...mapReportConfig(config), scopeStatus: toReportScopeStatus(resolveReportScope(config, accounts)) };
}

export async function updateConfig(
  scope: AdPulseTenantScope,
  input: {
    timezone: string;
    deliveryTime: string;
    deliveryCadence: DeliveryCadenceSlug;
    deliveryWeekday: number;
    reportPeriod: keyof typeof reportPeriodSlugToDb;
    comparisonMode: ComparisonModeSlug;
    funnelType?: FunnelType;
    primaryKpi?: PrimaryKpi;
    primaryKpiMode?: 'auto' | 'manual';
    includedPlatforms: Array<keyof typeof platformSlugToDb>;
    includedAccountIds: string[];
    deliveryChannels: DeliveryChannelSlug[];
    reportContentMode?: ReportContentMode;
    customReportTemplate?: string | null;
    isEnabled: boolean;
    dailyBriefEnabled?: boolean;
    urgentAlertsEnabled?: boolean;
    quietHoursStart?: string | null;
    quietHoursEnd?: string | null;
    minimumSeverity?: OperatorMinimumSeverity;
    weakSignalAlertsEnabled?: boolean;
  },
) {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  await assertActiveTenantSubscription(resolvedScope);

  const timezone = canonicalReportingTimezone(input.timezone);
  if (!timezone) throw new BadRequestError('timezone must be a named IANA timezone');

  if (input.isEnabled && input.deliveryChannels.length === 0) {
    throw new BadRequestError('Select at least one delivery channel before enabling scheduled reports');
  }

  return workspaceTransaction(resolvedScope.workspaceId, async (tx) => {
    const accountIds = [...new Set(input.includedAccountIds)];
    const savedConfig = await tx.reportConfig.findUnique({
      where: reportConfigUniqueWhere(resolvedScope),
      select: { includedAccountIds: true },
    });
    // Accounts that were already in the scope can stay while they are unavailable. New ones must be selected and active.
    const savedAccountIds = new Set(parseJsonStringArray(savedConfig?.includedAccountIds));
    const addedAccountIds = accountIds.filter((id) => !savedAccountIds.has(id));
    if (addedAccountIds.length) {
      const eligible = await tx.adAccount.count({
        where: {
          ...tenantWhere(resolvedScope), id: { in: addedAccountIds }, isSelected: true, status: 'ACTIVE',
          platformConnection: { status: { in: ['CONNECTED', 'RECONNECT_REQUIRED'] } },
        },
      });
      if (eligible !== addedAccountIds.length) throw new BadRequestError('Selected ad accounts changed. Reload report settings and try again.');
    }

    if (input.deliveryChannels.length > 0) {
      await assertDeliverableChannels(
        resolvedScope,
        input.deliveryChannels,
        'Select at least one delivery channel before enabling scheduled reports',
        tx,
      );
    }

    const interpretation = resolveAccountInterpretation(resolveConfigInterpretationInput(input.funnelType, input.primaryKpi));
    const reportContentMode = input.reportContentMode !== undefined
      ? normalizeReportContentMode(input.reportContentMode)
      : undefined;
    const customReportTemplate = input.customReportTemplate !== undefined
      ? readCustomReportTemplate(normalizeCustomReportTemplate(input.customReportTemplate))
      : undefined;
    let templateForValidation = customReportTemplate;

    if (reportContentMode === 'custom' && templateForValidation === undefined) {
      const existingConfig = await tx.reportConfig.findUnique({
        where: reportConfigUniqueWhere(resolvedScope),
        select: { customReportTemplate: true },
      });
      templateForValidation = readCustomReportTemplate(existingConfig?.customReportTemplate);
    }

    if (reportContentMode === 'custom' || (reportContentMode === undefined && customReportTemplate !== undefined)) {
      try {
        validateCustomReportTemplate(templateForValidation || DEFAULT_CUSTOM_REPORT_TEMPLATE);
      } catch (error) {
        throw new BadRequestError(error instanceof Error ? error.message : 'Custom report template is invalid');
      }
    }

    const configData = {
      timezone,
      deliveryTime: input.deliveryTime,
      deliveryCadence: deliveryCadenceSlugToDb[input.deliveryCadence],
      deliveryWeekday: input.deliveryWeekday,
      reportPeriod: reportPeriodSlugToDb[input.reportPeriod],
      comparisonMode: comparisonModeSlugToDb[input.comparisonMode],
      funnelType: interpretation.funnelType,
      primaryKpi: input.primaryKpiMode === 'auto' ? 'auto' : interpretation.primaryKpi,
      includedPlatforms: input.includedPlatforms.map((platform) => platformSlugToDb[platform]),
      includedAccountIds: accountIds,
      deliveryChannels: input.deliveryChannels.map((channel) => deliveryChannelSlugToDb[channel]),
      ...(reportContentMode !== undefined ? { reportContentMode } : {}),
      ...(customReportTemplate !== undefined ? { customReportTemplate } : {}),
      isEnabled: input.isEnabled,
      ...(input.dailyBriefEnabled !== undefined ? { dailyBriefEnabled: input.dailyBriefEnabled } : {}),
      ...(input.urgentAlertsEnabled !== undefined ? { urgentAlertsEnabled: input.urgentAlertsEnabled } : {}),
      ...(input.quietHoursStart !== undefined ? { quietHoursStart: normalizeQuietHour(input.quietHoursStart) } : {}),
      ...(input.quietHoursEnd !== undefined ? { quietHoursEnd: normalizeQuietHour(input.quietHoursEnd) } : {}),
      ...(input.minimumSeverity !== undefined ? { minimumSeverity: input.minimumSeverity } : {}),
      ...(input.weakSignalAlertsEnabled !== undefined ? { weakSignalAlertsEnabled: input.weakSignalAlertsEnabled } : {}),
    };

    const config = await tx.reportConfig.upsert({
      where: reportConfigUniqueWhere(resolvedScope),
      update: configData,
      create: {
        ...tenantCreate(resolvedScope),
        ...configData,
      },
    });

    for (const [type, channel] of [['TELEGRAM', 'telegram'], ['SLACK', 'slack']] as const) {
      await tx.notificationChannel.updateMany({
        where: { workspaceId: resolvedScope.workspaceId, type },
        data: { isEnabled: input.deliveryChannels.includes(channel) },
      });
    }
    await invalidateDailyInsightSnapshots(resolvedScope, tx);

    return {
      id: config.id,
      updated: true,
    };
  });
}

/**
 * Collects the last seven days for a workspace that has no complete daily snapshot of them. Previews, filtered reports and
 * incomplete runs do not count. The saved report scope is read here and never changed.
 */
export async function bootstrapReportHistoryIfNeeded(
  scope: AdPulseTenantScope,
  generateReport: (
    scope: AdPulseTenantScope,
    deliver: boolean,
    input: { startDate: string; endDate: string; disableComparison: true; purpose: 'daily_snapshot' },
  ) => Promise<unknown>,
) {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  const userId = getTenantUserId(resolvedScope);
  const { config, scope: reportScope } = await loadReportScope(prisma, resolvedScope);
  if (reportScope.accounts.length === 0) return false;

  const seedDates = await findDueSnapshotDates(prisma, resolvedScope, buildRecentSeedDates(7, config?.timezone || 'UTC'));
  if (seedDates.length === 0) return false;
  let seededRuns = 0;

  logger.info('report_history_bootstrap_started', {
    userId,
    startDate: seedDates[0] || null,
    endDate: seedDates[seedDates.length - 1] || null,
    accountCount: reportScope.accounts.length,
    unavailableAccountCount: reportScope.unavailableAccounts.length,
  });

  for (const date of seedDates) {
    try {
      await generateReport(resolvedScope, false, {
        startDate: date,
        endDate: date,
        disableComparison: true,
        purpose: 'daily_snapshot',
      });
      seededRuns += 1;
    } catch (error) {
      logger.warn('report_history_bootstrap_failed_for_date', {
        userId,
        date,
        error,
      });
    }
  }

  logger.info('report_history_bootstrap_completed', {
    userId,
    seededRuns,
  });

  return seededRuns > 0;
}
