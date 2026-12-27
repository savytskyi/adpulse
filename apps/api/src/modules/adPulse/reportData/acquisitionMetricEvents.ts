import { normalizePlatformAccountId } from '../adMetrics/accountIds';
import type { AdPulseEventWriteInput } from '../events/eventStoreService';
import type { CampaignReportTimelinePoint } from '../types';

function toUtcDay(date: string) {
  return new Date(`${date}T00:00:00.000Z`);
}

function buildCampaignEntityKey(input: { campaignId: string; campaignName: string }) {
  const normalizedCampaignId = input.campaignId.trim();
  if (normalizedCampaignId) {
    return normalizedCampaignId;
  }

  const normalizedCampaignName = input.campaignName
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return normalizedCampaignName || 'unknown-campaign';
}

export function buildDailyAcquisitionMetricEvents(input: {
  userId: string;
  workspaceId: string;
  sourceCurrency: string;
  points: CampaignReportTimelinePoint[];
}): AdPulseEventWriteInput[] {
  return input.points.flatMap((point) => point.rows.map((row) => {
    const normalizedAccountId = normalizePlatformAccountId(row.platform, row.accountId);
    const campaignEntityKey = buildCampaignEntityKey({
      campaignId: row.campaignId,
      campaignName: row.campaignName,
    });

    return {
      userId: input.userId,
      workspaceId: input.workspaceId,
      type: 'ad_metrics_daily',
      domain: 'acquisition',
      sourceApp: 'express',
      sourcePlatform: row.platform,
      externalSourceId: row.campaignId || null,
      occurredAt: toUtcDay(point.date),
      dedupeKey: [
        'ad-metrics-daily',
        input.userId,
        input.workspaceId,
        row.platform,
        normalizedAccountId,
        campaignEntityKey,
        point.date,
      ].join(':'),
      metadata: {
        eventVersion: 1,
        date: point.date,
        sourceCurrency: input.sourceCurrency,
        entity: {
          platform: row.platform,
          accountId: normalizedAccountId,
          accountName: row.accountName,
          campaignId: row.campaignId || null,
          campaignName: row.campaignName,
          status: row.status,
        },
        metrics: {
          spend: row.spend,
          impressions: row.impressions,
          clicks: row.clicks,
          ctr: row.ctr,
          cpc: row.cpc,
          cpm: row.cpm,
          conversions: row.conversions,
          cpa: row.cpa,
          instagramFollows: row.instagramFollows,
          costPerInstagramFollow: row.costPerInstagramFollow,
          instagramProfileVisits: row.instagramProfileVisits ?? null,
          costPerInstagramProfileVisit: row.costPerInstagramProfileVisit ?? null,
          revenue: row.revenue,
          roas: row.roas,
        },
      },
      rawPayload: row.rawPayload || null,
    } satisfies AdPulseEventWriteInput;
  }));
}
