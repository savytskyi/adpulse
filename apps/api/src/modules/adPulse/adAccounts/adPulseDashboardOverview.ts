import prisma from '../../../lib/database';
import type { RequestWorkspaceContext } from '../../../types';
import { serverExtension } from '../../../serverExtension';
import { getVisibleAdPulseConnectionStatus, isUsableAdPulseConnectionStatus } from './runtimePolicy';
import { getPlatformDisplayName, supportedAdPlatformDbValues, supportedAdPlatforms } from '../adMetrics/platformCatalog';
import { DashboardOverview, platformDbToSlug } from '../types';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

type ReportingServiceDashboardDependency = {
  getLatestRun: (scope: AdPulseTenantScope) => Promise<{
    id: string;
    createdAt: string;
    summary: unknown;
    currency?: string | null;
    message?: string | null;
  } | null>;
};

type DashboardWorkspaceContext = Pick<RequestWorkspaceContext, 'id' | 'ownerUserId' | 'canWrite'>;

export async function getDashboardOverview(
  reportingService: ReportingServiceDashboardDependency,
  scope: AdPulseTenantScope,
  workspace?: DashboardWorkspaceContext | null,
): Promise<DashboardOverview> {
  const tenantScope = scope;
  const { entitlements } = serverExtension();
  const [access, connections, latestReport, telegramChannel] = await Promise.all([
    entitlements.describeAccess(
      { id: scope.workspaceId, ownerUserId: scope.userId },
      { refreshPastDue: workspace?.canWrite !== false },
    ),
    prisma.platformConnection.findMany({
      where: {
        userId: scope.userId,
        workspaceId: tenantScope.workspaceId,
        platform: { in: supportedAdPlatformDbValues },
      },
      include: { adAccounts: true },
    }),
    reportingService.getLatestRun(tenantScope),
    prisma.notificationChannel.findUnique({
      where: {
        workspaceId_type: {
          workspaceId: tenantScope.workspaceId,
          type: 'TELEGRAM',
        },
      },
    }),
  ]);
  const visibleConnections = connections.filter((connection) => isUsableAdPulseConnectionStatus(connection.status));
  const connectedPlatforms = new Set(visibleConnections.map((connection) => platformDbToSlug[connection.platform]));

  return {
    subscription: access,
    integrations: visibleConnections.map((connection) => ({
      platform: platformDbToSlug[connection.platform],
      status: getVisibleAdPulseConnectionStatus(connection.status),
      accountCount: connection.adAccounts.length,
      selectedCount: connection.adAccounts.filter((account) => account.isSelected).length,
      lastSyncedAt: connection.lastSyncedAt?.toISOString() || null,
    })),
    onboarding: [
      ...(entitlements.onboardingStep ? [{ ...entitlements.onboardingStep, completed: access.isActive }] : []),
      ...supportedAdPlatforms.map((platform) => ({
        id: platform,
        label: `Connect ${getPlatformDisplayName(platform).replace(' Ads', '')}`,
        completed: connectedPlatforms.has(platform),
      })),
      { id: 'telegram', label: 'Connect Telegram', completed: Boolean(telegramChannel?.address) },
    ],
    latestReport: {
      id: latestReport?.id || null,
      generatedAt: latestReport?.createdAt || null,
      summary: (latestReport?.summary as DashboardOverview['latestReport']['summary']) || null,
      currency: latestReport?.currency || null,
      preview: latestReport?.message || null,
    },
  };
}
