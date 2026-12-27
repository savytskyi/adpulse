import type { AccountMultiSelectOption } from '../components/filters/AccountMultiSelect';
import type { AudienceConnectionStatus, AudienceSourceItem, IntegrationItem } from './types';

/** The API sends this code, whatever the edition says in the message. */
export function isAccessRequiredError(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENTITLEMENT_REQUIRED';
}

export function getNextSelection(selectedAccountIds: string[], accountId: string) {
  return selectedAccountIds.includes(accountId)
    ? selectedAccountIds.filter((id) => id !== accountId)
    : [...selectedAccountIds, accountId];
}

export function sortAccounts(accounts: IntegrationItem['accounts'], selectedIds: Set<string>) {
  return [...accounts].sort((left, right) => {
    const leftSelected = selectedIds.has(left.id);
    const rightSelected = selectedIds.has(right.id);

    if (leftSelected !== rightSelected) {
      return Number(rightSelected) - Number(leftSelected);
    }

    return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' })
      || left.id.localeCompare(right.id, undefined, { sensitivity: 'base' });
  });
}

function getIntegrationStatusRank(status: string) {
  if (status === 'CONNECTED') {
    return 0;
  }

  if (status === 'RECONNECT_REQUIRED') {
    return 1;
  }

  if (status === 'UNKNOWN') {
    return 2;
  }

  if (status === 'DISCONNECTED') {
    return 3;
  }

  return 4;
}

export function sortPlatformIntegrations(integrations: IntegrationItem[]) {
  return [...integrations].sort((left, right) => {
    return getIntegrationStatusRank(left.status) - getIntegrationStatusRank(right.status)
      || left.platform.localeCompare(right.platform, undefined, { sensitivity: 'base' });
  });
}

export function getAggregateConnectionStatus(statuses: Array<string | null | undefined>) {
  const normalizedStatuses = statuses
    .map((status) => status?.toUpperCase())
    .filter((status): status is string => Boolean(status));

  if (!normalizedStatuses.length) {
    return 'UNKNOWN';
  }

  if (normalizedStatuses.includes('RECONNECT_REQUIRED')) {
    return 'RECONNECT_REQUIRED';
  }

  if (normalizedStatuses.includes('UNKNOWN')) {
    return 'UNKNOWN';
  }

  const connectedCount = normalizedStatuses.filter((status) => status === 'CONNECTED').length;

  if (connectedCount === normalizedStatuses.length) {
    return 'CONNECTED';
  }

  if (connectedCount > 0) {
    return 'PARTIAL';
  }

  return 'DISCONNECTED';
}

export function describeConnectedAccounts(accountCount: number) {
  if (accountCount === 1) {
    return '1 ad account is now available to review, and recent ad metrics were synced.';
  }

  if (accountCount > 1) {
    return `${accountCount} ad accounts are now available to review, and recent ad metrics were synced.`;
  }

  return 'The connection succeeded, but no ad accounts were returned yet.';
}

export function sortAudienceSources(sources: AudienceSourceItem[]) {
  return [...sources].sort((left, right) => Number(right.isSelected) - Number(left.isSelected)
    || left.sourceName.localeCompare(right.sourceName, undefined, { sensitivity: 'base' })
    || left.id.localeCompare(right.id, undefined, { sensitivity: 'base' }));
}

export function buildAudienceSourceOptions(sources: AudienceSourceItem[]): AccountMultiSelectOption[] {
  return sources.map((source) => ({
    id: source.id,
    label: source.sourceName,
    platform: source.provider,
    description: source.status === 'RECONNECT_REQUIRED'
      ? 'Reconnect required'
      : source.status === 'UNKNOWN'
        ? 'Status unavailable'
        : undefined,
  }));
}

export function getAudienceVisibleStatus(
  status: AudienceConnectionStatus | null,
  isSyncing: boolean,
  audienceOverviewError: string | null,
) {
  if (isSyncing) {
    return 'PENDING';
  }

  return status?.status || (audienceOverviewError ? 'UNAVAILABLE' : 'UNKNOWN');
}

