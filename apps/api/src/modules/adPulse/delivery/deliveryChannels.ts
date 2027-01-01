import { isEmailDeliveryConfigured } from '../../../services/emailService';
import type { Prisma } from '../../../generated/prisma/client';
import { workspaceTransaction } from '../workspace/workspaceTransaction';
import prisma from '../../../lib/database';
import { BadRequestError } from '../../../middleware/errorHandler';
import { type DeliveryChannelSlug } from '../types';
import { resolveWorkspaceReportEmailIdentity } from '../workspace/workspaceIdentity';
import { type AdPulseTenantScope, type AdPulseWorkspaceScope, getTenantUserId, resolveTenantWorkspaceScope, tenantWhere } from '../workspace/workspaceTenant';

type DeliveryValidationResult = {
  requested: DeliveryChannelSlug[];
  deliverable: DeliveryChannelSlug[];
  blocked: DeliveryChannelSlug[];
  reasons: string[];
};

function uniqueChannels(channels: DeliveryChannelSlug[]): DeliveryChannelSlug[] {
  return Array.from(new Set(channels));
}

export function parseStoredChannels(value: unknown): DeliveryChannelSlug[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((channel) => {
    const normalized = typeof channel === 'string' ? channel.trim().toLowerCase() : '';

    if (normalized === 'email') {
      return ['email'];
    }

    if (normalized === 'telegram') {
      return ['telegram'];
    }

    if (normalized === 'slack') {
      return ['slack'];
    }

    return [];
  });
}

/** Leaves out email on a server without an email service, so that it does not hold back the other channels. */
export function withoutUnconfiguredEmail(channels: DeliveryChannelSlug[]): DeliveryChannelSlug[] {
  return isEmailDeliveryConfigured() ? channels : channels.filter((channel) => channel !== 'email');
}

function nextStoredChannels(currentValue: unknown, channel: DeliveryChannelSlug, isEnabled: boolean): DeliveryChannelSlug[] {
  const channels = parseStoredChannels(currentValue);

  if (isEnabled) {
    return uniqueChannels([...channels, channel]);
  }

  return channels.filter((value) => value !== channel);
}

export async function validateDeliveryChannels(
  scope: AdPulseTenantScope,
  requestedChannels: DeliveryChannelSlug[],
  client: Prisma.TransactionClient = prisma,
): Promise<DeliveryValidationResult> {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  const userId = getTenantUserId(resolvedScope);
  const requested = uniqueChannels(requestedChannels);

  if (requested.length === 0) {
    return {
      requested,
      deliverable: [],
      blocked: [],
      reasons: [],
    };
  }

  const [emailIdentity, notificationChannels] = await Promise.all([
    resolveWorkspaceReportEmailIdentity(userId, client),
    client.notificationChannel.findMany({
      where: {
        ...tenantWhere(resolvedScope),
        type: { in: ['TELEGRAM', 'SLACK'] },
      },
    }),
  ]);
  const channelByType = new Map(notificationChannels.map((channel) => [channel.type, channel]));

  const deliverable: DeliveryChannelSlug[] = [];
  const blocked: DeliveryChannelSlug[] = [];
  const reasons: string[] = [];

  for (const channel of requested) {
    if (channel === 'email') {
      if (!isEmailDeliveryConfigured()) {
        blocked.push(channel);
        reasons.push('Email delivery is not configured on this server');
      } else if (emailIdentity?.email) {
        deliverable.push(channel);
      } else {
        blocked.push(channel);
        reasons.push('Add an email address before enabling email delivery');
      }
      continue;
    }

    if (channel === 'telegram') {
      const telegramChannel = channelByType.get('TELEGRAM');
      if (telegramChannel?.status === 'CONNECTED' && telegramChannel.address) {
        deliverable.push(channel);
        continue;
      }

      blocked.push(channel);
      reasons.push('Connect Telegram before enabling Telegram delivery');
      continue;
    }

    const slackChannel = channelByType.get('SLACK');
    if (slackChannel?.status === 'CONNECTED' && slackChannel.address) {
      deliverable.push(channel);
      continue;
    }

    blocked.push(channel);
    // Only an earlier version stored such a channel. Connecting a Slack community does not.
    reasons.push('Reports cannot be sent to Slack in this version. Remove Slack from the delivery channels');
  }

  return {
    requested,
    deliverable,
    blocked,
    reasons,
  };
}

export async function assertDeliverableChannels(
  scope: AdPulseTenantScope,
  requestedChannels: DeliveryChannelSlug[],
  errorMessage = 'Select at least one delivery channel before sending reports',
  client: Prisma.TransactionClient = prisma,
): Promise<DeliveryChannelSlug[]> {
  const validation = await validateDeliveryChannels(scope, requestedChannels, client);

  if (validation.requested.length === 0) {
    throw new BadRequestError(errorMessage);
  }

  if (validation.blocked.length > 0) {
    throw new BadRequestError(validation.reasons.join('. '));
  }

  return validation.deliverable;
}

export async function syncTelegramDeliveryPreference(scope: AdPulseWorkspaceScope, isEnabled: boolean) {
  return workspaceTransaction(scope.workspaceId, async (tx) => {
    const channel = await tx.notificationChannel.findUnique({
      where: { workspaceId_type: { workspaceId: scope.workspaceId, type: 'TELEGRAM' } },
    });
    if (!channel && isEnabled) return null;

    const updated = channel
      ? await tx.notificationChannel.update({ where: { id: channel.id }, data: { isEnabled } })
      : null;
    const config = await tx.reportConfig.findUnique({
      where: { workspaceId: scope.workspaceId },
      select: { id: true, deliveryChannels: true },
    });
    if (config) {
      const deliveryChannels = nextStoredChannels(config.deliveryChannels, 'telegram', isEnabled).map((value) => value.toUpperCase());
      await tx.reportConfig.update({
        where: { id: config.id },
        data: { deliveryChannels, ...(deliveryChannels.length === 0 ? { isEnabled: false } : {}) },
      });
    }
    return updated;
  });
}
