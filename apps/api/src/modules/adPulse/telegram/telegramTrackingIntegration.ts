import { Prisma } from '../../../generated/prisma/client';
import { randomUUID } from 'node:crypto';
import prisma from '../../../lib/database';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import { toNullableJson } from './telegramTrackingUtils';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { sanitizeOptionalText } from './telegramTrackingUtils';

type TelegramIntegrationMetadata = {
  encryptedForwardingSecret?: string | null;
};

function parseTelegramIntegrationMetadata(value: Prisma.JsonValue | null | undefined): TelegramIntegrationMetadata {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  const record = value as Record<string, unknown>;
  return {
    encryptedForwardingSecret: typeof record.encryptedForwardingSecret === 'string'
      ? record.encryptedForwardingSecret
      : null,
  };
}

export function mergeTelegramIntegrationMetadata(
  currentValue: Prisma.JsonValue | null | undefined,
  nextValues: TelegramIntegrationMetadata,
) {
  const currentMetadata = parseTelegramIntegrationMetadata(currentValue);
  return toNullableJson({
    ...currentMetadata,
    ...nextValues,
  });
}

export async function getOrCreateIntegration(scope: AdPulseTenantScope) {
  const { userId, workspaceId } = scope;
  const existing = await prisma.telegramIntegration.findUnique({
    where: { workspaceId },
  });

  if (existing) {
    return existing;
  }

  return prisma.telegramIntegration.create({
    data: {
      userId,
      workspaceId,
      mode: 'SHARED_BOT',
      botUsername: '',
      webhookKey: randomUUID(),
    },
  });
}

export function getCustomerBotForwardingSecret(integration: { metadata?: Prisma.JsonValue | null }) {
  const metadata = parseTelegramIntegrationMetadata(integration.metadata);
  return tokenEncryptionService.decrypt(metadata.encryptedForwardingSecret);
}

export function hasCustomerBotConfigured(integration: { botUsername: string; metadata?: Prisma.JsonValue | null }) {
  return Boolean(sanitizeOptionalText(integration.botUsername) && getCustomerBotForwardingSecret(integration));
}
