import type { Prisma } from '../../../generated/prisma/client';
import { buildAccountScopeKey } from '../adMetrics/scopeKeys';
import { getPlatformDisplayName, filterSupportedPlatformDbValues, supportedAdPlatformDbValues } from '../adMetrics/platformCatalog';
import { filterReportableAccounts } from '../syntheticData/syntheticData';
import { platformDbToSlug, type AdPlatformSlug, type ReportDataWarning } from '../types';

export type ReportScopeAccount = {
  id: string;
  externalAccountId: string;
  name: string;
  status: string;
  isSelected: boolean;
  platformConnection: { platform: keyof typeof platformDbToSlug; status: string; metadata: unknown };
};

export type UnavailableScopeAccount = {
  id: string;
  accountId: string | null;
  name: string | null;
  platform: AdPlatformSlug | null;
  reason: 'reconnect_required' | 'disconnected' | 'not_selected' | 'removed';
};

export type ResolvedReportScope<T extends ReportScopeAccount> = {
  /** ready: every account in the scope can be read. partial: some can. unavailable: none can. */
  state: 'ready' | 'partial' | 'unavailable';
  /** The user named accounts or a subset of platforms. Such a scope is never widened. */
  explicit: boolean;
  accounts: T[];
  unavailableAccounts: UnavailableScopeAccount[];
  message: string | null;
};

export type ReportScopeStatus = Pick<ResolvedReportScope<ReportScopeAccount>, 'state' | 'explicit' | 'unavailableAccounts' | 'message'> & {
  availableAccountIds: string[];
  /** Scheduled reports stop while this is true. Nothing is sent and the configuration stays as saved. */
  blocksScheduledDelivery: boolean;
};

/** Every ad account of the workspace, so that a scope can name the ones that are missing. */
export const reportScopeAccountSelect = {
  id: true,
  externalAccountId: true,
  name: true,
  status: true,
  isSelected: true,
  platformConnection: { select: { platform: true, status: true, metadata: true } },
} satisfies Prisma.AdAccountSelect;

export function readStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function unavailableReason(account: ReportScopeAccount): UnavailableScopeAccount['reason'] | null {
  if (account.platformConnection.status === 'DISCONNECTED') return 'disconnected';
  if (account.status !== 'ACTIVE') return 'removed';
  if (!account.isSelected) return 'not_selected';
  if (account.platformConnection.status !== 'CONNECTED') return 'reconnect_required';
  return null;
}

function toUnavailable(account: ReportScopeAccount, reason: UnavailableScopeAccount['reason']): UnavailableScopeAccount {
  return {
    id: account.id,
    accountId: account.externalAccountId,
    name: account.name,
    platform: platformDbToSlug[account.platformConnection.platform],
    reason,
  };
}

const reasonLabels: Record<UnavailableScopeAccount['reason'], string> = {
  reconnect_required: 'needs to be reconnected',
  disconnected: 'is disconnected',
  not_selected: 'is no longer selected',
  removed: 'is no longer available from the provider',
};

function describeUnavailable(accounts: UnavailableScopeAccount[]) {
  return accounts.map((account) => {
    const name = account.name && account.platform ? `${account.name} (${getPlatformDisplayName(account.platform)})` : 'An ad account that no longer exists';
    return `${name} ${reasonLabels[account.reason]}`;
  }).join('; ');
}

function buildMessage(state: ResolvedReportScope<ReportScopeAccount>['state'], unavailable: UnavailableScopeAccount[]) {
  if (state === 'ready') return null;
  if (unavailable.length === 0) return 'No connected ad account matches the report scope. Connect an account or change the scope in report settings.';
  return `${describeUnavailable(unavailable)}. Restore access in Integrations or change the report scope in report settings.`;
}

/**
 * The only place that turns a saved scope into accounts. It never adds an account that the saved scope leaves out.
 * Empty lists in the configuration mean "all selected accounts".
 */
export function resolveReportScope<T extends ReportScopeAccount>(
  config: { includedPlatforms?: unknown; includedAccountIds?: unknown } | null | undefined,
  workspaceAccounts: T[],
): ResolvedReportScope<T> {
  const accounts = filterReportableAccounts(workspaceAccounts.filter((account) => (
    (supportedAdPlatformDbValues as string[]).includes(account.platformConnection.platform)
  )));
  const storedPlatforms = readStringArray(config?.includedPlatforms);
  const platforms = new Set<string>(filterSupportedPlatformDbValues(storedPlatforms));
  const accountIds = readStringArray(config?.includedAccountIds);
  const inPlatforms = (account: T) => storedPlatforms.length === 0 || platforms.has(account.platformConnection.platform);
  // A platform choice has nothing to lose while the workspace has no ad account at all.
  const explicit = accountIds.length > 0 || (accounts.length > 0 && storedPlatforms.length > 0 && platforms.size < supportedAdPlatformDbValues.length);
  const included: T[] = [];
  const unavailableAccounts: UnavailableScopeAccount[] = [];

  if (accountIds.length > 0) {
    const accountById = new Map(accounts.map((account) => [account.id, account]));
    const includedIds = new Set<string>();
    for (const id of new Set(accountIds)) {
      const account = accountById.get(id);
      if (!account) {
        unavailableAccounts.push({ id, accountId: null, name: null, platform: null, reason: 'removed' });
        continue;
      }
      if (!inPlatforms(account)) continue;
      const reason = unavailableReason(account);
      if (reason) unavailableAccounts.push(toUnavailable(account, reason));
      else includedIds.add(id);
    }
    included.push(...accounts.filter((account) => includedIds.has(account.id)));
  } else {
    for (const account of accounts.filter(inPlatforms)) {
      const reason = unavailableReason(account);
      if (!reason) included.push(account);
      // Deselected and disconnected accounts have left an "all selected accounts" scope.
      else if (reason === 'reconnect_required') unavailableAccounts.push(toUnavailable(account, reason));
    }
  }

  const state = included.length === 0 ? 'unavailable' : unavailableAccounts.length > 0 ? 'partial' : 'ready';
  return { state, explicit, accounts: included, unavailableAccounts, message: buildMessage(state, unavailableAccounts) };
}

export function toReportScopeStatus(scope: ResolvedReportScope<ReportScopeAccount>): ReportScopeStatus {
  return {
    state: scope.state,
    explicit: scope.explicit,
    unavailableAccounts: scope.unavailableAccounts,
    message: scope.message,
    availableAccountIds: scope.accounts.map((account) => account.id),
    blocksScheduledDelivery: scope.state === 'unavailable' || (scope.explicit && scope.state !== 'ready'),
  };
}

export function buildScopeWarnings(unavailableAccounts: UnavailableScopeAccount[]): ReportDataWarning[] {
  if (unavailableAccounts.length === 0) return [];
  return [{
    code: 'scope_unavailable',
    message: `The report leaves out part of its scope: ${describeUnavailable(unavailableAccounts)}.`,
    affectedAccounts: unavailableAccounts.flatMap((account) => account.platform && account.accountId ? [{
      accountId: account.accountId,
      accountName: account.name || account.accountId,
      platform: account.platform,
      reason: account.reason === 'reconnect_required' ? 'reconnect_required' as const : 'account_unavailable' as const,
    }] : []),
  }];
}

export function buildScopeAccountKeys(accounts: ReportScopeAccount[]) {
  return [...new Set(accounts.map((account) => buildAccountScopeKey({
    platform: platformDbToSlug[account.platformConnection.platform],
    accountId: account.externalAccountId,
  })))].sort();
}
