import { BadRequestError } from '../../../middleware/errorHandler';
import { logger } from '../../../lib/logger';
import type { EmailService } from '../../../services/emailService';
import type { OperatorAlertService } from './operatorAlertService';
import type { SlackNotificationService } from '../delivery/slackNotificationService';
import type { TelegramService } from '../delivery/telegramService';
import type { DeliveryChannelSlug, GeneratedReport } from '../types';
import { resolveWorkspaceReportEmailIdentity } from '../workspace/workspaceIdentity';
import { type AdPulseTenantScope, getTenantUserId, resolveTenantWorkspaceScope } from '../workspace/workspaceTenant';
import { formatPeriodLabelFromRange } from '../reportContract/reportRanges';
import type { InsightDeliveryContent } from './storedRunMessages';

function buildDeliveryError(error: unknown, deliveredChannels: DeliveryChannelSlug[]) {
  const deliveryError = error instanceof Error ? error : new Error('Report delivery failed');

  return Object.assign(deliveryError, { deliveredChannels });
}

/** Sends a finished report to its channels. One failed channel does not stop the others. */
export class ReportDeliveryService {
  constructor(
    private readonly telegramService: TelegramService,
    private readonly emailService: EmailService,
    private readonly slackNotificationService: SlackNotificationService,
    private readonly operatorAlertService: OperatorAlertService,
  ) {}

  async deliverReport(
    scope: AdPulseTenantScope,
    report: GeneratedReport,
    delivery: InsightDeliveryContent,
    options: { telegramForce?: boolean } = {},
  ) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const userId = getTenantUserId(resolvedScope);
    const emailIdentity = await resolveWorkspaceReportEmailIdentity(userId);
    if (!emailIdentity) {
      throw new BadRequestError('User not found');
    }

    const channels = new Set(report.deliveryChannels);
    const deliveredChannels: DeliveryChannelSlug[] = [];
    const deliveryErrors: unknown[] = [];

    if (channels.has('telegram')) {
      try {
        const telegramResult = options.telegramForce
          ? await this.telegramService.sendReport(resolvedScope, delivery.message, { force: true })
          : await this.telegramService.sendReport(resolvedScope, delivery.message);
        if (telegramResult.delivered) {
          deliveredChannels.push('telegram');
        }
      } catch (error) {
        deliveryErrors.push(error);
        logger.error('report_delivery_channel_failed', { userId, channel: 'telegram', error });
      }
    }

    if (channels.has('slack')) {
      try {
        const slackResult = await this.slackNotificationService.sendMessage(resolvedScope, delivery.message);
        if (slackResult.delivered) {
          deliveredChannels.push('slack');
        }
      } catch (error) {
        deliveryErrors.push(error);
        logger.error('report_delivery_channel_failed', { userId, channel: 'slack', error });
      }
    }

    if (channels.has('email') && emailIdentity.email) {
      try {
        const subjectPeriodLabel = delivery.range ? formatPeriodLabelFromRange(delivery.range) : report.periodLabel;
        const emailDelivered = await this.emailService.sendAdPulseReportEmail({
          userId,
          workspaceId: resolvedScope.workspaceId,
          to: emailIdentity.email,
          subject: `AdPulse brief - ${subjectPeriodLabel}`,
          text: delivery.message,
          html: delivery.html,
        });
        if (emailDelivered) {
          deliveredChannels.push('email');
        }
      } catch (error) {
        deliveryErrors.push(error);
        logger.error('report_delivery_channel_failed', { userId, channel: 'email', error });
      }
    }

    logger.info('report_delivered', {
      userId,
      channels: deliveredChannels,
      rowCount: report.rows.length,
    });

    if (deliveryErrors.length > 0) {
      throw buildDeliveryError(deliveryErrors[0], deliveredChannels);
    }

    return deliveredChannels;
  }

  /** Raises urgent alerts from the figures that were just sent. */
  async raiseUrgentAlerts(
    scope: AdPulseTenantScope,
    report: GeneratedReport,
    delivery: InsightDeliveryContent,
    context: { reportRunId: string },
  ) {
    if (!delivery.urgentAlertSnapshot) {
      return;
    }
    const resolvedScope = await resolveTenantWorkspaceScope(scope);

    await this.operatorAlertService.runForGeneratedSnapshot({
      scope: resolvedScope,
      range: delivery.range || report.currentRange,
      reportRunId: context.reportRunId,
      snapshot: delivery.urgentAlertSnapshot,
    });
  }
}
