import type { AttributionEventMetricInput } from './attributionMatchingService';
import type {
  MobileAttributionCampaignRow,
  MobileAttributionInsightItem,
  MobileAttributionTimelinePoint,
} from './types';

function round(value: number, precision = 2) {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function formatMoney(value: number, currency: string) {
  return new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(value);
}

function buildLowQualityTrafficInsight(campaigns: MobileAttributionCampaignRow[], currency: string): MobileAttributionInsightItem | null {
  const candidate = campaigns
    .filter((campaign) => campaign.installs >= 10 && campaign.cpi !== null && campaign.installToPurchaseRate !== null)
    .filter((campaign) => (campaign.installToPurchaseRate || 0) <= 0.05)
    .sort((left, right) => right.installs - left.installs || (left.cpi || 0) - (right.cpi || 0))[0];

  if (!candidate) {
    return null;
  }

  return {
    type: 'low_quality_traffic',
    tone: 'warning',
    title: 'Cheap installs are not converting',
    description: `${candidate.campaignName || candidate.mediaSource || 'This traffic source'} is generating installs at ${formatMoney(candidate.cpi || 0, currency)}, but only ${(candidate.installToPurchaseRate || 0) * 100}% of installers are purchasing.`,
    evidence: {
      campaignId: candidate.campaignId,
      campaignName: candidate.campaignName,
      installs: candidate.installs,
      cpi: candidate.cpi,
      installToPurchaseRate: candidate.installToPurchaseRate,
    },
  };
}

function buildScaleCandidateInsight(campaigns: MobileAttributionCampaignRow[], currency: string): MobileAttributionInsightItem | null {
  const candidate = campaigns
    .filter((campaign) => campaign.roas !== null && campaign.roas >= 1.5 && campaign.matchedSpend >= 20)
    .sort((left, right) => (right.roas || 0) - (left.roas || 0) || right.revenue - left.revenue)[0];

  if (!candidate) {
    return null;
  }

  return {
    type: 'scale_candidate',
    tone: 'positive',
    title: 'A campaign looks ready to scale',
    description: `${candidate.campaignName || candidate.mediaSource || 'This campaign'} produced ${formatMoney(candidate.revenue, currency)} on ${formatMoney(candidate.matchedSpend, currency)} of matched spend, which is ${candidate.roas}x ROAS.`,
    evidence: {
      campaignId: candidate.campaignId,
      campaignName: candidate.campaignName,
      matchedSpend: candidate.matchedSpend,
      revenue: candidate.revenue,
      roas: candidate.roas,
    },
  };
}

function buildDelayedConversionInsight(events: AttributionEventMetricInput[]): MobileAttributionInsightItem | null {
  const installsByIdentity = new Map<string, Date[]>();
  const lagsInDays: number[] = [];

  events
    .filter((event) => event.identityKey)
    .sort((left, right) => left.occurredAt.getTime() - right.occurredAt.getTime())
    .forEach((event) => {
      const identityKey = event.identityKey as string;
      const installs = installsByIdentity.get(identityKey) || [];

      if (event.eventType === 'install') {
        installs.push(event.occurredAt);
        installsByIdentity.set(identityKey, installs);
        return;
      }

      if (event.eventType !== 'purchase' && event.eventType !== 'subscribe') {
        return;
      }

      const install = installs.filter((value) => value.getTime() <= event.occurredAt.getTime()).slice(-1)[0];
      if (!install) {
        return;
      }

      lagsInDays.push((event.occurredAt.getTime() - install.getTime()) / 86400000);
    });

  if (lagsInDays.length < 3) {
    return null;
  }

  const averageLag = round(lagsInDays.reduce((total, value) => total + value, 0) / lagsInDays.length, 1);
  if (averageLag < 2) {
    return null;
  }

  return {
    type: 'delayed_conversions',
    tone: 'neutral',
    title: 'Conversions are landing with a delay',
    description: `Matched install-to-purchase journeys are converting after an average of ${averageLag} days, which points to a longer multi-touch funnel.`,
    evidence: {
      matchedJourneys: lagsInDays.length,
      averageLagDays: averageLag,
    },
  };
}

function buildOrganicBrandLiftInsight(
  timeline: MobileAttributionTimelinePoint[],
  events: AttributionEventMetricInput[],
): MobileAttributionInsightItem | null {
  const organicInstallsByDate = new Map<string, number>();
  events.forEach((event) => {
    if (event.eventType !== 'install') {
      return;
    }

    if ((event.mediaSource || '').toLowerCase() !== 'organic') {
      return;
    }

    const date = event.occurredAt.toISOString().slice(0, 10);
    organicInstallsByDate.set(date, (organicInstallsByDate.get(date) || 0) + 1);
  });

  if (organicInstallsByDate.size < 2) {
    return null;
  }

  const baseline = round(Array.from(organicInstallsByDate.values()).reduce((total, value) => total + value, 0) / organicInstallsByDate.size, 1);
  const candidate = timeline.find((point, index) => {
    if (point.spend <= 0) {
      return false;
    }

    const nextPoint = timeline[index + 1];
    if (!nextPoint) {
      return false;
    }

    const nextOrganicInstalls = organicInstallsByDate.get(nextPoint.date) || 0;
    return nextOrganicInstalls >= Math.max(5, baseline * 1.5);
  });

  if (!candidate) {
    return null;
  }

  const nextPoint = timeline[timeline.findIndex((point) => point.date === candidate.date) + 1];
  const nextOrganicInstalls = nextPoint ? organicInstallsByDate.get(nextPoint.date) || 0 : 0;

  if (!nextPoint) {
    return null;
  }

  return {
    type: 'organic_brand_lift',
    tone: 'positive',
    title: 'Paid activity may be lifting organic installs',
    description: `Organic installs climbed to ${nextOrganicInstalls} the day after paid spend was active, versus a ${baseline} install baseline.`,
    evidence: {
      paidDate: candidate.date,
      organicSpikeDate: nextPoint.date,
      organicInstalls: nextOrganicInstalls,
      baselineOrganicInstalls: baseline,
    },
  };
}

export class AttributionInsightsService {
  buildInsights(input: {
    currency: string;
    campaigns: MobileAttributionCampaignRow[];
    timeline: MobileAttributionTimelinePoint[];
    events: AttributionEventMetricInput[];
  }): MobileAttributionInsightItem[] {
    return [
      buildLowQualityTrafficInsight(input.campaigns, input.currency),
      buildScaleCandidateInsight(input.campaigns, input.currency),
      buildDelayedConversionInsight(input.events),
      buildOrganicBrandLiftInsight(input.timeline, input.events),
    ].filter((insight): insight is MobileAttributionInsightItem => Boolean(insight));
  }
}
