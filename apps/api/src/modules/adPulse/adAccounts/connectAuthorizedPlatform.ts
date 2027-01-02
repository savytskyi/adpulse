import { BadRequestError, ConflictError } from '../../../middleware/errorHandler';
import { holdGoogleGrant, holdMetaGrant } from '../lifecycle/grantRevocation';
import { platformSlugToDb } from '../types';
import { type AdPulseTenantScope, resolveTenantWorkspaceScope, tenantCreate } from '../workspace/workspaceTenant';
import { workspaceTransaction } from '../workspace/workspaceTransaction';
import {
  applyAccountListing, applyAccountSelectionToReportScope, ensurePlatform, invalidateDailyInsightSnapshots, toNullableJson,
} from './adPulseConnectionUtils';
import { startPlatformImport } from './adPulseIntegrationLifecycle';
import { type ConfirmChoice, openPlatformAuthorization } from './platformAuthorization';

/**
 * Stores the sign-in of somebody outside the workspace together with the accounts that they chose, and nothing about the
 * others. `importedAccountIds` keeps that limit for every later listing and import. A working connection is never replaced.
 */
export async function connectAuthorizedPlatform(
  reportingService: Parameters<typeof startPlatformImport>[0],
  scope: AdPulseTenantScope,
  platformValue: string,
  authorization: string,
  accountIds: string[],
  confirm: ConfirmChoice,
) {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  const platform = ensurePlatform(platformValue);
  const { credentials, metadata, accounts } = openPlatformAuthorization(authorization);
  const importedAccountIds = [...new Set(accountIds)];
  if (importedAccountIds.length === 0 || importedAccountIds.some((id) => !accounts.has(id))) throw new BadRequestError('Choose from the listed accounts');

  const connectionId = await workspaceTransaction(resolvedScope.workspaceId, async (tx) => {
    const where = { workspaceId_platform: { workspaceId: resolvedScope.workspaceId, platform: platformSlugToDb[platform] } };
    if ((await tx.platformConnection.findUnique({ where }))?.status === 'CONNECTED') throw new ConflictError('This platform is already connected');
    await confirm(tx);
    if (platform === 'meta') await holdMetaGrant(tx, 'ads', credentials.externalUserId);
    if (platform === 'google') await holdGoogleGrant(tx, 'GOOGLE', credentials.externalUserId);
    const data = { ...credentials, metadata: toNullableJson(metadata), lastSyncedAt: new Date(), importsSelectedOnly: true, importedAccountIds };
    const saved = await tx.platformConnection.upsert({
      where,
      update: { ...data, credentialRevision: { increment: 1 } },
      create: { ...tenantCreate(resolvedScope), platform: platformSlugToDb[platform], ...data },
    });
    await applyAccountListing(tx, saved, accounts);
    await tx.adAccount.updateMany({ where: { platformConnectionId: saved.id, status: 'ACTIVE' }, data: { isSelected: true } });
    await applyAccountSelectionToReportScope(resolvedScope, tx, saved.id);
    await invalidateDailyInsightSnapshots(resolvedScope, tx);
    return saved.id;
  });
  await startPlatformImport(reportingService, resolvedScope, platform, connectionId, { isFirst: true });
}
