import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { serverExtension } from '../../../serverExtension';
import { EmailService } from '../../../services/emailService';
import { buildPlainTextEmailHtml, buildReportDetailsUrl } from './deliveryFormatting';
import { validateDeliveryChannels } from '../delivery/deliveryChannels';
import {
  buildOperatorAlertCandidates,
  renderOperatorAlertMessage,
  type OperatorAlertCandidate,
  type OperatorAlertEvaluationSnapshot,
} from './operatorAlertRules';
import {
  deliveryChannelDbToSlug,
  type DeliveryChannelSlug,
  type OperatorMinimumSeverity,
  type DateRange,
} from '../types';
import { SlackNotificationService } from '../delivery/slackNotificationService';
import { TelegramService } from '../delivery/telegramService';
import { type AdPulseTenantScope, getTenantUserId, resolveTenantWorkspaceScope } from '../workspace/workspaceTenant';

export type OperatorAlertConfig = {
  userId: string;
  workspaceId: string;
  timezone: string;
  deliveryChannels: unknown;
  urgentAlertsEnabled: boolean;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  minimumSeverity: string;
  weakSignalAlertsEnabled: boolean;
};

export type OperatorAlertSnapshotContext = {
  range: DateRange;
  reportRunId: string | null;
  snapshot: OperatorAlertEvaluationSnapshot;
};

const operatorMinimumSeverities: OperatorMinimumSeverity[] = ['critical', 'high', 'medium', 'low'];
const defaultAlertCooldownHours = 24;

function parseStoredChannels(value: unknown): DeliveryChannelSlug[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((channel) => {
    if (typeof channel !== 'string') {
      return [];
    }

    const normalized = channel.trim().toUpperCase();
    const mapped = deliveryChannelDbToSlug[normalized as keyof typeof deliveryChannelDbToSlug];
    return mapped ? [mapped] : [];
  });
}

function normalizeMinimumSeverity(value: string): OperatorMinimumSeverity {
  return (operatorMinimumSeverities as string[]).includes(value) ? value as OperatorMinimumSeverity : 'high';
}

function normalizeQuietHour(value: string | null | undefined) {
  return value && /^([01]\d|2[0-3]):([0-5]\d)$/.test(value) ? value : null;
}

function getLocalTime(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  return `${parts.find((part) => part.type === 'hour')?.value || '00'}:${parts.find((part) => part.type === 'minute')?.value || '00'}`;
}

export function isWithinQuietHours(input: { now: Date; timezone: string; quietHoursStart?: string | null; quietHoursEnd?: string | null }) {
  const quietStart = normalizeQuietHour(input.quietHoursStart);
  const quietEnd = normalizeQuietHour(input.quietHoursEnd);
  if (!quietStart || !quietEnd || quietStart === quietEnd) {
    return false;
  }

  const currentTime = getLocalTime(input.now, input.timezone);
  return quietStart < quietEnd
    ? currentTime >= quietStart && currentTime < quietEnd
    : currentTime >= quietStart || currentTime < quietEnd;
}

function resolvePositiveIntegerSetting(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export class OperatorAlertService {
  constructor(
    private readonly prismaClient: typeof prisma = prisma,
    private readonly telegramService = new TelegramService(),
    private readonly emailService = new EmailService(),
    private readonly slackNotificationService = new SlackNotificationService(),
  ) {}

  private getAlertCooldownMs(alert: OperatorAlertCandidate) {
    return resolvePositiveIntegerSetting(
      process.env.AD_PULSE_OPERATOR_ALERT_COOLDOWN_HOURS,
      alert.cooldownHours ?? defaultAlertCooldownHours,
    ) * 60 * 60 * 1000;
  }

  private async filterDedupedAlerts(scope: AdPulseTenantScope, alerts: OperatorAlertCandidate[], now: Date) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const dedupedAlerts: OperatorAlertCandidate[] = [];

    for (const alert of alerts) {
      const state = await this.prismaClient.operatorAlertState.findUnique({
        where: {
          workspaceId_ruleKey_entityKey: {
            workspaceId: resolvedScope.workspaceId,
            ruleKey: alert.ruleKey,
            entityKey: alert.entityKey,
          },
        },
      });

      if (state?.lastFingerprint === alert.fingerprint) {
        continue;
      }

      if (state?.cooldownUntil && state.cooldownUntil > now) {
        continue;
      }

      dedupedAlerts.push(alert);
    }

    return dedupedAlerts;
  }

  private async recordSentAlerts(scope: AdPulseTenantScope, alerts: OperatorAlertCandidate[], now: Date) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    await Promise.all(alerts.map((alert) => this.prismaClient.operatorAlertState.upsert({
      where: {
        workspaceId_ruleKey_entityKey: {
          workspaceId: resolvedScope.workspaceId,
          ruleKey: alert.ruleKey,
          entityKey: alert.entityKey,
        },
      },
      update: {
        lastFingerprint: alert.fingerprint,
        lastSeverity: alert.severity,
        lastSentAt: now,
        cooldownUntil: new Date(now.getTime() + this.getAlertCooldownMs(alert)),
        metadata: {
          title: alert.title,
        },
      },
      create: {
        userId: resolvedScope.userId,
        workspaceId: resolvedScope.workspaceId,
        ruleKey: alert.ruleKey,
        entityKey: alert.entityKey,
        lastFingerprint: alert.fingerprint,
        lastSeverity: alert.severity,
        lastSentAt: now,
        cooldownUntil: new Date(now.getTime() + this.getAlertCooldownMs(alert)),
        metadata: {
          title: alert.title,
        },
      },
    })));
  }

  private async deliverAlerts(input: { scope: AdPulseTenantScope; userId: string; email: string | null; channels: DeliveryChannelSlug[]; message: string }) {
    const deliveredChannels: DeliveryChannelSlug[] = [];

    if (input.channels.includes('telegram')) {
      try {
        const result = await this.telegramService.sendNotification(input.scope, input.message);
        if (result.delivered) {
          deliveredChannels.push('telegram');
        }
      } catch (error) {
        logger.error('operator_alert_delivery_channel_failed', { userId: input.userId, channel: 'telegram', error });
      }
    }

    if (input.channels.includes('slack')) {
      try {
        const result = await this.slackNotificationService.sendMessage(input.scope, input.message);
        if (result.delivered) {
          deliveredChannels.push('slack');
        }
      } catch (error) {
        logger.error('operator_alert_delivery_channel_failed', { userId: input.userId, channel: 'slack', error });
      }
    }

    if (input.channels.includes('email') && input.email) {
      try {
        const delivered = await this.emailService.sendAdPulseOperatorEmail({
          userId: input.userId,
          workspaceId: input.scope.workspaceId,
          to: input.email,
          subject: 'AdPulse urgent alert',
          text: input.message,
          html: buildPlainTextEmailHtml(input.message),
        });
        if (delivered) {
          deliveredChannels.push('email');
        }
      } catch (error) {
        logger.error('operator_alert_delivery_channel_failed', { userId: input.userId, channel: 'email', error });
      }
    }

    return deliveredChannels;
  }

  private async isTakenOver(scope: AdPulseTenantScope & { workspaceId: string }, context: OperatorAlertSnapshotContext, candidates: OperatorAlertCandidate[]) {
    const { takeOperatorAlerts } = serverExtension();
    if (!takeOperatorAlerts) return false;
    const workspace = { id: scope.workspaceId, ownerUserId: getTenantUserId(scope) };
    try {
      return await takeOperatorAlerts({ workspace, range: context.range, reportRunId: context.reportRunId, candidates });
    } catch (error) {
      logger.error('operator_alert_takeover_failed', { workspaceId: workspace.id, error });
      return false;
    }
  }

  private async loadConfig(scope: AdPulseTenantScope): Promise<OperatorAlertConfig | null> {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    return this.prismaClient.reportConfig.findUnique({
      where: { workspaceId: resolvedScope.workspaceId },
      select: {
        userId: true,
        workspaceId: true,
        timezone: true,
        deliveryChannels: true,
        urgentAlertsEnabled: true,
        quietHoursStart: true,
        quietHoursEnd: true,
        minimumSeverity: true,
        weakSignalAlertsEnabled: true,
      },
    });
  }

  async runForGeneratedSnapshot(input: { scope: AdPulseTenantScope } & OperatorAlertSnapshotContext, now = new Date()) {
    const config = await this.loadConfig(input.scope);
    if (!config) {
      return { alerts: [], deliveredChannels: [] };
    }

    return this.runForUser(config, input, now);
  }

  async runForUser(config: OperatorAlertConfig, snapshotContext: OperatorAlertSnapshotContext, now = new Date()) {
    const scope = { userId: config.userId, workspaceId: config.workspaceId };
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const userId = getTenantUserId(resolvedScope);

    if (!config.urgentAlertsEnabled) {
      return { alerts: [], deliveredChannels: [] };
    }

    const alerts = buildOperatorAlertCandidates({
      snapshot: snapshotContext.snapshot,
      minimumSeverity: normalizeMinimumSeverity(config.minimumSeverity),
      weakSignalAlertsEnabled: config.weakSignalAlertsEnabled,
    });
    if (await this.isTakenOver(resolvedScope, snapshotContext, alerts) || isWithinQuietHours({
      now,
      timezone: config.timezone,
      quietHoursStart: config.quietHoursStart,
      quietHoursEnd: config.quietHoursEnd,
    })) {
      return { alerts: [], deliveredChannels: [] };
    }

    const requestedChannels = parseStoredChannels(config.deliveryChannels);
    const channelValidation = await validateDeliveryChannels(resolvedScope, requestedChannels);
    const deliveryChannels = channelValidation.deliverable;
    if (deliveryChannels.length === 0) {
      return { alerts: [], deliveredChannels: [] };
    }

    const user = await this.prismaClient.user.findUnique({ where: { id: userId }, select: { email: true } });
    const detailsUrl = buildReportDetailsUrl(process.env.FRONTEND_URL, snapshotContext.range, snapshotContext.reportRunId);
    const dedupedAlerts = await this.filterDedupedAlerts(resolvedScope, alerts, now);

    if (dedupedAlerts.length === 0) {
      return { alerts: [], deliveredChannels: [] };
    }

    const message = renderOperatorAlertMessage(dedupedAlerts, detailsUrl);
    const deliveredChannels = await this.deliverAlerts({
      userId: config.userId,
      scope: resolvedScope,
      email: user?.email || null,
      channels: deliveryChannels,
      message,
    });

    if (deliveredChannels.length > 0) {
      await this.recordSentAlerts(resolvedScope, dedupedAlerts, now);
    }

    logger.info('operator_alerts_evaluated', {
      userId: config.userId,
      alertCount: dedupedAlerts.length,
      deliveredChannels,
    });

    return { alerts: dedupedAlerts, deliveredChannels };
  }
}
