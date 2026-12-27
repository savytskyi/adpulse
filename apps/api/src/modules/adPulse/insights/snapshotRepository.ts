import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { toUtcDate } from './math';
import type { DateRange } from '../types';
import type { DailyInsightsResponse } from './types';
import { type AdPulseTenantScope, getTenantUserId, resolveTenantWorkspaceScope } from '../workspace/workspaceTenant';

export type StoredDailyInsightsPayload = Omit<DailyInsightsResponse, 'groupedBySeverity'> & { sourceRevision?: string };

export interface DailyInsightSnapshotRecord {
  id: string;
  userId: string;
  scopeKey: string;
  range: DateRange;
  payload: StoredDailyInsightsPayload;
  createdAt: string;
  updatedAt: string;
}

export interface DailyInsightSnapshotRepository {
  findByScope(scope: AdPulseTenantScope, scopeKey: string, range: DateRange): Promise<DailyInsightSnapshotRecord | null>;
  upsert(scope: AdPulseTenantScope, scopeKey: string, range: DateRange, payload: StoredDailyInsightsPayload): Promise<void>;
}

function mapSnapshotRecord(record: {
  id: string;
  userId: string;
  scopeKey: string;
  periodStart: Date;
  periodEnd: Date;
  payload: unknown;
  createdAt: Date;
  updatedAt: Date;
}): DailyInsightSnapshotRecord {
  return {
    id: record.id,
    userId: record.userId,
    scopeKey: record.scopeKey,
    range: {
      start: record.periodStart.toISOString().slice(0, 10),
      end: record.periodEnd.toISOString().slice(0, 10),
    },
    payload: record.payload as StoredDailyInsightsPayload,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export class PrismaDailyInsightSnapshotRepository implements DailyInsightSnapshotRepository {
  constructor(private readonly prismaClient: typeof prisma = prisma) {}

  async findByScope(scope: AdPulseTenantScope, scopeKey: string, range: DateRange) {
    const snapshotModel = (this.prismaClient as Partial<typeof prisma>).dailyInsightSnapshot;
    if (!snapshotModel?.findFirst) {
      return null;
    }
    const resolvedScope = await resolveTenantWorkspaceScope(scope);

    const record = await snapshotModel.findFirst({
      where: {
        userId: getTenantUserId(resolvedScope),
        workspaceId: resolvedScope.workspaceId,
        scopeKey,
        periodStart: toUtcDate(range.start),
        periodEnd: toUtcDate(range.end, true),
      },
    });

    return record ? mapSnapshotRecord(record) : null;
  }

  async upsert(scope: AdPulseTenantScope, scopeKey: string, range: DateRange, payload: StoredDailyInsightsPayload) {
    const snapshotModel = (this.prismaClient as Partial<typeof prisma>).dailyInsightSnapshot;
    if (!snapshotModel?.upsert) {
      return;
    }
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const userId = getTenantUserId(resolvedScope);

    await snapshotModel.upsert({
      where: {
        workspaceId_scopeKey_periodStart_periodEnd: {
          workspaceId: resolvedScope.workspaceId,
          scopeKey,
          periodStart: toUtcDate(range.start),
          periodEnd: toUtcDate(range.end, true),
        },
      },
      update: {
        payload: payload as unknown as Prisma.InputJsonValue,
      },
      create: {
        userId,
        workspaceId: resolvedScope.workspaceId,
        scopeKey,
        periodStart: toUtcDate(range.start),
        periodEnd: toUtcDate(range.end, true),
        payload: payload as unknown as Prisma.InputJsonValue,
      },
    });
  }
}
