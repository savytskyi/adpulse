#!/usr/bin/env node
import '../config/loadEnv';
import { exitOnDeploymentProblem } from '../config/deployment';
import { Prisma } from '../generated/prisma/client';
import prisma from '../lib/database';
import { logger } from '../lib/logger';
import { identityResolutionService } from '../modules/adPulse/events/identityResolutionService';
import { isSupportedCurrency, listSupportedCurrencies, normalizeCurrency } from '../modules/adPulse/money/reportCurrency';

const usage = `Usage: currencyRecords <command>
  list                              Show stored amounts whose currency has no exchange rate. Changes nothing.
  correct <id> <currency> [--apply] Set the currency of one purchase or event from "list". The amount stays as it is.
                                    Without --apply it only shows the change.`;

type UnsupportedRecord = {
  table: string; id: string; workspaceId: string; currency: string; amount: Prisma.Decimal | null; occurredAt: Date | null;
};

export type CurrencyCommand = { command: 'list' } | { command: 'correct'; id: string; currency: string; apply: boolean };

export function parseCurrencyArgs(argv: string[]): CurrencyCommand {
  const [command, ...rest] = argv;
  const [id, requested, ...extra] = rest.filter((value) => value !== '--apply');
  const apply = rest.includes('--apply');
  if (command === 'list' && rest.length === 0) return { command };
  if (command !== 'correct' || !id || !requested || extra.length > 0) throw new Error(usage);
  const currency = normalizeCurrency(requested);
  if (!currency || !isSupportedCurrency(currency)) throw new Error(`"${requested}" is not a supported ISO 4217 currency code`);
  return { command, id, currency, apply };
}

/** Purchases and events can be corrected here. Payments, refunds and app events belong to a provider and are only shown. */
export async function listUnsupportedCurrencies() {
  const unsupported = Prisma.sql`"currency" IS NOT NULL AND trim("currency") <> '' AND upper(trim("currency")) <> ALL(${listSupportedCurrencies()})`;
  return prisma.$queryRaw<UnsupportedRecord[]>`
    SELECT 'purchase' AS "table", "id"::text, "workspaceId", "currency", "amount", "occurredAt" FROM "AdPulsePurchase" WHERE ${unsupported}
    UNION ALL
    SELECT 'event', "id"::text, "workspaceId", "currency", "amount"::numeric, "occurredAt" FROM "PersonEvent"
      WHERE ${unsupported} AND "adPulsePurchaseId" IS NULL
    UNION ALL
    SELECT 'payment (sync the provider again)', "id"::text, "workspaceId", "currency", "amount", "occurredAt" FROM "PaymentRecord" WHERE ${unsupported}
    UNION ALL
    SELECT 'refund (sync the provider again)', "id"::text, "workspaceId", "currency", "amount", "occurredAt" FROM "PaymentRefund" WHERE ${unsupported}
    ORDER BY "workspaceId", "occurredAt", "id"`;
}

export async function correctCurrency(id: string, currency: string, apply: boolean) {
  return prisma.$transaction(async (tx) => {
    const purchase = await tx.adPulsePurchase.findUnique({ where: { id }, select: { workspaceId: true, currency: true, amount: true, personId: true } });
    const record = purchase || await tx.personEvent.findFirst({
      where: { id, adPulsePurchaseId: null },
      select: { workspaceId: true, currency: true, amount: true, personId: true },
    });
    if (!record?.currency) throw new Error('No purchase or event with a currency has this ID. Copy it from "list".');
    const previous = record.currency;
    // This command repairs records that no report can use. It must not become a way to restate valid sales.
    if (isSupportedCurrency(previous.trim().toUpperCase())) throw new Error(`This record already has the supported currency ${previous}`);
    const change = { id, workspaceId: record.workspaceId, amount: Number(record.amount), from: previous, to: currency };
    if (!apply) return { applied: false, ...change };

    if (purchase) {
      await tx.adPulsePurchase.update({ where: { id }, data: { currency } });
      await tx.personEvent.updateMany({ where: { workspaceId: record.workspaceId, adPulsePurchaseId: id }, data: { currency } });
      await tx.attributedConversion.updateMany({
        where: { workspaceId: record.workspaceId, conversionEvent: { purchaseId: id } },
        data: { currency },
      });
    } else {
      await tx.personEvent.update({ where: { id }, data: { currency } });
    }

    const { ownerUserId } = await tx.workspace.findUniqueOrThrow({ where: { id: record.workspaceId }, select: { ownerUserId: true } });
    if (record.personId) {
      await identityResolutionService.recalculatePersonRevenue(ownerUserId, record.workspaceId, record.personId, tx);
    }
    await tx.audienceAuditLog.create({
      data: {
        projectId: ownerUserId, workspaceId: record.workspaceId, action: 'currency_corrected', subjectPersonId: record.personId,
        metadata: change,
      },
    });
    return { applied: true, ...change };
  });
}

if (require.main === module) {
  exitOnDeploymentProblem();
  void Promise.resolve()
    .then(() => parseCurrencyArgs(process.argv.slice(2)))
    .then((input): Promise<unknown> => (
      input.command === 'list' ? listUnsupportedCurrencies() : correctCurrency(input.id, input.currency, input.apply)
    ))
    .then((result) => { process.stdout.write(`${JSON.stringify(result, null, 2)}\n`); })
    .catch((error: unknown) => {
      logger.error('currency_records_command_failed', { error });
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
