import { isReportCalendarDate } from '../../reportContract/reportCalendar';
import type { AdPlatform, ChangeMarkerType } from '../../../../generated/prisma/client';
import prisma from '../../../../lib/database';
import { logger } from '../../../../lib/logger';
import { BadRequestError, NotFoundError } from '../../../../middleware/errorHandler';
import { normalizePlatformAccountId } from '../../adMetrics/accountIds';
import { ChangeMarkerEvaluationService } from './changeMarkerEvaluation';
import {
  changeMarkerTypeSlugToDb,
  changeMarkerTypeDbToSlug,
  globalChangeMarkerAccountId,
  mapChangeMarkerDto,
  normalizeChangeMarkerCategory,
  normalizeChangeMarkerNote,
  platformToChangeMarkerDb,
  platformToChangeMarkerSlug,
  type ChangeMarkerCampaignOptionDto,
  type ChangeMarkerDto,
  type ChangeMarkerInput,
  type ChangeMarkerListInput,
  type ChangeMarkerUpdateInput,
} from './changeMarkerTypes';
import { isSupportedAdPlatform } from '../../adMetrics/platformCatalog';
import { findDueSnapshotDates } from '../../reportData/dailySnapshots';
import { type AdPulseTenantScope, getTenantUserId, resolveTenantWorkspaceScope, tenantCreate, tenantWhere } from '../../workspace/workspaceTenant';

type MarkerScopeInput = {
  accountId?: string | null;
  platform?: ChangeMarkerInput['platform'];
  campaignId?: string | null;
  subcampaignId?: string | null;
};

type StoredChangeMarker = {
  id: string;
  accountId: string;
  platform: AdPlatform | null;
  campaignId: string | null;
  subcampaignId: string | null;
  date: Date;
  type: ChangeMarkerType;
  category: string | null;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type ChangeMarkerEvaluationOptions = {
  allowReadMaintenance?: boolean;
  includeEvaluation?: boolean;
};

type DailyReportGenerator = (scope: AdPulseTenantScope, date: string) => Promise<unknown>;

const evaluationBackfillOffsets = [-7, -6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6, 7];
const maxEvaluationBackfillReports = 42;
const maxEvaluationReportsPerRead = 7;

function isDateString(value: string | undefined): value is string {
  return isReportCalendarDate(value);
}

/** Every other type says what changed. "Other" says nothing without a note. */
function assertChangeDescribed(isOther: boolean, note: string | null) {
  if (isOther && !note) {
    throw new BadRequestError('Describe what changed, or choose a change type');
  }
}

function toUtcDate(value: string, endOfDay = false) {
  return new Date(`${value}${endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z'}`);
}

function dateToString(value: Date) {
  return value.toISOString().slice(0, 10);
}

function shiftDateString(value: string, days: number) {
  const next = new Date(`${value}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return dateToString(next);
}

function daysBetween(startDate: string, endDate: string) {
  const start = new Date(`${startDate}T00:00:00.000Z`).getTime();
  const end = new Date(`${endDate}T00:00:00.000Z`).getTime();
  return Math.max(0, Math.floor((end - start) / 86400000));
}

function buildEvaluationBackfillDates(markers: StoredChangeMarker[], asOfDate: string) {
  const dates = new Set<string>();

  markers
    .slice()
    .sort((left, right) => right.date.getTime() - left.date.getTime())
    .forEach((marker) => {
      const markerDate = dateToString(marker.date);
      if (daysBetween(markerDate, asOfDate) < 3) {
        return;
      }

      evaluationBackfillOffsets.forEach((offset) => {
        const date = shiftDateString(markerDate, offset);
        if (date <= asOfDate) {
          dates.add(date);
        }
      });
    });

  return Array.from(dates).sort().slice(-maxEvaluationBackfillReports);
}

function normalizeScopedAccountId(accountId: string, platform?: string | null) {
  const normalizedAccountId = accountId.trim();
  return platform ? normalizePlatformAccountId(platform, normalizedAccountId) : normalizedAccountId;
}

function isGlobalMarkerScope(input: MarkerScopeInput) {
  return !input.accountId?.trim() && !input.platform && !input.campaignId && !input.subcampaignId;
}

function resolveStoredAccountId(input: MarkerScopeInput) {
  if (isGlobalMarkerScope(input)) {
    return globalChangeMarkerAccountId;
  }

  return normalizeScopedAccountId(input.accountId || '', input.platform);
}

function assertValidMarkerScope(input: MarkerScopeInput) {
  if ('platform' in input && input.platform && !isSupportedAdPlatform(input.platform)) {
    throw new BadRequestError('Unsupported platform');
  }

  if (input.campaignId && !input.platform) {
    throw new BadRequestError('Platform is required when scoping a change to a campaign');
  }

  if (input.subcampaignId && !input.platform) {
    throw new BadRequestError('Platform is required when scoping a change to a subcampaign');
  }

  if (input.subcampaignId && !input.campaignId) {
    throw new BadRequestError('Campaign scope is required when scoping a change to a subcampaign');
  }

  if (isGlobalMarkerScope(input)) {
    return;
  }

  if ((input.campaignId || input.subcampaignId) && !input.accountId?.trim()) {
    throw new BadRequestError('Account scope is required when scoping a change to a campaign');
  }

  if (input.platform && !input.accountId?.trim()) {
    throw new BadRequestError('Account scope is required when scoping a change to a platform');
  }

  if ('accountId' in input && input.accountId !== undefined && !input.accountId?.trim()) {
    throw new BadRequestError('Account scope is required when scoping a change to an account');
  }
}

export class ChangeMarkerService {
  private readonly evaluationService: ChangeMarkerEvaluationService;

  constructor(
    private readonly generateDailyReport: DailyReportGenerator,
    private readonly prismaClient: typeof prisma = prisma,
    evaluationService?: ChangeMarkerEvaluationService,
  ) {
    this.evaluationService = evaluationService || new ChangeMarkerEvaluationService(prismaClient);
  }

  private async assertKnownMarkerScope(scope: AdPulseTenantScope, input: MarkerScopeInput) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    if (isGlobalMarkerScope(input)) {
      return;
    }

    const platform = input.platform || null;
    const accountId = input.accountId?.trim();
    const platformDb = platformToChangeMarkerDb(platform);

    if (!platform || !platformDb || !accountId) {
      return;
    }

    const normalizedAccountId = normalizeScopedAccountId(accountId, platform);
    const campaignId = input.campaignId?.trim() || null;
    const subcampaignId = input.subcampaignId?.trim() || null;
    const baseWhere = {
      workspaceId: resolvedScope.workspaceId,
      platform: platformDb,
      accountId: normalizedAccountId,
      ...(campaignId ? { campaignId } : {}),
      reportRun: {
        ...tenantWhere(resolvedScope),
        status: 'SUCCESS' as const,
      },
    };

    if (subcampaignId) {
      const subcampaign = await this.prismaClient.reportMetricRow.findFirst({
        where: {
          ...baseWhere,
          entityLevel: 'SUBCAMPAIGN',
          entityId: subcampaignId,
        },
        select: { id: true },
      });

      if (!subcampaign) {
        throw new BadRequestError('Subcampaign scope was not found for this account');
      }

      return;
    }

    const [campaignRow, metricRow] = await Promise.all([
      this.prismaClient.reportCampaignRow.findFirst({
        where: baseWhere,
        select: { id: true },
      }),
      this.prismaClient.reportMetricRow.findFirst({
        where: baseWhere,
        select: { id: true },
      }),
    ]);

    if (!campaignRow && !metricRow) {
      throw new BadRequestError(campaignId
        ? 'Campaign scope was not found for this account'
        : 'Account scope was not found');
    }
  }

  private async maintainEvaluationReportCoverage(scope: AdPulseTenantScope, markers: StoredChangeMarker[]) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const userId = getTenantUserId(resolvedScope);
    const lastCompleteReportDate = shiftDateString(dateToString(new Date()), -1);
    const candidateDates = buildEvaluationBackfillDates(markers, lastCompleteReportDate);
    if (candidateDates.length === 0) {
      return;
    }

    // Newest dates first. Later reads fill the rest, so one page view never starts a long collection.
    const missingDates = (await findDueSnapshotDates(this.prismaClient, resolvedScope, candidateDates))
      .slice(-maxEvaluationReportsPerRead);

    for (const date of missingDates) {
      try {
        await this.generateDailyReport(resolvedScope, date);
      } catch (error) {
        logger.warn('change_marker_evaluation_report_backfill_failed', {
          userId,
          date,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  private async withEvaluation(scope: AdPulseTenantScope, markers: StoredChangeMarker[], options: ChangeMarkerEvaluationOptions = {}): Promise<ChangeMarkerDto[]> {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    if (options.includeEvaluation && options.allowReadMaintenance) {
      await this.maintainEvaluationReportCoverage(resolvedScope, markers);
    }

    const evaluations = options.includeEvaluation
      ? await this.evaluationService.evaluateMarkers(
          resolvedScope,
          markers.map((marker) => ({
            id: marker.id,
            accountId: marker.accountId,
            platform: platformToChangeMarkerSlug(marker.platform),
            campaignId: marker.campaignId,
            subcampaignId: marker.subcampaignId,
            date: marker.date,
            type: changeMarkerTypeDbToSlug[marker.type],
            category: normalizeChangeMarkerCategory(marker.category),
          })),
        )
      : new Map();

    return markers.map((marker) => mapChangeMarkerDto(marker, evaluations.get(marker.id) || null));
  }

  async create(scope: AdPulseTenantScope, input: ChangeMarkerInput, options: ChangeMarkerEvaluationOptions = {}) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    if (!isDateString(input.date)) {
      throw new BadRequestError('Invalid marker date');
    }

    assertChangeDescribed(input.type === 'other', normalizeChangeMarkerNote(input.note));
    assertValidMarkerScope(input);
    const platform = input.platform || null;
    await this.assertKnownMarkerScope(resolvedScope, {
      accountId: input.accountId,
      platform,
      campaignId: input.campaignId,
      subcampaignId: input.subcampaignId,
    });
    const marker = await this.prismaClient.changeMarker.create({
      data: {
        ...tenantCreate(resolvedScope),
        accountId: resolveStoredAccountId({
          accountId: input.accountId,
          platform,
          campaignId: input.campaignId,
          subcampaignId: input.subcampaignId,
        }),
        platform: platformToChangeMarkerDb(platform),
        campaignId: input.campaignId?.trim() || null,
        subcampaignId: input.subcampaignId?.trim() || null,
        date: toUtcDate(input.date),
        type: changeMarkerTypeSlugToDb[input.type],
        category: normalizeChangeMarkerCategory(input.category),
        note: normalizeChangeMarkerNote(input.note),
      },
    });

    return (await this.withEvaluation(resolvedScope, [marker], {
      ...options,
      includeEvaluation: options.includeEvaluation ?? true,
    }))[0];
  }

  async list(scope: AdPulseTenantScope, input: ChangeMarkerListInput = {}) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    if (input.startDate && !isDateString(input.startDate)) {
      throw new BadRequestError('Invalid start date');
    }

    if (input.endDate && !isDateString(input.endDate)) {
      throw new BadRequestError('Invalid end date');
    }

    if (input.startDate && input.endDate && input.endDate < input.startDate) {
      throw new BadRequestError('End date must be on or after start date');
    }

    if (input.platform && !isSupportedAdPlatform(input.platform)) {
      throw new BadRequestError('Unsupported platform');
    }

    const platform = input.platform || null;
    const normalizedAccountId = input.accountId ? normalizeScopedAccountId(input.accountId, platform) : null;
    const scopedWhere = {
      ...(platform ? { platform: platformToChangeMarkerDb(platform) } : {}),
      ...(normalizedAccountId ? { accountId: normalizedAccountId } : {}),
      ...(input.campaignId ? { campaignId: input.campaignId } : {}),
    };
    const hasScopedFilters = Object.keys(scopedWhere).length > 0;
    const markers = await this.prismaClient.changeMarker.findMany({
      where: {
        ...tenantWhere(resolvedScope),
        ...((input.startDate || input.endDate)
          ? {
              date: {
                ...(input.startDate ? { gte: toUtcDate(input.startDate) } : {}),
                ...(input.endDate ? { lte: toUtcDate(input.endDate, true) } : {}),
              },
            }
          : {}),
        ...(hasScopedFilters
          ? {
              OR: [
                scopedWhere,
                {
                  accountId: globalChangeMarkerAccountId,
                  platform: null,
                  campaignId: null,
                  subcampaignId: null,
                },
              ],
            }
          : {}),
      },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });

    return this.withEvaluation(resolvedScope, markers, {
      allowReadMaintenance: input.allowReadMaintenance,
      includeEvaluation: input.includeEvaluation ?? false,
    });
  }

  async update(scope: AdPulseTenantScope, markerId: string, input: ChangeMarkerUpdateInput, options: ChangeMarkerEvaluationOptions = {}) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const existingMarker = await this.prismaClient.changeMarker.findFirst({
      where: { id: markerId, ...tenantWhere(resolvedScope) },
    });

    if (!existingMarker) {
      throw new NotFoundError('Change marker not found');
    }

    const nextPlatform = Object.prototype.hasOwnProperty.call(input, 'platform')
      ? input.platform || null
      : platformToChangeMarkerSlug(existingMarker.platform);
    const nextCampaignId = Object.prototype.hasOwnProperty.call(input, 'campaignId')
      ? input.campaignId?.trim() || null
      : existingMarker.campaignId;
    const nextSubcampaignId = Object.prototype.hasOwnProperty.call(input, 'subcampaignId')
      ? input.subcampaignId?.trim() || null
      : existingMarker.subcampaignId;
    const nextAccountId = Object.prototype.hasOwnProperty.call(input, 'accountId')
      ? input.accountId?.trim() || null
      : existingMarker.accountId === globalChangeMarkerAccountId && !existingMarker.platform && !existingMarker.campaignId && !existingMarker.subcampaignId
        ? null
        : existingMarker.accountId;
    const scopeUpdated = Object.prototype.hasOwnProperty.call(input, 'accountId')
      || Object.prototype.hasOwnProperty.call(input, 'platform')
      || Object.prototype.hasOwnProperty.call(input, 'campaignId')
      || Object.prototype.hasOwnProperty.call(input, 'subcampaignId');

    assertValidMarkerScope({
      accountId: nextAccountId,
      platform: nextPlatform,
      campaignId: nextCampaignId,
      subcampaignId: nextSubcampaignId,
    });
    if (scopeUpdated) {
      await this.assertKnownMarkerScope(resolvedScope, {
        accountId: nextAccountId,
        platform: nextPlatform,
        campaignId: nextCampaignId,
        subcampaignId: nextSubcampaignId,
      });
    }

    if (input.date && !isDateString(input.date)) {
      throw new BadRequestError('Invalid marker date');
    }

    if (input.type !== undefined || input.note !== undefined) {
      assertChangeDescribed(
        input.type ? input.type === 'other' : existingMarker.type === changeMarkerTypeSlugToDb.other,
        input.note === undefined ? existingMarker.note : normalizeChangeMarkerNote(input.note),
      );
    }

    const updateResult = await this.prismaClient.changeMarker.updateMany({
      where: { id: markerId, ...tenantWhere(resolvedScope) },
      data: {
        ...(scopeUpdated
          ? {
              accountId: resolveStoredAccountId({
                accountId: nextAccountId,
                platform: nextPlatform,
                campaignId: nextCampaignId,
                subcampaignId: nextSubcampaignId,
              }),
              platform: platformToChangeMarkerDb(nextPlatform),
              campaignId: nextCampaignId,
              subcampaignId: nextSubcampaignId,
            }
          : {}),
        ...(Object.prototype.hasOwnProperty.call(input, 'date') ? { date: toUtcDate(input.date || existingMarker.date.toISOString().slice(0, 10)) } : {}),
        ...(Object.prototype.hasOwnProperty.call(input, 'type') && input.type ? { type: changeMarkerTypeSlugToDb[input.type] } : {}),
        ...(Object.prototype.hasOwnProperty.call(input, 'category') ? { category: normalizeChangeMarkerCategory(input.category) } : {}),
        ...(Object.prototype.hasOwnProperty.call(input, 'note') ? { note: normalizeChangeMarkerNote(input.note) } : {}),
      },
    });

    if (updateResult.count !== 1) {
      throw new NotFoundError('Change marker not found');
    }

    const marker = await this.prismaClient.changeMarker.findFirst({
      where: { id: markerId, ...tenantWhere(resolvedScope) },
    });

    if (!marker) {
      throw new NotFoundError('Change marker not found');
    }

    return (await this.withEvaluation(resolvedScope, [marker], {
      ...options,
      includeEvaluation: options.includeEvaluation ?? true,
    }))[0];
  }

  async remove(scope: AdPulseTenantScope, markerId: string) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const existingMarker = await this.prismaClient.changeMarker.findFirst({
      where: { id: markerId, ...tenantWhere(resolvedScope) },
      select: { id: true },
    });

    if (!existingMarker) {
      throw new NotFoundError('Change marker not found');
    }

    await this.prismaClient.changeMarker.deleteMany({ where: { id: markerId, ...tenantWhere(resolvedScope) } });
  }

  async listKnownCampaigns(scope: AdPulseTenantScope): Promise<ChangeMarkerCampaignOptionDto[]> {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const [campaignRows, metricRows] = await Promise.all([
      this.prismaClient.reportCampaignRow.findMany({
        where: {
          workspaceId: resolvedScope.workspaceId,
          reportRun: {
            ...tenantWhere(resolvedScope),
            status: 'SUCCESS',
          },
        },
        select: {
          platform: true,
          accountId: true,
          accountName: true,
          campaignId: true,
          campaignName: true,
          status: true,
          reportRun: {
            select: { createdAt: true },
          },
        },
        orderBy: [{ reportRun: { createdAt: 'desc' } }, { createdAt: 'desc' }],
      }),
      this.prismaClient.reportMetricRow.findMany({
        where: {
          workspaceId: resolvedScope.workspaceId,
          reportRun: {
            ...tenantWhere(resolvedScope),
            status: 'SUCCESS',
          },
        },
        select: {
          platform: true,
          accountId: true,
          accountName: true,
          campaignId: true,
          campaignName: true,
          status: true,
          reportRun: {
            select: { createdAt: true },
          },
        },
        orderBy: [{ reportRun: { createdAt: 'desc' } }, { createdAt: 'desc' }],
      }),
    ]);

    const campaigns = new Map<string, ChangeMarkerCampaignOptionDto>();

    [...campaignRows, ...metricRows]
      .sort((left, right) => right.reportRun.createdAt.getTime() - left.reportRun.createdAt.getTime())
      .forEach((row) => {
      const platform = platformToChangeMarkerSlug(row.platform);
      if (!platform) {
        return;
      }

      const key = `${platform}:${row.accountId}:${row.campaignId}`;
      if (campaigns.has(key)) {
        return;
      }

      campaigns.set(key, {
        platform,
        accountId: row.accountId,
        accountName: row.accountName,
        campaignId: row.campaignId,
        campaignName: row.campaignName,
        status: row.status,
      });
      });

    return Array.from(campaigns.values()).sort((left, right) => {
      return left.campaignName.localeCompare(right.campaignName)
        || left.accountName.localeCompare(right.accountName)
        || left.platform.localeCompare(right.platform)
        || left.campaignId.localeCompare(right.campaignId);
    });
  }
}
