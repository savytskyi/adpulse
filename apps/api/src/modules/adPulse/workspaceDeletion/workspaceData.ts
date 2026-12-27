import prisma from '../../../lib/database';
import { ConflictError, NotFoundError } from '../../../middleware/errorHandler';
import { countProviderData, isProviderConnected } from '../lifecycle/dataPurge';
import { listOpenDeletions, requestDeletion } from '../lifecycle/deletionLedger';
import { findProviderPolicy, providerPolicies, type ProviderPolicy } from '../lifecycle/retentionPolicies';

/** Providers that this workspace has used. The others are not counted, because every count reads several tables. */
async function findUsedPolicies(workspaceId: string): Promise<ProviderPolicy[]> {
  const where = { workspaceId };
  const provider = { where, select: { provider: true } } as const;
  const [ads, payments, attribution, audience, audienceAuth, organic, messaging, telegram] = await Promise.all([
    prisma.platformConnection.findMany({ where, select: { platform: true } }),
    prisma.paymentIntegration.findMany(provider),
    prisma.attributionProviderAccount.findMany(provider),
    prisma.socialAudienceConnection.findMany({ ...provider, distinct: ['provider'] }),
    prisma.socialAudienceAuthConnection.findMany(provider),
    prisma.organicSocialAuthConnection.findMany(provider),
    prisma.conversation.findMany({ ...provider, distinct: ['provider'] }),
    prisma.telegramIntegration.count({ where }),
  ]);
  const has = (rows: Array<{ provider: string }>, names: readonly string[] | undefined) => rows.some((row) => names?.includes(row.provider));
  return providerPolicies.filter(({ sources }) => (
    ads.some(({ platform }) => platform === sources.ads)
    || payments.some((row) => row.provider === sources.payments)
    || attribution.some((row) => row.provider === sources.attribution)
    || has(audience, sources.audience) || has(audienceAuth, sources.audienceAuth) || has(organic, sources.organic)
    || has(messaging, sources.messaging) || Boolean(sources.telegram && telegram)));
}

export async function listWorkspaceProviderData(workspaceId: string) {
  const [policies, deletions] = await Promise.all([findUsedPolicies(workspaceId), listOpenDeletions(workspaceId)]);
  const providers = [];
  for (const policy of policies) {
    const [connected, inventory] = await Promise.all([isProviderConnected(workspaceId, policy), countProviderData(workspaceId, policy)]);
    const deletion = deletions.find((record) => record.provider === policy.key);
    if (!connected && !deletion && inventory.rows === 0) continue;
    providers.push({
      provider: policy.key,
      label: policy.label,
      connected,
      rows: inventory.rows,
      policy: { basis: policy.basis, url: policy.policyUrl, maxAgeDays: policy.maxAgeDays ?? null },
      holdsFinancialRecords: Boolean(policy.holdsFinancialRecords),
      manualRevocation: policy.manualRevocation ?? null,
      deletion: deletion ? {
        startsAt: deletion.executeAfter.toISOString(), dueAt: deletion.dueAt?.toISOString() ?? null, onHold: Boolean(deletion.holdReason),
      } : null,
    });
  }
  return providers;
}

/** The owner asks for it, so it starts at once and does not depend on what the provider's terms say. */
export async function requestProviderDataDeletion(workspaceId: string, key: string) {
  const policy = findProviderPolicy(key);
  if (!policy) throw new NotFoundError('Unknown provider');
  if (policy.sources.telegram) {
    // Telegram has no separate disconnect: the bot stops here.
    await prisma.$transaction([
      prisma.telegramChatConnection.updateMany({ where: { workspaceId }, data: { isActive: false } }),
      prisma.telegramIntegration.updateMany({ where: { workspaceId }, data: { encryptedBotToken: null } }),
    ]);
  } else if (await isProviderConnected(workspaceId, policy)) {
    throw new ConflictError(`Disconnect ${policy.label} first. Otherwise the next sync brings the data back.`);
  }
  await requestDeletion(prisma, { kind: 'PROVIDER', subjectId: workspaceId, provider: policy.key, reason: 'owner_request' });
}
