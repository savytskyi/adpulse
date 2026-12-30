import axios from 'axios';
import type { Prisma, ScheduledReportDeliveryStatus } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { awaitProviderRequest, withProviderSignal } from '../../../lib/providerRequests';
import { commitWithLease, resolvePositiveSchedulerSetting } from '../../../lib/schedulerLock';
import { parseStoredChannels } from './deliveryChannels';
import { workspaceTransaction } from '../workspace/workspaceTransaction';
import { deliveryChannelDbToSlug, deliveryChannelSlugToDb, type DeliveryChannelSlug } from '../types';
import { zonedDateString } from '../reportContract/reportCalendar';
import { shiftDateString } from '../reportContract/reportRanges';

const abandonedAttemptMs = 5 * 60_000;

export function scheduledReportSlot(at: Date, timezone: string, cadence?: 'DAILY' | 'WEEKLY') {
  const day = zonedDateString(at, timezone);
  if (cadence !== 'WEEKLY') return `daily:${day}`;
  return `weekly:${shiftDateString(day, -new Date(`${day}T00:00:00Z`).getUTCDay())}`;
}

export class ReportDeliveryRejectedError extends Error {}
export class ReportDeliveryAmbiguousError extends Error {}

export function rejectedByProvider(error: unknown) {
  if (error instanceof ReportDeliveryAmbiguousError) return false;
  if (error instanceof ReportDeliveryRejectedError) return true;
  const status = axios.isAxiosError(error) ? error.response?.status
    : error && typeof error === 'object' && 'status' in error ? error.status : undefined;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408;
}

export async function recoverAbandonedReportDeliveries(now: Date) {
  const rows = await commitWithLease(prisma, (tx) => tx.scheduledReportDelivery.updateMany({
    where: { status: 'SENDING', updatedAt: { lte: new Date(now.getTime() - abandonedAttemptMs) } },
    data: { status: 'AMBIGUOUS', reason: 'confirmation_missing' },
  }));
  if (rows.count) logger.warn('scheduled_report_delivery_confirmation_missing', {
    stage: 'report_delivery', outcome: 'ambiguous', ambiguousDeliveryCount: rows.count,
  });
}

export async function shouldAttemptScheduledReport(
  workspaceId: string,
  slot: string,
  channels: DeliveryChannelSlug[],
  now: Date,
) {
  const rows = await prisma.scheduledReportDelivery.findMany({
    where: { workspaceId, slot, channel: { in: channels.map((channel) => deliveryChannelSlugToDb[channel]) } },
    select: { status: true, retryAt: true },
  });
  if (rows.length < new Set(channels).size) return true;
  // A prior worker may have persisted every receipt and failed before advancing the schedule.
  if (rows.length > 0 && rows.every(({ status }) => status === 'DELIVERED')) return true;
  return rows.some(({ status, retryAt }) => status === 'PENDING' || (status === 'RETRYABLE' && retryAt && retryAt <= now));
}

export type ScheduledReportRetry = { slot: string; scheduledAt: Date; channels: DeliveryChannelSlug[] };

export async function loadScheduledReportRetries(workspaceIds: string[], now: Date) {
  const cutoff = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const rows = await prisma.scheduledReportDelivery.findMany({
    where: {
      workspaceId: { in: workspaceIds },
      OR: [
        { slot: { startsWith: 'daily:' }, scheduledAt: { gte: cutoff(1) } },
        { slot: { startsWith: 'weekly:' }, scheduledAt: { gte: cutoff(7) } },
      ],
    },
    select: { workspaceId: true, slot: true, channel: true, scheduledAt: true, status: true, retryAt: true },
    orderBy: { scheduledAt: 'asc' },
  });
  const result = new Map<string, ScheduledReportRetry>();
  for (const row of rows) {
    if (result.has(row.workspaceId)) continue;
    if (row.status !== 'PENDING' && !(row.status === 'RETRYABLE' && row.retryAt && row.retryAt <= now)) continue;
    result.set(row.workspaceId, { slot: row.slot, scheduledAt: row.scheduledAt, channels: [] });
  }
  for (const row of rows) {
    const retry = result.get(row.workspaceId);
    if (retry?.slot === row.slot) retry.channels.push(deliveryChannelDbToSlug[row.channel]);
  }
  return result;
}

export async function deliverScheduledReport(
  workspaceId: string,
  slot: string,
  scheduledAt: Date,
  channels: DeliveryChannelSlug[],
  send: (channel: DeliveryChannelSlug) => Promise<boolean>,
  options: { signal?: AbortSignal; configId?: string } = {},
) {
  const { signal, configId } = options;
  const deliveredChannels: DeliveryChannelSlug[] = [];
  const requested = [...new Set(channels)];
  if (requested.length) {
    signal?.throwIfAborted();
    await commitWithLease(prisma, (tx) => tx.scheduledReportDelivery.createMany({
      data: requested.map((channel) => ({
        workspaceId, slot, scheduledAt, channel: deliveryChannelSlugToDb[channel], status: 'PENDING', attempts: 0,
      })),
      skipDuplicates: true,
    }));
  }

  for (const channel of requested) {
    signal?.throwIfAborted();
    const key = { workspaceId, slot, channel: deliveryChannelSlugToDb[channel] };
    const claimNext = async (tx: Prisma.TransactionClient) => {
      if (configId) {
        const config = await tx.reportConfig.findUnique({ where: { id: configId, workspaceId } });
        if (!config?.isEnabled || !config.dailyBriefEnabled || !parseStoredChannels(config.deliveryChannels).includes(channel)) return null;
      }
      signal?.throwIfAborted();
      const [claim] = await tx.scheduledReportDelivery.updateManyAndReturn({
        where: { ...key, OR: [{ status: 'PENDING' }, { status: 'RETRYABLE', retryAt: { lte: new Date() } }] },
        data: { status: 'SENDING', attempts: { increment: 1 }, retryAt: null, reason: null },
        select: { attempts: true },
      });
      return claim;
    };
    const claim = configId
      ? await workspaceTransaction(workspaceId, (tx) => commitWithLease(tx, claimNext))
      : await commitWithLease(prisma, claimNext);
    if (!claim) {
      const row = await prisma.scheduledReportDelivery.findUnique({ where: { workspaceId_slot_channel: key } });
      if (row?.status === 'DELIVERED') deliveredChannels.push(channel);
      continue;
    }

    const { attempts } = claim;
    let status: ScheduledReportDeliveryStatus;
    let reason: string | null = null;
    if (signal?.aborted) {
      status = 'RETRYABLE';
      reason = 'cancelled_before_send';
    } else {
      try {
        const deadline = AbortSignal.timeout(90_000);
        const sendSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
        const delivered = await withProviderSignal(sendSignal, () => awaitProviderRequest(sendSignal, () => send(channel)));
        status = delivered ? 'DELIVERED' : 'RETRYABLE';
        if (!delivered) reason = 'destination_unavailable';
      } catch (error) {
        const rejected = rejectedByProvider(error);
        status = rejected ? 'RETRYABLE' : 'AMBIGUOUS';
        reason = rejected ? 'provider_rejected' : 'confirmation_missing';
      }
    }

    // A recorded attempt must settle even if the worker has since lost its scheduler lease.
    await prisma.scheduledReportDelivery.updateMany({
      where: { ...key, attempts, status: { in: ['SENDING', 'AMBIGUOUS'] } },
      data: {
        status,
        reason,
        retryAt: status === 'RETRYABLE'
          ? new Date(Date.now() + resolvePositiveSchedulerSetting(process.env.AD_PULSE_REPORT_FAILURE_BACKOFF_MS, 15 * 60_000))
          : null,
      },
    });
    logger.info(`scheduled_report_${channel}_${status.toLowerCase()}`, { attempts });
    if (status === 'DELIVERED') {
      deliveredChannels.push(channel);
    }
  }

  return { deliveredChannels };
}
