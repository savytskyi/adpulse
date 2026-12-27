import { providerAxios as axios } from '../../../lib/providerRequests';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { ReportDeliveryRejectedError } from './scheduledReportDelivery';
import { type AdPulseTenantScope, resolveTenantWorkspaceScope } from '../workspace/workspaceTenant';

function isWebhookUrl(value: string) {
  return /^https:\/\/hooks\.slack(?:-gov)?\.com\//.test(value.trim());
}

function getSlackBotToken() {
  return process.env.AD_PULSE_SLACK_BOT_TOKEN || process.env.SLACK_BOT_TOKEN || '';
}

export class SlackNotificationService {
  async sendMessage(scope: AdPulseTenantScope, message: string, options: { force?: boolean } = {}) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const userId = resolvedScope.userId;
    const channel = await prisma.notificationChannel.findUnique({
      where: {
        workspaceId_type: {
          workspaceId: resolvedScope.workspaceId,
          type: 'SLACK',
        },
      },
    });

    if (!channel?.address || channel.status !== 'CONNECTED' || (!options.force && !channel.isEnabled)) {
      return { delivered: false };
    }

    const address = channel.address.trim();
    if (isWebhookUrl(address)) {
      await axios.post(address, { text: message });
      logger.info('slack_notification_sent', { userId, mode: 'webhook' });
      return { delivered: true };
    }

    const botToken = getSlackBotToken();
    if (!botToken) {
      logger.warn('slack_notification_not_configured', { userId });
      return { delivered: false };
    }

    const response = await axios.post<{ ok?: boolean; error?: string }>('https://slack.com/api/chat.postMessage', {
      channel: address,
      text: message,
      unfurl_links: false,
    }, {
      headers: { Authorization: `Bearer ${botToken}` },
    });

    if (response.data?.ok === false) {
      throw new ReportDeliveryRejectedError(`Slack notification failed${response.data.error ? `: ${response.data.error}` : ''}`);
    }

    logger.info('slack_notification_sent', { userId, mode: 'bot' });
    return { delivered: true };
  }
}
