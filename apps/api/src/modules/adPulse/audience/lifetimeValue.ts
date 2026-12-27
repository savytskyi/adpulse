import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { buildFxRateLookupKey, type FxRateResolution, type FxRateService } from '../money/fxRateService';
import { convertPaymentAmount, currencyDecimalPlaces, MoneyDecimal } from '../money/paymentMoney';
import {
  buildMissingFxRateWarnings, buildProvisionalFxRateWarnings, mergeReportDataWarnings, type MissingFxRateWarningInput,
} from '../reportContract/reportDataWarnings';
import type { ReportDataWarning } from '../types';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

export interface LifetimeValue {
  /** In the requested currency. Null when no part of it could be converted. */
  amount: number | null;
  /** True when `amount` leaves out purchases or refunds without an exchange rate. */
  isPartial: boolean;
  amountExact?: string;
  /** What was actually paid, less refunds, per currency. */
  byCurrency: Array<{ currency: string; amount: number }>;
}

type Grouping = 'workspace' | 'source' | 'person';
type MoneyRow = { key: string; date: string; currency: string; amount: Prisma.Decimal };

const emptyValue: LifetimeValue = { amount: 0, isPartial: false, byCurrency: [] };

/** The people of a source: its members, and anyone with an event that came from it. */
export function sourcePeopleSql({ userId, workspaceId }: AdPulseTenantScope) {
  return Prisma.sql`
    SELECT "audienceSourceId" AS "sourceId", "personId" FROM "AudienceMembership"
    WHERE "workspaceId" = ${workspaceId} AND "projectId" = ${userId}
    UNION
    SELECT "audienceSourceId", "personId" FROM "PersonEvent"
    WHERE "workspaceId" = ${workspaceId} AND "projectId" = ${userId} AND "audienceSourceId" IS NOT NULL AND "personId" IS NOT NULL`;
}

/** Purchases as positive and refunds as negative amounts, added up per day and currency, so each day keeps its own rate. */
async function readMoneyRows(scope: AdPulseTenantScope, grouping: Grouping, personIds?: string[]): Promise<MoneyRow[]> {
  const { userId, workspaceId } = scope;
  const [key, source] = grouping === 'source'
    ? [Prisma.sql`source."sourceId"`, Prisma.sql`JOIN (${sourcePeopleSql(scope)}) source ON source."personId" = person."id"`]
    : [grouping === 'person' ? Prisma.sql`person."id"` : Prisma.sql`''`, Prisma.empty];

  const peopleFilter = personIds ? Prisma.sql`AND "personId" = ANY(${personIds})` : Prisma.empty;
  // Materialize the bounded ledger slice before the person join. On a freshly imported
  // workspace, the planner can otherwise repeat the entire UNION for every person.
  const materialized = personIds ? Prisma.sql`MATERIALIZED` : Prisma.empty;
  return prisma.$queryRaw<MoneyRow[]>`
    WITH money AS ${materialized} (
      SELECT "personId", "occurredAt", "currency", "amount" FROM "AdPulsePurchase" WHERE "workspaceId" = ${workspaceId} ${peopleFilter}
      UNION ALL
      SELECT "personId", "occurredAt", "currency", -"amount" FROM "PaymentRefund"
      WHERE "workspaceId" = ${workspaceId} AND "userId" = ${userId} AND "state" = 'SETTLED' ${peopleFilter}
      UNION ALL
      -- Legacy audience events store doubles. Decode their round-trip decimal before doing money arithmetic.
      SELECT "personId", "occurredAt", "currency", -("amount"::text::numeric) FROM "PersonEvent"
      WHERE "workspaceId" = ${workspaceId} AND "projectId" = ${userId} AND "eventType" = 'refunded' AND "amount" IS NOT NULL ${peopleFilter}
    )
    SELECT ${key} AS "key", to_char(money."occurredAt", 'YYYY-MM-DD') AS "date",
      -- A refund may come without a currency. It then has the one currency of that person, if there is only one.
      upper(trim(coalesce(money."currency", person."ltvCurrency", 'unknown'))) AS "currency",
      sum(money."amount") AS "amount"
    FROM money
    JOIN "Person" person ON person."id" = money."personId"
    ${source}
    WHERE person."workspaceId" = ${workspaceId} AND person."projectId" = ${userId} AND person."deletedAt" IS NULL
      ${personIds ? Prisma.sql`AND person."id" = ANY(${personIds})` : Prisma.empty}
    GROUP BY 1, 2, 3
    ORDER BY 1, 2, 3`;
}

/**
 * Lifetime value: all purchases less refunds, each converted with the exchange rate of its own day, like every other
 * report. An amount without a rate is left out and reported. It never counts as zero.
 */
export async function readLifetimeValues(
  scope: AdPulseTenantScope,
  currency: string,
  grouping: Grouping,
  fxRateService: Pick<FxRateService, 'getRates'>,
  personIds?: string[],
): Promise<{ values: Map<string, LifetimeValue>; warnings: ReportDataWarning[] }> {
  const rows = personIds?.length === 0 ? [] : await readMoneyRows(scope, grouping, personIds);
  const provisional: FxRateResolution[] = [];
  const lookupOf = (row: MoneyRow) => ({ date: row.date, baseCurrency: row.currency, quoteCurrency: currency });
  const rates = await fxRateService.getRates(rows.filter((row) => row.currency !== currency).map(lookupOf), {
    allowMissing: true,
    allowOutage: true,
    onProvisional: (resolution) => provisional.push(resolution),
  });
  const missing: MissingFxRateWarningInput[] = [];
  const totals = new Map<string, { converted: Prisma.Decimal | null; isPartial: boolean; byCurrency: Map<string, Prisma.Decimal> }>();

  rows.forEach((row) => {
    const total = totals.get(row.key) || { converted: null, isPartial: false, byCurrency: new Map<string, Prisma.Decimal>() };
    totals.set(row.key, total);
    total.byCurrency.set(row.currency, (total.byCurrency.get(row.currency) ?? new MoneyDecimal(0)).plus(row.amount));
    const rate = row.currency === currency ? 1 : rates.get(buildFxRateLookupKey(lookupOf(row)));
    if (!rate) {
      total.isPartial = true;
      missing.push({ date: row.date, sourceCurrency: row.currency, targetCurrency: currency });
      return;
    }
    total.converted = (total.converted ?? new MoneyDecimal(0)).plus(convertPaymentAmount(row.amount, rate));
  });

  return {
    values: new Map(Array.from(totals, ([key, total]) => [key, {
      amount: total.converted?.toDecimalPlaces(currencyDecimalPlaces(currency)).toNumber() ?? null,
      amountExact: total.converted?.toFixed(currencyDecimalPlaces(currency)),
      isPartial: total.isPartial,
      byCurrency: Array.from(total.byCurrency, ([code, amount]) => ({ currency: code, amount: amount.toNumber() })),
    }])),
    warnings: mergeReportDataWarnings(
      buildMissingFxRateWarnings(missing, 'purchases and refunds were'),
      buildProvisionalFxRateWarnings(provisional),
    ),
  };
}

export async function readTotalLifetimeValue(scope: AdPulseTenantScope, currency: string, fxRateService: Pick<FxRateService, 'getRates'>) {
  const { values, warnings } = await readLifetimeValues(scope, currency, 'workspace', fxRateService);
  return { value: values.get('') ?? emptyValue, warnings };
}
