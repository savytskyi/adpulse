import { randomUUID } from 'node:crypto';
import prisma from '../../../lib/database';
import type { Prisma } from '../../../generated/prisma/client';
import { logger } from '../../../lib/logger';
import { BadRequestError } from '../../../middleware/errorHandler';
import { isSupportedCurrency } from './reportCurrency';
import { FrankfurterFxRateProvider, type HistoricalFxRate, type HistoricalFxRateProvider } from './frankfurterFxRateProvider';

export interface FxRateLookup {
  date: string;
  baseCurrency: string;
  quoteCurrency: string;
}

/**
 * exact: the source published a rate for the requested date.
 * non_publication: a later publication proves the source skipped the requested date,
 *   so the preceding published rate is final.
 * provisional: the requested date is still open at the source. The latest published
 *   rate is used for now and can change.
 */
export type FxRateStatus = 'exact' | 'non_publication' | 'provisional';

export interface FxRateResolution extends FxRateLookup {
  rate: number;
  effectiveDate: string;
  status: FxRateStatus;
}

export interface FxRateOptions {
  /** Leaves out lookups without a published rate. The caller must report them. */
  allowMissing?: boolean;
  /**
   * With `allowMissing`, also leaves out a currency pair whose source cannot be reached. Only for live views, which can
   * be read again. A report that is saved or sent must fail and be retried instead.
   */
  allowOutage?: boolean;
  /** Called once per lookup that had to use a provisional rate. */
  onProvisional?: (resolution: FxRateResolution) => void;
  onResolution?: (key: string, resolution: FxRateResolution | null) => void;
}

type PairRates = {
  published: Map<string, number>;
  nonPublication: Set<string>;
};

const RATE_LOOKBACK_DAYS = 7;
// Days fetched after the last requested date, so a later publication can confirm a closure.
const CLOSURE_EVIDENCE_DAYS = 7;

const inFlightRateRequests = new Map<string, Promise<{ fetchedRates: HistoricalFxRate[]; startedAt: Date }>>();

function normalizeLookup(lookup: FxRateLookup): FxRateLookup {
  return {
    date: lookup.date.slice(0, 10),
    baseCurrency: lookup.baseCurrency.trim().toUpperCase(),
    quoteCurrency: lookup.quoteCurrency.trim().toUpperCase(),
  };
}

function toRateDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function toDateKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function addDays(value: string, days: number): string {
  const date = toRateDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return toDateKey(date);
}

function buildPairKey(baseCurrency: string, quoteCurrency: string): string {
  return `${baseCurrency}:${quoteCurrency}`;
}

function getPairRates(ratesByPair: Map<string, PairRates>, pairKey: string): PairRates {
  const current = ratesByPair.get(pairKey) || { published: new Map<string, number>(), nonPublication: new Set<string>() };
  ratesByPair.set(pairKey, current);
  return current;
}

/** Resolves only what is final: an exact rate, or an unbroken run of verified closures back to one. */
function resolveSettledRate(lookup: FxRateLookup, pair: PairRates): FxRateResolution | null {
  let effectiveDate = lookup.date;

  for (let days = 0; days <= RATE_LOOKBACK_DAYS; days += 1) {
    const rate = pair.published.get(effectiveDate);
    if (rate !== undefined) {
      return { ...lookup, rate, effectiveDate, status: days === 0 ? 'exact' : 'non_publication' };
    }
    if (!pair.nonPublication.has(effectiveDate)) {
      return null;
    }
    effectiveDate = addDays(effectiveDate, -1);
  }

  return null;
}

/** Applies only while the source has published nothing after the requested date. */
function resolveProvisionalRate(lookup: FxRateLookup, pair: PairRates): FxRateResolution | null {
  const dates = [...pair.published.keys()];
  if (dates.some((date) => date >= lookup.date && date <= addDays(lookup.date, CLOSURE_EVIDENCE_DAYS))) return null;
  const latest = dates.filter((date) => date < lookup.date).sort().at(-1);
  if (!latest || latest < addDays(lookup.date, -RATE_LOOKBACK_DAYS)) {
    return null;
  }

  return { ...lookup, rate: pair.published.get(latest) as number, effectiveDate: latest, status: 'provisional' };
}

function findNonPublicationDates(rates: HistoricalFxRate[], startDate: string): string[] {
  const published = new Set(rates.map((rate) => rate.date));
  const latest = Array.from(published).sort().at(-1);
  const dates: string[] = [];

  for (let date = startDate; latest && date < latest; date = addDays(date, 1)) {
    if (!published.has(date)) dates.push(date);
  }

  return dates;
}

export function buildFxRateLookupKey(lookup: FxRateLookup): string {
  return `${lookup.date}:${lookup.baseCurrency}:${lookup.quoteCurrency}`;
}

export class FxRateService {
  constructor(
    private readonly provider: HistoricalFxRateProvider = new FrankfurterFxRateProvider(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async getRates(lookups: FxRateLookup[], options: FxRateOptions = {}): Promise<Map<string, number>> {
    const resolutions = await this.resolveRates(lookups, options);
    const rates = new Map<string, number>();

    resolutions.forEach((resolution, key) => {
      rates.set(key, resolution.rate);
      if (resolution.status === 'provisional') options.onProvisional?.(resolution);
    });

    if (options.onResolution) {
      const keys = new Set(lookups.map((lookup) => buildFxRateLookupKey(normalizeLookup(lookup))));
      keys.forEach((key) => options.onResolution?.(key, resolutions.get(key) ?? null));
    }
    return rates;
  }

  /** Reconstruct current dependencies without refreshing the rate provider on each scheduler pass. */
  async resolveStoredRates(lookups: FxRateLookup[], tx?: Prisma.TransactionClient): Promise<Map<string, FxRateResolution>> {
    const requested = lookups.map(normalizeLookup);
    const conversions = requested.filter(({ baseCurrency, quoteCurrency }) => baseCurrency !== quoteCurrency);
    const pairs = conversions.length ? await this.loadStoredRates(conversions, tx) : new Map<string, PairRates>();
    const resolutions = new Map<string, FxRateResolution>();
    for (const lookup of requested) {
      const pair = pairs.get(buildPairKey(lookup.baseCurrency, lookup.quoteCurrency));
      const resolution = lookup.baseCurrency === lookup.quoteCurrency
        ? { ...lookup, rate: 1, effectiveDate: lookup.date, status: 'exact' as const }
        : pair && (resolveSettledRate(lookup, pair) || resolveProvisionalRate(lookup, pair));
      if (resolution) resolutions.set(buildFxRateLookupKey(lookup), resolution);
    }
    return resolutions;
  }

  async resolveRates(lookups: FxRateLookup[], options: Pick<FxRateOptions, 'allowMissing' | 'allowOutage'> = {}): Promise<Map<string, FxRateResolution>> {
    const requested = Array.from(new Map(lookups.map((lookup) => {
      const normalizedLookup = normalizeLookup(lookup);
      return [buildFxRateLookupKey(normalizedLookup), normalizedLookup];
    })).values());
    const resolutions = new Map<string, FxRateResolution>();

    requested.filter((lookup) => lookup.baseCurrency === lookup.quoteCurrency).forEach((lookup) => {
      resolutions.set(buildFxRateLookupKey(lookup), { ...lookup, rate: 1, effectiveDate: lookup.date, status: 'exact' });
    });

    const conversions = requested.filter((lookup) => lookup.baseCurrency !== lookup.quoteCurrency);
    if (conversions.length === 0) {
      return resolutions;
    }

    try {
      let ratesByPair = await this.loadStoredRates(conversions);
      const unsettledByPair = new Map<string, FxRateLookup[]>();
      for (const lookup of conversions) {
        const pairKey = buildPairKey(lookup.baseCurrency, lookup.quoteCurrency);
        if (resolveSettledRate(lookup, getPairRates(ratesByPair, pairKey))) continue;
        if (!isSupportedCurrency(lookup.baseCurrency) || !isSupportedCurrency(lookup.quoteCurrency)) continue;
        unsettledByPair.set(pairKey, [...(unsettledByPair.get(pairKey) || []), lookup]);
      }

      const failedPairs = new Set<string>();
      const today = toDateKey(this.now());
      const fetched = await Promise.all([...unsettledByPair.entries()].sort(([a], [b]) => a.localeCompare(b))
        .map(async ([pairKey, pairLookups]) => {
          try {
            return await this.fetchPairRates(pairLookups);
          } catch (error) {
            const pair = getPairRates(ratesByPair, pairKey);
            const isOpenToday = (lookup: FxRateLookup) => lookup.date >= today && resolveProvisionalRate(lookup, pair) !== null;
            if (!options.allowOutage && !pairLookups.every(isOpenToday)) throw error;
            failedPairs.add(pairKey);
            logger.warn('fx_rates_pair_unavailable', { provider: this.provider.providerId, pair: pairKey, error });
            return null;
          }
        }));
      if (fetched.some((batch) => batch && (batch.fetchedRates.length || batch.nonPublicationDates.length))) {
        await prisma.$transaction(async (tx) => {
          for (const batch of fetched) {
            if (!batch) continue;
            const { identity, fetchedRates, nonPublicationDates, startedAt } = batch;
            // Keep overlapping updates in the same lock order across refreshes.
            for (const rate of [...fetchedRates].sort((a, b) => a.date.localeCompare(b.date))) {
              // The provider exposes no publication version. Order our observations by fetch start.
              // A delayed overlapping fetch must not replace a more recent observation.
              await tx.$executeRaw`
                INSERT INTO "FxRate" ("id", "provider", "rateDate", "baseCurrency", "quoteCurrency", "rate", "updatedAt")
                VALUES (${randomUUID()}, ${identity.provider}, ${rate.date}::date,
                        ${identity.baseCurrency}, ${identity.quoteCurrency}, ${rate.rate}, ${startedAt.toISOString()}::timestamp)
                ON CONFLICT ("provider", "rateDate", "baseCurrency", "quoteCurrency")
                DO UPDATE SET "rate" = EXCLUDED."rate", "updatedAt" = EXCLUDED."updatedAt"
                WHERE "FxRate"."updatedAt" < EXCLUDED."updatedAt"
              `;
            }
            if (nonPublicationDates.length) {
              await tx.fxNonPublicationDate.createMany({
                data: nonPublicationDates.map((date) => ({ ...identity, rateDate: toRateDate(date) })),
                skipDuplicates: true,
              });
            }
          }
        });
        ratesByPair = await this.loadStoredRates(conversions);
      }

      for (const lookup of conversions) {
        const pairKey = buildPairKey(lookup.baseCurrency, lookup.quoteCurrency);
        const pair = getPairRates(ratesByPair, pairKey);
        const resolution = resolveSettledRate(lookup, pair)
          ?? (failedPairs.has(pairKey) && lookup.date < today ? null : resolveProvisionalRate(lookup, pair));
        if (resolution) resolutions.set(buildFxRateLookupKey(lookup), resolution);
      }
    } catch (error) {
      if (error instanceof BadRequestError) {
        throw error;
      }

      logger.error('fx_rates_provider_fetch_failed', {
        provider: this.provider.providerId,
        lookupCount: conversions.length,
        lookups: conversions.slice(0, 25),
        error,
      });

      throw new BadRequestError('Reporting could not load historical FX rates. Try again in a moment.');
    }

    const unresolvedLookup = conversions.find((lookup) => !resolutions.has(buildFxRateLookupKey(lookup)));

    if (unresolvedLookup && !options.allowMissing) {
      logger.error('fx_rates_unresolved', {
        provider: this.provider.providerId,
        unresolvedLookup,
        lookupCount: conversions.length,
        resolvedLookupCount: resolutions.size,
        lookups: conversions.slice(0, 25),
      });
      throw new BadRequestError(
        `Reporting could not resolve a historical FX rate for ${unresolvedLookup.baseCurrency}/${unresolvedLookup.quoteCurrency} on ${unresolvedLookup.date}.`,
      );
    }

    return resolutions;
  }

  private async loadStoredRates(lookups: FxRateLookup[], tx?: Prisma.TransactionClient): Promise<Map<string, PairRates>> {
    const dates = lookups.map((lookup) => lookup.date).sort();
    const pairKeys = new Set(lookups.map((lookup) => buildPairKey(lookup.baseCurrency, lookup.quoteCurrency)));
    const where = {
      provider: this.provider.providerId,
      rateDate: {
        gte: toRateDate(addDays(dates[0] as string, -RATE_LOOKBACK_DAYS)),
        lte: toRateDate(addDays(dates[dates.length - 1] as string, CLOSURE_EVIDENCE_DAYS)),
      },
      baseCurrency: { in: Array.from(new Set(lookups.map((lookup) => lookup.baseCurrency))) },
      quoteCurrency: { in: Array.from(new Set(lookups.map((lookup) => lookup.quoteCurrency))) },
    };
    const read = (db: Prisma.TransactionClient) => Promise.all([
      db.fxRate.findMany({ where }),
      db.fxNonPublicationDate.findMany({ where }),
    ]);
    const [storedRates, storedClosures] = tx
      ? await read(tx)
      : await prisma.$transaction(read, { isolationLevel: 'RepeatableRead' });
    const ratesByPair = new Map<string, PairRates>();

    storedRates.forEach((stored) => {
      const pairKey = buildPairKey(stored.baseCurrency, stored.quoteCurrency);
      if (pairKeys.has(pairKey)) getPairRates(ratesByPair, pairKey).published.set(toDateKey(stored.rateDate), stored.rate);
    });
    storedClosures.forEach((stored) => {
      const pairKey = buildPairKey(stored.baseCurrency, stored.quoteCurrency);
      if (pairKeys.has(pairKey)) getPairRates(ratesByPair, pairKey).nonPublication.add(toDateKey(stored.rateDate));
    });

    return ratesByPair;
  }

  private async fetchPairRates(lookups: FxRateLookup[]) {
    const dates = lookups.map((lookup) => lookup.date).sort();
    const lastDate = dates[dates.length - 1] as string;
    const { baseCurrency, quoteCurrency } = lookups[0] as FxRateLookup;
    const startDate = addDays(dates[0] as string, -RATE_LOOKBACK_DAYS);
    const today = toDateKey(this.now());
    const evidenceDate = addDays(lastDate, CLOSURE_EVIDENCE_DAYS);
    const lastAvailableDate = evidenceDate < today ? evidenceDate : today;
    const endDate = lastAvailableDate > lastDate ? lastAvailableDate : lastDate;
    const context = { provider: this.provider.providerId, baseCurrency, quoteCurrency, startDate, endDate };

    logger.info('fx_rates_provider_fetch_started', { ...context, lookupCount: lookups.length });
    const { fetchedRates, startedAt } = await this.fetchOnce({ baseCurrency, quoteCurrency, startDate, endDate });
    const nonPublicationDates = findNonPublicationDates(fetchedRates, startDate);
    logger.info('fx_rates_provider_fetch_succeeded', {
      ...context,
      fetchedRateCount: fetchedRates.length,
      nonPublicationDateCount: nonPublicationDates.length,
    });

    const identity = { provider: this.provider.providerId, baseCurrency, quoteCurrency };
    return { identity, fetchedRates, nonPublicationDates, startedAt };
  }

  /** Report pages ask for the same open date several times at once. Share the request, never its result. */
  private async fetchOnce(input: Parameters<HistoricalFxRateProvider['getHistoricalRates']>[0]) {
    const key = [this.provider.providerId, input.baseCurrency, input.quoteCurrency, input.startDate, input.endDate].join(':');
    const current = inFlightRateRequests.get(key);
    if (current) return current;

    const request = this.fetchObservation(input).finally(() => inFlightRateRequests.delete(key));
    inFlightRateRequests.set(key, request);
    return request;
  }

  private async fetchObservation(input: Parameters<HistoricalFxRateProvider['getHistoricalRates']>[0]) {
    const [{ startedAt }] = await prisma.$queryRaw<[{ startedAt: Date }]>`
      SELECT timezone('UTC', clock_timestamp())::timestamp(3) AS "startedAt"
    `;
    const fetchedRates = await this.provider.getHistoricalRates(input);
    return { fetchedRates, startedAt };
  }
}
