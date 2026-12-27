import { randomUUID } from 'crypto';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { BadRequestError } from '../../../middleware/errorHandler';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import {
  getOrganicSocialProviderLabel,
  isOrganicSocialProviderSlug,
  organicSocialMetricKeys,
  type OrganicSocialMetricInput,
  type OrganicSocialMetricRow,
  type OrganicSocialMetricTotals,
  type OrganicSocialProviderSlug,
  type OrganicSocialReportResponse,
  type OrganicSocialSumMetricKey,
} from './organicSocialTypes';
import { toDateString, toUtcDate } from '../socialAudienceTypes';

type StoredOrganicSocialMetricRow = {
  provider: string;
  externalAccountId: string;
  sourceName: string | null;
  sourceUsername: string | null;
  date: Date;
  timezone: string | null;
  postsPublished: number | null;
  repliesSent: number | null;
  repliesReceived: number | null;
  followerCount: number | null;
  followerDelta: number | null;
  impressions: number | null;
  views: number | null;
  profileViews: number | null;
  reach: number | null;
  engagements: number | null;
  rawMetrics: Prisma.JsonValue | null;
  rawPayload: Prisma.JsonValue | null;
};

type OrganicSocialReportInput = {
  dateFrom: string;
  dateTo: string;
  providers?: OrganicSocialProviderSlug[];
  sourceIds?: string[];
  sourceKeys?: string[];
};

type OrganicSocialReportSourceFilter = {
  provider: OrganicSocialProviderSlug;
  sourceId: string;
};

type PriorFollowerCountRow = {
  date: Date;
  followerCount: number | null;
};

type StoredFollowerSnapshotBoundaryRow = {
  baselineFollowerCount: number | null;
  baselineFollowerCountDate: Date | null;
  externalAccountId: string;
  followerCount: number | null;
  followerCountDate: Date | null;
  provider: string;
  sourceName: string | null;
  sourceUsername: string | null;
};

const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/;
const nullableSumKeys = ['postsPublished', 'repliesSent', 'repliesReceived', 'followerDelta', 'impressions', 'views', 'profileViews', 'reach', 'engagements'] as const satisfies readonly OrganicSocialSumMetricKey[];

function normalizeDateString(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!dateOnlyPattern.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new BadRequestError('Organic social metric date must be a valid YYYY-MM-DD date');
  }

  return value;
}

function normalizeOptionalText(value: string | null | undefined, maxLength = 255) {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function normalizeSourceKey(value: string | null | undefined): OrganicSocialReportSourceFilter | null {
  const normalized = normalizeOptionalText(value, 600);
  if (!normalized) {
    return null;
  }

  const separatorIndex = normalized.indexOf(':');
  if (separatorIndex <= 0) {
    return null;
  }

  const provider = normalized.slice(0, separatorIndex);
  if (!isOrganicSocialProviderSlug(provider)) {
    return null;
  }

  const encodedSourceId = normalized.slice(separatorIndex + 1);
  if (!encodedSourceId) {
    return null;
  }

  try {
    const sourceId = normalizeOptionalText(decodeURIComponent(encodedSourceId));
    return sourceId ? { provider, sourceId } : null;
  } catch {
    return null;
  }
}

function normalizeMetricCount(value: number | string | null | undefined, allowNegative = false) {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const numericValue = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numericValue)) {
    return null;
  }

  const rounded = Math.round(numericValue);
  return allowNegative ? rounded : Math.max(0, rounded);
}

function normalizeJsonRecord(value: Record<string, unknown> | null | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function hasAnyMetric(row: OrganicSocialMetricRow) {
  return row.followerCount !== null || organicSocialMetricKeys.some((key) => row[key] !== null);
}

function toJsonParam(value: Record<string, unknown> | null) {
  return value === null ? null : JSON.stringify(value);
}

function normalizeStoredJson(value: Prisma.JsonValue | null) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function normalizeStoredUsername(value: unknown) {
  const username = typeof value === 'string' || typeof value === 'number'
    ? normalizeOptionalText(String(value), 255)
    : null;
  return username ? username.replace(/^@+/, '') || null : null;
}

async function attachDerivedFollowerDeltas(userId: string, workspaceId: string, rows: OrganicSocialMetricRow[], tx: Prisma.TransactionClient = prisma) {
  const rowsBySource = new Map<string, OrganicSocialMetricRow[]>();
  rows.forEach((row) => {
    if (row.followerCount === null) {
      return;
    }

    const sourceKey = `${row.provider}\u0001${row.externalAccountId}`;
    rowsBySource.set(sourceKey, [...(rowsBySource.get(sourceKey) || []), row]);
  });

  for (const sourceRows of rowsBySource.values()) {
    const sortedRows = [...sourceRows].sort((a, b) => a.date.localeCompare(b.date));
    const firstRow = sortedRows[0];
    if (!firstRow) {
      continue;
    }

    const priorRows = await tx.$queryRaw<PriorFollowerCountRow[]>(Prisma.sql`
      SELECT "date", "followerCount"
      FROM "OrganicSocialDailyMetric"
      WHERE "userId" = ${userId}
        AND "workspaceId" = ${workspaceId}
        AND "provider" = ${firstRow.provider}
        AND "externalAccountId" = ${firstRow.externalAccountId}
        AND "date" < ${toUtcDate(firstRow.date)}
        AND "followerCount" IS NOT NULL
      ORDER BY "date" DESC
      LIMIT 1
    `);
    let previousFollowerCount = priorRows[0]?.followerCount ?? null;

    sortedRows.forEach((row) => {
      if (row.followerCount === null) {
        return;
      }

      if (row.followerDelta === null && previousFollowerCount !== null) {
        row.followerDelta = row.followerCount - previousFollowerCount;
      }
      previousFollowerCount = row.followerCount;
    });
  }
}

export function normalizeOrganicSocialMetricInput(input: OrganicSocialMetricInput): OrganicSocialMetricRow {
  const provider = input.provider;
  if (!isOrganicSocialProviderSlug(provider)) {
    throw new BadRequestError('Unsupported organic social provider');
  }

  const externalAccountId = normalizeOptionalText(input.externalAccountId);
  if (!externalAccountId) {
    throw new BadRequestError('Organic social metric externalAccountId is required');
  }

  return {
    date: normalizeDateString(input.date),
    provider,
    providerLabel: getOrganicSocialProviderLabel(provider),
    externalAccountId,
    sourceName: normalizeOptionalText(input.sourceName),
    sourceUsername: null,
    timezone: normalizeOptionalText(input.timezone, 100),
    postsPublished: normalizeMetricCount(input.postsPublished),
    repliesSent: normalizeMetricCount(input.repliesSent),
    repliesReceived: normalizeMetricCount(input.repliesReceived),
    followerCount: normalizeMetricCount(input.followerCount),
    followerDelta: normalizeMetricCount(input.followerDelta, true),
    impressions: normalizeMetricCount(input.impressions),
    views: normalizeMetricCount(input.views),
    profileViews: normalizeMetricCount(input.profileViews),
    reach: normalizeMetricCount(input.reach),
    engagements: normalizeMetricCount(input.engagements),
    rawMetrics: normalizeJsonRecord(input.rawMetrics),
    rawPayload: normalizeJsonRecord(input.rawPayload),
  };
}

export function buildOrganicSocialMetricTotals(rows: OrganicSocialMetricRow[]): OrganicSocialMetricTotals {
  const totals = Object.fromEntries(nullableSumKeys.map((key) => [key, 0])) as Record<OrganicSocialSumMetricKey, number>;
  const latestFollowerCounts = new Map<string, { date: string; followerCount: number }>();

  rows.forEach((row) => {
    nullableSumKeys.forEach((key) => {
      totals[key] += row[key] || 0;
    });

    if (row.followerCount === null) {
      return;
    }

    const sourceKey = `${row.provider}\u0001${row.externalAccountId}`;
    const existing = latestFollowerCounts.get(sourceKey);
    if (!existing || row.date >= existing.date) {
      latestFollowerCounts.set(sourceKey, { date: row.date, followerCount: row.followerCount });
    }
  });

  const followerCounts = Array.from(latestFollowerCounts.values());
  return {
    ...totals,
    followerCountEndOfPeriod: followerCounts.length > 0
      ? followerCounts.reduce((sum, row) => sum + row.followerCount, 0)
      : null,
  };
}

function mapStoredRow(row: StoredOrganicSocialMetricRow): OrganicSocialMetricRow | null {
  if (!isOrganicSocialProviderSlug(row.provider)) {
    return null;
  }

  return {
    date: toDateString(row.date),
    provider: row.provider,
    providerLabel: getOrganicSocialProviderLabel(row.provider),
    externalAccountId: row.externalAccountId,
    sourceName: row.sourceName,
    sourceUsername: normalizeStoredUsername(row.sourceUsername),
    timezone: row.timezone,
    postsPublished: row.postsPublished,
    repliesSent: row.repliesSent,
    repliesReceived: row.repliesReceived,
    followerCount: row.followerCount,
    followerDelta: row.followerDelta,
    impressions: row.impressions,
    views: row.views,
    profileViews: row.profileViews,
    reach: row.reach,
    engagements: row.engagements,
    rawMetrics: normalizeStoredJson(row.rawMetrics),
    rawPayload: normalizeStoredJson(row.rawPayload),
  };
}

function buildSourceKey(provider: string, externalAccountId: string) {
  return `${provider}\u0001${externalAccountId}`;
}

function buildSourceDateKey(provider: string, externalAccountId: string, date: string) {
  return `${buildSourceKey(provider, externalAccountId)}\u0001${date}`;
}

function hasValidFollowerSnapshot(row: StoredFollowerSnapshotBoundaryRow) {
  return isOrganicSocialProviderSlug(row.provider)
    && typeof row.externalAccountId === 'string'
    && row.externalAccountId.length > 0
    && row.followerCountDate instanceof Date
    && !Number.isNaN(row.followerCountDate.getTime())
    && typeof row.followerCount === 'number'
    && Number.isFinite(row.followerCount);
}

function buildFollowerSnapshotRow(row: StoredFollowerSnapshotBoundaryRow, followerDelta: number | null): OrganicSocialMetricRow {
  return {
    date: toDateString(row.followerCountDate as Date),
    provider: row.provider as OrganicSocialMetricRow['provider'],
    providerLabel: getOrganicSocialProviderLabel(row.provider as OrganicSocialMetricRow['provider']),
    externalAccountId: row.externalAccountId,
    sourceName: row.sourceName,
    sourceUsername: normalizeStoredUsername(row.sourceUsername),
    timezone: null,
    postsPublished: null,
    repliesSent: null,
    repliesReceived: null,
    followerCount: row.followerCount,
    followerDelta,
    impressions: null,
    views: null,
    profileViews: null,
    reach: null,
    engagements: null,
    rawMetrics: null,
    rawPayload: null,
  };
}

function enrichRowsWithFollowerSnapshotBoundaries(rows: OrganicSocialMetricRow[], snapshotRows: StoredFollowerSnapshotBoundaryRow[]) {
  if (snapshotRows.length === 0) {
    return rows;
  }

  const nextRows = rows.map((row) => ({ ...row }));
  const rowIndexBySourceDate = new Map<string, number>();
  const sourceHasFollowerDelta = new Map<string, boolean>();

  nextRows.forEach((row, index) => {
    const sourceKey = buildSourceKey(row.provider, row.externalAccountId);
    rowIndexBySourceDate.set(buildSourceDateKey(row.provider, row.externalAccountId, row.date), index);
    sourceHasFollowerDelta.set(sourceKey, Boolean(sourceHasFollowerDelta.get(sourceKey) || row.followerDelta !== null));
  });

  snapshotRows.filter(hasValidFollowerSnapshot).forEach((snapshot) => {
    const snapshotDate = toDateString(snapshot.followerCountDate as Date);
    const sourceKey = buildSourceKey(snapshot.provider, snapshot.externalAccountId);
    const sourceDateKey = buildSourceDateKey(snapshot.provider, snapshot.externalAccountId, snapshotDate);
    const hasFollowerDelta = sourceHasFollowerDelta.get(sourceKey) || false;
    const derivedFollowerDelta = !hasFollowerDelta && typeof snapshot.baselineFollowerCount === 'number' && Number.isFinite(snapshot.baselineFollowerCount)
      ? (snapshot.followerCount as number) - snapshot.baselineFollowerCount
      : null;
    const existingRowIndex = rowIndexBySourceDate.get(sourceDateKey);

    if (existingRowIndex !== undefined) {
      const existingRow = nextRows[existingRowIndex];
      existingRow.followerCount = existingRow.followerCount ?? snapshot.followerCount;
      existingRow.followerDelta = existingRow.followerDelta ?? derivedFollowerDelta;
      if (derivedFollowerDelta !== null) {
        sourceHasFollowerDelta.set(sourceKey, true);
      }
      return;
    }

    nextRows.push(buildFollowerSnapshotRow(snapshot, derivedFollowerDelta));
    rowIndexBySourceDate.set(sourceDateKey, nextRows.length - 1);
    if (derivedFollowerDelta !== null) {
      sourceHasFollowerDelta.set(sourceKey, true);
    }
  });

  return nextRows.sort((left, right) => left.date.localeCompare(right.date)
    || left.provider.localeCompare(right.provider)
    || (left.sourceName || left.externalAccountId).localeCompare(right.sourceName || right.externalAccountId)
    || left.externalAccountId.localeCompare(right.externalAccountId));
}

export class OrganicSocialMetricsService {
  async upsertDailyMetrics(scope: Pick<AdPulseTenantScope, 'userId' | 'workspaceId'>, inputs: OrganicSocialMetricInput[], tx?: Prisma.TransactionClient) {
    const { userId, workspaceId } = scope;
    const rows = inputs
      .map((input) => normalizeOrganicSocialMetricInput(input))
      .filter(hasAnyMetric);

    if (rows.length === 0) {
      return { upserted: 0 };
    }

    await attachDerivedFollowerDeltas(userId, workspaceId, rows, tx);

    const write = (client: Prisma.TransactionClient) => rows.map((row) => client.$executeRaw`
      INSERT INTO "OrganicSocialDailyMetric" (
        "id", "userId", "workspaceId", "provider", "externalAccountId", "sourceName", "date", "timezone",
        "postsPublished", "repliesSent", "repliesReceived", "followerCount", "followerDelta",
        "impressions", "views", "profileViews", "reach", "engagements", "rawMetrics", "rawPayload", "updatedAt"
      ) VALUES (
        ${randomUUID()}, ${userId}, ${workspaceId}, ${row.provider}, ${row.externalAccountId}, ${row.sourceName}, ${toUtcDate(row.date)}, ${row.timezone},
        ${row.postsPublished}, ${row.repliesSent}, ${row.repliesReceived}, ${row.followerCount}, ${row.followerDelta},
        ${row.impressions}, ${row.views}, ${row.profileViews}, ${row.reach}, ${row.engagements}, ${toJsonParam(row.rawMetrics)}::jsonb, ${toJsonParam(row.rawPayload)}::jsonb, now()
      )
      ON CONFLICT ("workspaceId", "provider", "externalAccountId", "date") DO UPDATE SET
        "sourceName" = EXCLUDED."sourceName",
        "timezone" = EXCLUDED."timezone",
        "postsPublished" = COALESCE(EXCLUDED."postsPublished", "OrganicSocialDailyMetric"."postsPublished"),
        "repliesSent" = COALESCE(EXCLUDED."repliesSent", "OrganicSocialDailyMetric"."repliesSent"),
        "repliesReceived" = COALESCE(EXCLUDED."repliesReceived", "OrganicSocialDailyMetric"."repliesReceived"),
        "followerCount" = COALESCE(EXCLUDED."followerCount", "OrganicSocialDailyMetric"."followerCount"),
        "followerDelta" = COALESCE(EXCLUDED."followerDelta", "OrganicSocialDailyMetric"."followerDelta"),
        "impressions" = COALESCE(EXCLUDED."impressions", "OrganicSocialDailyMetric"."impressions"),
        "views" = COALESCE(EXCLUDED."views", "OrganicSocialDailyMetric"."views"),
        "profileViews" = COALESCE(EXCLUDED."profileViews", "OrganicSocialDailyMetric"."profileViews"),
        "reach" = COALESCE(EXCLUDED."reach", "OrganicSocialDailyMetric"."reach"),
        "engagements" = COALESCE(EXCLUDED."engagements", "OrganicSocialDailyMetric"."engagements"),
        "rawMetrics" = COALESCE(EXCLUDED."rawMetrics", "OrganicSocialDailyMetric"."rawMetrics"),
        "rawPayload" = COALESCE(EXCLUDED."rawPayload", "OrganicSocialDailyMetric"."rawPayload"),
        "syncedAt" = now(),
        "updatedAt" = now()
    `);
    if (tx) await Promise.all(write(tx));
    else await prisma.$transaction(write(prisma));

    return { upserted: rows.length };
  }

  async getReport(scope: AdPulseTenantScope, input: OrganicSocialReportInput): Promise<OrganicSocialReportResponse> {
    const { userId, workspaceId } = scope;
    const dateFrom = normalizeDateString(input.dateFrom);
    const dateTo = normalizeDateString(input.dateTo);
    if (dateTo < dateFrom) {
      throw new BadRequestError('dateTo must be on or after dateFrom');
    }

    const providers = (input.providers || []).filter(isOrganicSocialProviderSlug);
    const sourceIds = (input.sourceIds || [])
      .map((sourceId) => normalizeOptionalText(sourceId))
      .filter((sourceId): sourceId is string => Boolean(sourceId));
    const hasSourceKeyFilter = Boolean(input.sourceKeys?.length);
    const sourceFilters = (input.sourceKeys || [])
      .map((sourceKey) => normalizeSourceKey(sourceKey))
      .filter((sourceFilter): sourceFilter is OrganicSocialReportSourceFilter => Boolean(sourceFilter));
    const providerFilter = providers.length > 0 ? Prisma.sql`AND m."provider" IN (${Prisma.join(providers)})` : Prisma.empty;
    const sourceFilter = hasSourceKeyFilter
      ? sourceFilters.length > 0
        ? Prisma.sql`AND (m."provider", m."externalAccountId") IN (${Prisma.join(sourceFilters.map((sourceFilter) => Prisma.sql`(${sourceFilter.provider}, ${sourceFilter.sourceId})`))})`
        : Prisma.sql`AND 1 = 0`
      : sourceIds.length > 0 ? Prisma.sql`AND m."externalAccountId" IN (${Prisma.join(sourceIds)})` : Prisma.empty;
    const storedRows = await prisma.$queryRaw<StoredOrganicSocialMetricRow[]>(Prisma.sql`
      WITH source_candidates AS (
        SELECT c."provider", c."externalAccountId", NULLIF(BTRIM(c."metadata"->>'username'), '') AS "sourceUsername", 0 AS "sourcePriority"
        FROM "OrganicSocialConnection" c
        JOIN "OrganicSocialAuthConnection" a ON a."id" = c."authConnectionId"
        WHERE c."userId" = ${userId}
          AND c."workspaceId" = ${workspaceId}
          AND c."status" <> ${'DISCONNECTED'}::"PlatformConnectionStatus"
          AND a."status" <> ${'DISCONNECTED'}::"PlatformConnectionStatus"
          AND a."externalUserId" = c."externalAccountId"

        UNION ALL

        SELECT
          CASE c."provider"::text
            WHEN 'FACEBOOK_PAGE' THEN 'facebook_page'
            WHEN 'INSTAGRAM' THEN 'instagram'
          END AS "provider",
          c."externalAccountId",
          NULLIF(BTRIM(c."metadata"->>'username'), '') AS "sourceUsername",
          1 AS "sourcePriority"
        FROM "SocialAudienceConnection" c
        JOIN "SocialAudienceAuthConnection" a ON a."id" = c."authConnectionId"
        WHERE c."userId" = ${userId}
          AND c."workspaceId" = ${workspaceId}
          AND c."provider"::text IN (${Prisma.join(['FACEBOOK_PAGE', 'INSTAGRAM'])})
          AND c."isSelected" = TRUE
          AND c."status" <> ${'DISCONNECTED'}::"PlatformConnectionStatus"
          AND a."status" <> ${'DISCONNECTED'}::"PlatformConnectionStatus"
      ), active_sources AS (
        SELECT DISTINCT ON ("provider", "externalAccountId") "provider", "externalAccountId", "sourceUsername"
        FROM source_candidates
        ORDER BY "provider" ASC, "externalAccountId" ASC, ("sourceUsername" IS NULL) ASC, "sourcePriority" ASC
      )
      SELECT
        m."provider", m."externalAccountId", m."sourceName", s."sourceUsername", m."date", m."timezone",
        m."postsPublished", m."repliesSent", m."repliesReceived", m."followerCount", m."followerDelta",
        m."impressions", m."views", m."profileViews", m."reach", m."engagements", m."rawMetrics", m."rawPayload"
      FROM "OrganicSocialDailyMetric" m
      JOIN active_sources s
        ON s."provider" = m."provider"
       AND s."externalAccountId" = m."externalAccountId"
      WHERE m."userId" = ${userId}
        AND m."workspaceId" = ${workspaceId}
        AND m."date" >= ${toUtcDate(dateFrom)}
        AND m."date" <= ${toUtcDate(dateTo)}
        ${providerFilter}
        ${sourceFilter}
      ORDER BY m."date" ASC, m."provider" ASC, m."sourceName" ASC, m."externalAccountId" ASC
    `);
    const followerSnapshotRows = await prisma.$queryRaw<StoredFollowerSnapshotBoundaryRow[]>(Prisma.sql`
      WITH source_candidates AS (
        SELECT c."provider", c."externalAccountId", NULLIF(BTRIM(c."metadata"->>'username'), '') AS "sourceUsername", 0 AS "sourcePriority"
        FROM "OrganicSocialConnection" c
        JOIN "OrganicSocialAuthConnection" a ON a."id" = c."authConnectionId"
        WHERE c."userId" = ${userId}
          AND c."workspaceId" = ${workspaceId}
          AND c."status" <> ${'DISCONNECTED'}::"PlatformConnectionStatus"
          AND a."status" <> ${'DISCONNECTED'}::"PlatformConnectionStatus"
          AND a."externalUserId" = c."externalAccountId"

        UNION ALL

        SELECT
          CASE c."provider"::text
            WHEN 'FACEBOOK_PAGE' THEN 'facebook_page'
            WHEN 'INSTAGRAM' THEN 'instagram'
          END AS "provider",
          c."externalAccountId",
          NULLIF(BTRIM(c."metadata"->>'username'), '') AS "sourceUsername",
          1 AS "sourcePriority"
        FROM "SocialAudienceConnection" c
        JOIN "SocialAudienceAuthConnection" a ON a."id" = c."authConnectionId"
        WHERE c."userId" = ${userId}
          AND c."workspaceId" = ${workspaceId}
          AND c."provider"::text IN (${Prisma.join(['FACEBOOK_PAGE', 'INSTAGRAM'])})
          AND c."isSelected" = TRUE
          AND c."status" <> ${'DISCONNECTED'}::"PlatformConnectionStatus"
          AND a."status" <> ${'DISCONNECTED'}::"PlatformConnectionStatus"
      ), active_sources AS (
        SELECT DISTINCT ON ("provider", "externalAccountId") "provider", "externalAccountId", "sourceUsername"
        FROM source_candidates
        ORDER BY "provider" ASC, "externalAccountId" ASC, ("sourceUsername" IS NULL) ASC, "sourcePriority" ASC
      ), end_snapshots AS (
        SELECT DISTINCT ON (m."provider", m."externalAccountId")
          m."provider", m."externalAccountId", m."sourceName", s."sourceUsername", m."date", m."followerCount"
        FROM "OrganicSocialDailyMetric" m
        JOIN active_sources s
          ON s."provider" = m."provider"
         AND s."externalAccountId" = m."externalAccountId"
        WHERE m."userId" = ${userId}
          AND m."workspaceId" = ${workspaceId}
          AND m."date" >= ${toUtcDate(dateFrom)}
          AND m."date" <= ${toUtcDate(dateTo)}
          AND m."followerCount" IS NOT NULL
          ${providerFilter}
          ${sourceFilter}
        ORDER BY m."provider" ASC, m."externalAccountId" ASC, m."date" DESC
      ), baseline_snapshots AS (
        SELECT DISTINCT ON (m."provider", m."externalAccountId")
          m."provider", m."externalAccountId", m."date", m."followerCount"
        FROM "OrganicSocialDailyMetric" m
        JOIN active_sources s
          ON s."provider" = m."provider"
         AND s."externalAccountId" = m."externalAccountId"
        WHERE m."userId" = ${userId}
          AND m."workspaceId" = ${workspaceId}
          AND m."date" < ${toUtcDate(dateFrom)}
          AND m."followerCount" IS NOT NULL
          ${providerFilter}
          ${sourceFilter}
        ORDER BY m."provider" ASC, m."externalAccountId" ASC, m."date" DESC
      )
      SELECT
        e."provider",
        e."externalAccountId",
        e."sourceName",
        e."sourceUsername",
        e."date" AS "followerCountDate",
        e."followerCount",
        b."date" AS "baselineFollowerCountDate",
        b."followerCount" AS "baselineFollowerCount"
      FROM end_snapshots e
      LEFT JOIN baseline_snapshots b
        ON b."provider" = e."provider"
       AND b."externalAccountId" = e."externalAccountId"
      ORDER BY e."provider" ASC, e."sourceName" ASC, e."externalAccountId" ASC
    `);
    const rows = storedRows
      .map(mapStoredRow)
      .filter((row): row is OrganicSocialMetricRow => Boolean(row));
    const enrichedRows = enrichRowsWithFollowerSnapshotBoundaries(rows, followerSnapshotRows);

    return {
      dateFrom,
      dateTo,
      providers,
      rows: enrichedRows,
      totals: buildOrganicSocialMetricTotals(enrichedRows),
    };
  }
}

export const organicSocialMetricsService = new OrganicSocialMetricsService();
