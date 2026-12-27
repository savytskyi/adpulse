import type { PlatformConnectionStatus } from '../../../generated/prisma/client';
import {
  getAudienceProviderLabel,
  socialAudienceProviderDbToSlug,
  type AudienceProviderSlug,
  type AudienceProviderStatusResponse,
  type AudienceSourceItemResponse,
} from '../socialAudienceTypes';
import { readMetadata } from './shared';

export function buildProviderStatusResponse(input: {
  provider: AudienceProviderSlug;
  status: PlatformConnectionStatus;
  isConfigured: boolean;
  availableCount: number;
  selectedCount: number;
  lastSyncedAt: Date | null;
}): AudienceProviderStatusResponse {
  return {
    provider: input.provider,
    label: getAudienceProviderLabel(input.provider),
    status: input.status,
    isConfigured: input.isConfigured,
    availableCount: input.availableCount,
    selectedCount: input.selectedCount,
    lastSyncedAt: input.lastSyncedAt?.toISOString() || null,
  };
}

export function buildSourceItemResponse(connection: {
  id: string;
  provider: keyof typeof socialAudienceProviderDbToSlug;
  externalAccountId: string;
  externalAccountName: string;
  isSelected: boolean;
  status: PlatformConnectionStatus;
  lastSyncedAt: Date | null;
  metadata: unknown;
}): AudienceSourceItemResponse {
  const provider = socialAudienceProviderDbToSlug[connection.provider];
  return {
    id: connection.id,
    provider,
    providerLabel: getAudienceProviderLabel(provider),
    sourceId: connection.externalAccountId,
    sourceName: connection.externalAccountName,
    isSelected: connection.isSelected,
    status: connection.status,
    lastSyncedAt: connection.lastSyncedAt?.toISOString() || null,
    metadata: Object.keys(readMetadata(connection.metadata)).length > 0 ? readMetadata(connection.metadata) : null,
  };
}
