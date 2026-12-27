import { getPlatformLabel } from './reportTable';
import type { CampaignRow, IntegrationItem } from './types';

export type ReportAccountSelection = string;

export interface ReportAccountOption {
  value: ReportAccountSelection;
  accountId: string;
  platform: CampaignRow['platform'];
  name: string;
  label: string;
}

const reportPlatforms = new Set<CampaignRow['platform']>(['meta', 'google', 'tiktok', 'linkedin', 'reddit']);

function isReportPlatform(value: string): value is CampaignRow['platform'] {
  return reportPlatforms.has(value as CampaignRow['platform']);
}

function buildAccountLabel(name: string, platform: CampaignRow['platform'], includePlatformInLabel: boolean) {
  return includePlatformInLabel ? `${name} (${getPlatformLabel(platform)})` : name;
}

function sortAccountOptions(left: ReportAccountOption, right: ReportAccountOption) {
  return left.label.localeCompare(right.label) || left.accountId.localeCompare(right.accountId) || left.platform.localeCompare(right.platform);
}

export function buildReportAccountSelection(platform: CampaignRow['platform'], accountId: string) {
  return `${platform}:${accountId}`;
}

export function parseReportAccountSelection(selection: ReportAccountSelection) {
  if (!selection || selection === 'all') {
    return {
      accountId: null,
      platform: null,
    };
  }

  const separatorIndex = selection.indexOf(':');
  if (separatorIndex <= 0 || separatorIndex >= selection.length - 1) {
    return {
      accountId: selection,
      platform: null,
    };
  }

  const platform = selection.slice(0, separatorIndex);
  const accountId = selection.slice(separatorIndex + 1);
  if (!isReportPlatform(platform)) {
    return {
      accountId: selection,
      platform: null,
    };
  }

  return {
    accountId,
    platform,
  };
}

export function resolveReportRequestAccountSelection(selectedPlatform: string, selectedAccountSelection: ReportAccountSelection) {
  const selectedAccount = parseReportAccountSelection(selectedAccountSelection);
  const platform = selectedAccount.platform || (selectedPlatform !== 'all' && isReportPlatform(selectedPlatform) ? selectedPlatform : null);

  return {
    accountId: selectedAccount.accountId,
    platform,
  };
}

export function resolveReportRequestAccountFilters(selectedPlatform: string, selectedAccountSelections: ReportAccountSelection[]) {
  const parsedSelections = selectedAccountSelections
    .map(parseReportAccountSelection)
    .filter((selection): selection is { accountId: string; platform: CampaignRow['platform'] | null } => Boolean(selection.accountId));

  if (parsedSelections.length === 0) {
    const accountSelection = resolveReportRequestAccountSelection(selectedPlatform, 'all');
    return {
      ...(accountSelection.platform ? { platform: accountSelection.platform } : {}),
      ...(accountSelection.accountId ? { accountId: accountSelection.accountId } : {}),
    };
  }

  if (parsedSelections.length === 1) {
    const selection = parsedSelections[0]!;
    const platform = selection.platform ?? (isReportPlatform(selectedPlatform) ? selectedPlatform : null);
    return {
      accountId: selection.accountId,
      ...(platform ? { platform } : {}),
    };
  }

  const platforms = Array.from(new Set(parsedSelections.map((selection) => selection.platform).filter((platform): platform is CampaignRow['platform'] => Boolean(platform))));
  const accountIds = Array.from(new Set(parsedSelections.map((selection) => selection.accountId)));

  const pairs = parsedSelections.flatMap(({ platform, accountId }) => (platform ? [buildReportAccountSelection(platform, accountId)] : []));

  return {
    ...(platforms.length > 0 ? { platforms } : {}),
    ...(accountIds.length > 0 ? { accountIds } : {}),
    // The two lists alone would also match an account ID that exists on another selected platform.
    ...(pairs.length === parsedSelections.length ? { accountScopeKeys: Array.from(new Set(pairs)) } : {}),
  };
}

export function matchesReportAccountSelection(
  row: Pick<CampaignRow, 'accountId' | 'platform'>,
  selectedAccountSelection: ReportAccountSelection | ReportAccountSelection[],
): boolean {
  if (Array.isArray(selectedAccountSelection)) {
    return selectedAccountSelection.length === 0
      || selectedAccountSelection.some((selection) => matchesReportAccountSelection(row, selection));
  }

  const selectedAccount = parseReportAccountSelection(selectedAccountSelection);
  if (!selectedAccount.accountId) {
    return true;
  }

  if (row.accountId !== selectedAccount.accountId) {
    return false;
  }

  return selectedAccount.platform === null || row.platform === selectedAccount.platform;
}

export function buildReportAccountOptionsFromRows(rows: CampaignRow[], selectedPlatform: string): ReportAccountOption[] {
  const includePlatformInLabel = selectedPlatform === 'all';
  const visibleRows = selectedPlatform === 'all'
    ? rows
    : rows.filter((row) => row.platform === selectedPlatform);

  return Array.from(
    new Map(
      visibleRows.map((row) => {
        const value = buildReportAccountSelection(row.platform, row.accountId);
        return [
          value,
          {
            value,
            accountId: row.accountId,
            platform: row.platform,
            name: row.accountName,
            label: buildAccountLabel(row.accountName, row.platform, includePlatformInLabel),
          } satisfies ReportAccountOption,
        ] as const;
      }),
    ).values(),
  ).sort(sortAccountOptions);
}

export function buildFallbackReportAccountOptions(integrations: IntegrationItem[], selectedPlatform: string): ReportAccountOption[] {
  const includePlatformInLabel = selectedPlatform === 'all';

  return Array.from(
    new Map(
      integrations
        .filter((integration) => integration.platform !== 'telegram' && integration.status === 'CONNECTED')
        .flatMap((integration) => {
          if (selectedPlatform !== 'all' && integration.platform !== selectedPlatform) {
            return [];
          }

          return integration.accounts.map((account) => {
            const platform = integration.platform as CampaignRow['platform'];
            const value = buildReportAccountSelection(platform, account.externalAccountId);

            return [
              value,
              {
                value,
                accountId: account.externalAccountId,
                platform,
                name: account.name,
                label: buildAccountLabel(account.name, platform, includePlatformInLabel),
              } satisfies ReportAccountOption,
            ] as const;
          });
        }),
    ).values(),
  ).sort(sortAccountOptions);
}

/** Keep saved-run scope even when its accounts are absent from today's connections. */
export function resolveReportAccountScope({ platform, selections, integrations, historical }: {
  platform: string;
  selections: string[];
  integrations: IntegrationItem[] | null;
  historical: boolean;
}) {
  const options = integrations?.filter((integration) => integration.platform !== 'telegram' && integration.status !== 'DISCONNECTED')
    .flatMap((integration) => integration.accounts.map((account) => ({
      value: `${integration.platform}:${account.externalAccountId}`, platform: integration.platform, externalId: account.externalAccountId,
    })));
  const selectedReportAdAccountIds = [...new Set(selections.flatMap((id) => {
    const matches = options?.filter((option) => option.value === id
      || (option.externalId === id && (platform === 'all' || platform === option.platform)));
    if (matches?.length === 1) return [matches[0].value];
    return historical || !options ? [id] : [];
  }))];
  const selectedAccountId = selectedReportAdAccountIds.length === 1 ? selectedReportAdAccountIds[0] : 'all';
  const selectedPlatform = historical || !options || options.some((option) => option.platform === platform) ? platform : 'all';
  return {
    selectedAccountId, selectedPlatform, selectedReportAdAccountIds,
    request: resolveReportRequestAccountFilters(selectedPlatform, selectedReportAdAccountIds),
  };
}
