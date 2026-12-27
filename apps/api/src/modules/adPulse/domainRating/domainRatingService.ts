import { isIP } from 'node:net';
import { providerAxios as axios } from '../../../lib/providerRequests';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError } from '../../../middleware/errorHandler';
import { toUtcDate } from '../reportContract/reportRanges';
import { withRetry } from '../socialAudience/shared';

const AHREFS_DOMAIN_RATING_URL = 'https://api.ahrefs.com/v3/public/domain-rating-free';
const domainPattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])$/;

type DomainRatingRow = {
  date: Date;
  domainRating: number;
  fetchedAt: Date;
};

function dateToString(value: Date) {
  return value.toISOString().slice(0, 10);
}

function todayDateString(now = new Date()) {
  return dateToString(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())));
}

function toNullableJson(value: unknown): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  return value === null || value === undefined ? Prisma.JsonNull : value as Prisma.InputJsonValue;
}

function readDomainRating(payload: unknown) {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new Error('Ahrefs did not return a domain rating');
  }
  const entry = 'domain_rating' in payload ? payload.domain_rating : null;
  const value = typeof entry === 'object' && entry !== null && 'domain_rating' in entry ? entry.domain_rating : null;
  const parsed = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isFinite(parsed)) {
    const message = 'error' in payload && typeof payload.error === 'string' ? payload.error : '';
    throw new Error(message || 'Ahrefs did not return a domain rating');
  }
  return parsed;
}

function mapPoint(row: DomainRatingRow) {
  return {
    date: dateToString(row.date),
    rating: row.domainRating,
  };
}

function mapLatest(row: DomainRatingRow | null) {
  return row
    ? {
        date: dateToString(row.date),
        fetchedAt: row.fetchedAt.toISOString(),
        rating: row.domainRating,
      }
    : null;
}

function buildChange(current: DomainRatingRow | null, previous: DomainRatingRow | null) {
  if (!current || !previous) {
    return null;
  }

  const absolute = current.domainRating - previous.domainRating;
  return {
    absolute,
    direction: absolute > 0 ? 'up' : absolute < 0 ? 'down' : 'flat',
    fromDate: dateToString(previous.date),
    fromRating: previous.domainRating,
    toDate: dateToString(current.date),
    toRating: current.domainRating,
  };
}

export function normalizeDomainRatingTarget(input: string | null | undefined) {
  const trimmed = input?.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed.includes('@')) {
    throw new BadRequestError('Enter a valid domain like example.com');
  }

  let hostname: string;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    hostname = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  } catch (_error) {
    throw new BadRequestError('Enter a valid domain like example.com');
  }

  if (!domainPattern.test(hostname) || isIP(hostname)) {
    throw new BadRequestError('Enter a valid domain like example.com');
  }

  return hostname;
}

export class DomainRatingService {
  async fetchDomainRating(target: string) {
    const response = await withRetry(() => axios.get(AHREFS_DOMAIN_RATING_URL, {
      headers: { Accept: 'application/json' },
      params: { target },
      timeout: 10_000,
    }));

    return {
      payload: response.data,
      rating: readDomainRating(response.data),
    };
  }

  async syncWorkspaceDomainRating(workspaceId: string, options: { date?: string; force?: boolean; target?: string | null } = {}) {
    const target = normalizeDomainRatingTarget(options.target) ?? (await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { domainRatingTarget: true },
    }))?.domainRatingTarget ?? null;

    if (!target) {
      return null;
    }

    const dateString = options.date || todayDateString();
    const date = toUtcDate(dateString);

    if (!options.force) {
      const existing = await prisma.ahrefsDomainRating.findUnique({
        where: {
          workspaceId_target_date: {
            workspaceId,
            target,
            date,
          },
        },
      });

      if (existing) {
        return existing;
      }
    }

    let ratingResponse: Awaited<ReturnType<DomainRatingService['fetchDomainRating']>>;
    try {
      ratingResponse = await this.fetchDomainRating(target);
    } catch (error) {
      logger.warn('ahrefs_domain_rating_fetch_failed', {
        workspaceId,
        target,
        error,
      });
      throw error;
    }

    const now = new Date();
    return prisma.ahrefsDomainRating.upsert({
      where: {
        workspaceId_target_date: {
          workspaceId,
          target,
          date,
        },
      },
      update: {
        domainRating: ratingResponse.rating,
        fetchedAt: now,
        rawPayload: toNullableJson(ratingResponse.payload),
      },
      create: {
        workspaceId,
        target,
        date,
        domainRating: ratingResponse.rating,
        fetchedAt: now,
        rawPayload: toNullableJson(ratingResponse.payload),
      },
    });
  }

  async getWorkspaceDomainRatingReport(workspaceId: string, input: { startDate: string; endDate: string }) {
    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { domainRatingTarget: true },
    });
    const target = workspace?.domainRatingTarget || null;

    if (!target) {
      return {
        change: null,
        configured: false,
        latest: null,
        points: [],
        target: null,
      };
    }

    const rangeRows = await prisma.ahrefsDomainRating.findMany({
      where: {
        workspaceId,
        target,
        date: {
          gte: toUtcDate(input.startDate),
          lte: toUtcDate(input.endDate),
        },
      },
      orderBy: { date: 'asc' },
    });

    const latestAny = await prisma.ahrefsDomainRating.findFirst({
      where: { workspaceId, target },
      orderBy: { date: 'desc' },
    });
    const graphRows = rangeRows.length > 0
      ? rangeRows
      : (await prisma.ahrefsDomainRating.findMany({
          where: { workspaceId, target },
          orderBy: { date: 'desc' },
          take: 30,
        })).reverse();
    const latest = graphRows[graphRows.length - 1] || latestAny || null;
    const comparisonBase = rangeRows.length >= 2
      ? rangeRows[0]!
      : latest
        ? await prisma.ahrefsDomainRating.findFirst({
            where: {
              workspaceId,
              target,
              date: { lt: latest.date },
            },
            orderBy: { date: 'desc' },
          })
        : null;

    return {
      change: buildChange(latest, comparisonBase),
      configured: true,
      latest: mapLatest(latest),
      points: graphRows.map(mapPoint),
      target,
    };
  }
}
