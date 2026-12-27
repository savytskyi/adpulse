import { attributionParams, attributionReferrer, campaignQueryKeys } from '../../../lib/attributionPrivacy';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { NotFoundError } from '../../../middleware/errorHandler';
import { normalizeExternalRedirectUrl, toNullableJson, toUtcDay, zonedDateString } from './telegramTrackingUtils';
import { buildTelegramBotDeepLink } from '../providers/telegramBots';
import { requireStoredWorkspaceId, getUserTimeZone } from './telegramTrackingScope';

type RedirectRequestContext = {
  headers: {
    referer?: string | undefined;
    'user-agent'?: string | undefined;
  };
  query: Record<string, unknown>;
};

export async function resolveRedirect(linkId: string, request: RedirectRequestContext) {
  const link = await prisma.telegramTrackedLink.findFirst({
    where: {
      id: linkId,
      isActive: true,
    },
    include: {
      telegramIntegration: true,
      chatConnection: true,
    },
  });

  if (!link) {
    throw new NotFoundError('Tracked Telegram link not found');
  }

  const timeZone = await getUserTimeZone(link.userId, link.workspaceId);
  const clickDate = toUtcDay(zonedDateString(new Date(), timeZone));

  try {
    await prisma.telegramRedirectClick.create({
      data: {
        userId: link.userId,
        workspaceId: requireStoredWorkspaceId(link.workspaceId),
        telegramIntegrationId: link.telegramIntegrationId,
        telegramTrackedLinkId: link.id,
        clickDate,
        referrer: attributionReferrer(request.headers.referer),
        rawQuery: toNullableJson(attributionParams(request.query, campaignQueryKeys)),
      },
    });
  } catch (error) {
    logger.warn('telegram_redirect_click_log_failed', {
      trackedLinkId: link.id,
      userId: link.userId,
      message: error instanceof Error ? error.message : 'Unknown redirect logging error',
    });
  }

  if (link.destinationType === 'CHANNEL') {
    if (!link.inviteLinkUrl) {
      throw new NotFoundError('Telegram invite link is missing');
    }

    return link.inviteLinkUrl;
  }

  if (link.destinationType === 'BOT') {
    return buildTelegramBotDeepLink(link.telegramIntegration.botUsername, link.id);
  }

  if (!link.destinationUrl) {
    throw new NotFoundError('External destination URL is missing');
  }

  return normalizeExternalRedirectUrl(link.destinationUrl);
}
