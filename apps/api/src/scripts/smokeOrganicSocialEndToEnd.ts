#!/usr/bin/env node
import '../config/loadEnv';
import { exitOnDeploymentProblem } from '../config/deployment';
import { logger } from '../lib/logger';

import type { OrganicSocialMetricRow, OrganicSocialProviderSlug } from '../modules/adPulse/organicSocial/organicSocialTypes';

const providerSlugs = ['x', 'threads', 'facebook_page', 'instagram', 'reddit'] as const satisfies readonly OrganicSocialProviderSlug[];
const providerSet = new Set<string>(providerSlugs);

type ScriptOptions = {
  days: number;
  help: boolean;
  providers: OrganicSocialProviderSlug[] | null;
  requireProviders: OrganicSocialProviderSlug[];
  sync: boolean;
  userId?: string;
  workspaceId?: string;
};

type ParsedArgValue = string | boolean;

function parseFlagMap(argv: string[]) {
  const args = new Map<string, ParsedArgValue>();

  argv.forEach((arg) => {
    if (!arg.startsWith('--')) {
      return;
    }

    const [rawKey, ...rawValueParts] = arg.slice(2).split('=');
    const key = rawKey.trim();
    const rawValue = rawValueParts.length > 0 ? rawValueParts.join('=') : undefined;
    args.set(key, rawValue === undefined ? true : rawValue);
  });

  return args;
}

function readStringArg(args: Map<string, ParsedArgValue>, ...keys: string[]) {
  for (const key of keys) {
    const value = args.get(key);
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }

  return undefined;
}

function parseProviderList(value: string | undefined, label: string) {
  if (!value) {
    return null;
  }

  const providers = value.split(',')
    .map((provider) => provider.trim())
    .filter(Boolean);
  const unsupported = providers.filter((provider) => !providerSet.has(provider));
  if (unsupported.length > 0) {
    throw new Error(`${label} includes unsupported organic social provider(s): ${unsupported.join(', ')}`);
  }

  return Array.from(new Set(providers)) as OrganicSocialProviderSlug[];
}

function parsePositiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseArgs(argv: string[]): ScriptOptions {
  const args = parseFlagMap(argv);
  const providers = parseProviderList(readStringArg(args, 'providers'), '--providers');
  const requireProviders = parseProviderList(readStringArg(args, 'require-providers', 'requireProviders'), '--require-providers') || [];

  return {
    days: parsePositiveInteger(readStringArg(args, 'days'), 7),
    help: args.has('help') || args.has('h'),
    providers,
    requireProviders,
    sync: args.has('sync'),
    userId: readStringArg(args, 'user-id', 'userId'),
    workspaceId: readStringArg(args, 'workspace-id', 'workspaceId'),
  };
}

function printHelp() {
  console.log([
    'Organic social live smoke check',
    '',
    'Usage:',
    '  npm run ad-pulse:organic-social:smoke -- --workspace-id=<workspace-id> --sync --require-providers=x,threads,reddit,facebook_page,instagram',
    '  npm run ad-pulse:organic-social:smoke -- --workspace-id=<workspace-id> --user-id=<workspace-owner-user-id> --providers=x,reddit --days=7',
    '',
    'Options:',
    '  --workspace-id=<id>        Workspace to check.',
    '  --user-id=<id>             Optional expected workspace owner user ID.',
    '  --providers=<list>         Comma-separated providers to check. Defaults to non-disconnected connected sources.',
    '  --require-providers=<list> Comma-separated providers that must have a non-disconnected source.',
    '  --days=<n>                 Date range length for sync/report verification. Defaults to 7.',
    '  --sync                     Run live provider syncs before querying the report.',
    '',
    'The script exits non-zero when required or explicitly requested providers are missing,',
    'live sync fails, a source has no report rows, or --sync does not produce a daily row',
    'for every checked source/date in the report range.',
  ].join('\n'));
}

function buildDateRange(days: number, toDateString: (date: Date) => string, shiftDateString: (date: string, days: number) => string) {
  const dateTo = toDateString(new Date());
  const dateFrom = shiftDateString(dateTo, -(days - 1));

  return { dateFrom, dateTo };
}

function buildSourceKey(provider: OrganicSocialProviderSlug, externalAccountId: string) {
  return `${provider}:${encodeURIComponent(externalAccountId)}`;
}

export function buildDateList(dateFrom: string, dateTo: string, shiftDateString: (date: string, days: number) => string) {
  const dates: string[] = [];
  let cursor = dateFrom;

  while (cursor <= dateTo) {
    dates.push(cursor);
    cursor = shiftDateString(cursor, 1);
  }

  return dates;
}

function uniqueProviders(providers: OrganicSocialProviderSlug[]) {
  return Array.from(new Set(providers));
}

function sourceIdentity(provider: OrganicSocialProviderSlug, externalAccountId: string) {
  return `${provider}\u0001${externalAccountId}`;
}

export function collectMissingDailyRows(
  rows: OrganicSocialMetricRow[],
  connections: Array<{ provider: OrganicSocialProviderSlug; externalAccountId: string }>,
  expectedDates: string[],
) {
  const datesBySource = new Map<string, Set<string>>();
  rows.forEach((row) => {
    const key = sourceIdentity(row.provider, row.externalAccountId);
    const dates = datesBySource.get(key) || new Set<string>();
    dates.add(row.date);
    datesBySource.set(key, dates);
  });

  return connections
    .map((connection) => {
      const dates = datesBySource.get(sourceIdentity(connection.provider, connection.externalAccountId)) || new Set<string>();
      return {
        connection,
        missingDates: expectedDates.filter((date) => !dates.has(date)),
      };
    })
    .filter((result) => result.missingDates.length > 0);
}

export function collectMissingProviderSourceFailures(input: {
  connections: Array<{ provider: OrganicSocialProviderSlug }>;
  providers: OrganicSocialProviderSlug[] | null;
  requireProviders: OrganicSocialProviderSlug[];
}) {
  const providersRequiringSources = input.providers
    ? uniqueProviders([...input.providers, ...input.requireProviders])
    : input.requireProviders;

  return providersRequiringSources.flatMap((provider) => {
    const hasProviderSource = input.connections.some((connection) => connection.provider === provider);
    if (hasProviderSource) {
      return [];
    }

    const label = input.requireProviders.includes(provider) ? 'required provider' : 'requested provider';
    return [`${provider}: ${label} has no non-disconnected source.`];
  });
}

async function resolveScope(
  prisma: {
    workspace: {
      findUnique(args: {
        select: { ownerUserId: true };
        where: { id: string };
      }): Promise<{ ownerUserId: string } | null>;
    };
  },
  options: ScriptOptions,
) {
  if (!options.workspaceId) {
    throw new Error('Pass --workspace-id=<id>.');
  }

  const workspace = await prisma.workspace.findUnique({
    where: { id: options.workspaceId },
    select: { ownerUserId: true },
  });
  if (!workspace) {
    throw new Error(`Workspace ${options.workspaceId} was not found.`);
  }
  if (options.userId && options.userId !== workspace.ownerUserId) {
    throw new Error(`Workspace ${options.workspaceId} is owned by ${workspace.ownerUserId}, not ${options.userId}.`);
  }

  return { userId: workspace.ownerUserId, workspaceId: options.workspaceId };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  await import('../config/loadEnv');
  const { default: prisma } = await import('../lib/database');
  const { organicSocialAuthService } = await import('../modules/adPulse/organicSocial/authService');
  const { organicSocialMetricsService } = await import('../modules/adPulse/organicSocial/metricsService');
  const { organicSocialSyncService } = await import('../modules/adPulse/organicSocial/syncService');
  const { shiftDateString, toDateString } = await import('../modules/adPulse/socialAudienceTypes');
  const failures: string[] = [];

  try {
    const scope = await resolveScope(prisma, options);
    const initialOverview = await organicSocialAuthService.getOverview(scope);
    const initialConnections = initialOverview.connections.filter((connection) => connection.status !== 'DISCONNECTED');
    const inferredProviders = uniqueProviders(initialConnections.map((connection) => connection.provider));
    const requestedProviders = options.providers
      ? options.providers
      : uniqueProviders([...inferredProviders, ...options.requireProviders]);

    if (requestedProviders.length === 0) {
      failures.push('No non-disconnected organic social sources were found. Connect at least one provider before running the smoke check.');
    }

    failures.push(...collectMissingProviderSourceFailures({
      connections: initialConnections,
      providers: options.providers,
      requireProviders: options.requireProviders,
    }));

    const syncResults: Array<{
      dateFrom: string;
      dateTo: string;
      failedAccountCount: number;
      provider: OrganicSocialProviderSlug;
      syncedAccountCount: number;
      syncedDays: number;
    }> = [];

    if (options.sync) {
      for (const provider of requestedProviders) {
        const hasConnectedSource = initialOverview.connections.some((connection) => (
          connection.provider === provider && connection.status === 'CONNECTED'
        ));
        if (!hasConnectedSource) {
          failures.push(`${provider}: no connected source is available for live sync.`);
          continue;
        }

        try {
          const result = await organicSocialSyncService.syncProvider(scope, provider, options.days);
          syncResults.push(result);
          if (result.failedAccountCount > 0) {
            failures.push(`${provider}: ${result.failedAccountCount} account(s) failed during live sync.`);
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          failures.push(`${provider}: live sync failed: ${message}`);
        }
      }
    }

    const overview = await organicSocialAuthService.getOverview(scope);
    const reportConnections = overview.connections.filter((connection) => (
      requestedProviders.includes(connection.provider)
      && connection.status !== 'DISCONNECTED'
    ));
    const { dateFrom, dateTo } = buildDateRange(options.days, toDateString, shiftDateString);
    const sourceKeys = reportConnections.map((connection) => buildSourceKey(connection.provider, connection.externalAccountId));
    const report = sourceKeys.length > 0
      ? await organicSocialMetricsService.getReport(scope, {
        dateFrom,
        dateTo,
        providers: requestedProviders,
        sourceKeys,
      })
      : {
        dateFrom,
        dateTo,
        providers: requestedProviders,
        rows: [],
        totals: null,
      };
    const rowSourceIds = new Set(report.rows.map((row) => sourceIdentity(row.provider, row.externalAccountId)));
    const missingRows = reportConnections.filter((connection) => (
      !rowSourceIds.has(sourceIdentity(connection.provider, connection.externalAccountId))
    ));

    if (options.sync) {
      const expectedDates = buildDateList(dateFrom, dateTo, shiftDateString);
      const missingDailyRows = collectMissingDailyRows(report.rows, reportConnections, expectedDates);
      missingDailyRows.forEach(({ connection, missingDates }) => {
        const preview = missingDates.slice(0, 5).join(', ');
        const suffix = missingDates.length > 5 ? `, and ${missingDates.length - 5} more` : '';
        failures.push(`${connection.provider}:${connection.externalAccountId}: missing ${missingDates.length}/${expectedDates.length} daily report row(s) after live sync (${preview}${suffix}).`);
      });
    } else {
      missingRows.forEach((connection) => {
        failures.push(`${connection.provider}:${connection.externalAccountId}: no organic social report rows found for ${dateFrom} to ${dateTo}.`);
      });
    }

    const summary = {
      ok: failures.length === 0,
      userId: scope.userId,
      workspaceId: scope.workspaceId,
      syncRequested: options.sync,
      checkedDays: options.days,
      dateFrom,
      dateTo,
      expectedDailyRowCountPerSource: options.sync ? options.days : null,
      providers: requestedProviders,
      requiredProviders: options.requireProviders,
      connectionsChecked: reportConnections.map((connection) => ({
        provider: connection.provider,
        externalAccountId: connection.externalAccountId,
        externalAccountName: connection.externalAccountName,
        status: connection.status,
        lastSyncedAt: connection.lastSyncedAt,
      })),
      syncResults,
      reportRowCount: report.rows.length,
      totals: report.totals,
      failures,
    };

    logger.info('smoke_organic_social_end_to_end_completed', {
      success: summary.ok, reportRowCount: summary.reportRowCount, errorCount: summary.failures.length,
    });
    if (failures.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  exitOnDeploymentProblem();
  void main().catch((error) => {
    logger.error('smoke_organic_social_end_to_end_organic_social_live_smoke_check_failed', { error: error });
    process.exitCode = 1;
  });
}
