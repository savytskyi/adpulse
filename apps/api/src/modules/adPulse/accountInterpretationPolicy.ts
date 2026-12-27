export const funnelTypeValues = [
  'directResponse',
  'leadGenDelayedConversion',
  'audienceGrowth',
  'communityFunnel',
  'mixed',
  'messy',
  'unknown',
] as const;
export const primaryKpiValues = [
  'purchase',
  'lead',
  'signup',
  'costPerFollower',
  'messagingConversation',
  'engagement',
  'audienceGrowth',
] as const;
export const accountGoalTypeValues = ['direct_response', 'audience_growth', 'community_funnel', 'mixed', 'messy', 'unknown'] as const;
export const accountAttributionQualityValues = ['strong', 'partial', 'weak', 'none'] as const;

export type FunnelType = typeof funnelTypeValues[number];
export type PrimaryKpi = typeof primaryKpiValues[number];
export type AccountGoalType = typeof accountGoalTypeValues[number];
export type AccountAttributionQuality = typeof accountAttributionQualityValues[number];

export interface AccountInterpretationConfig {
  funnelType?: FunnelType | null;
  primaryKpi?: PrimaryKpi | null;
}

export interface ObservedAccountGoalRow {
  date?: string | null;
  platform?: string | null;
  accountId?: string | null;
  campaignId?: string | null;
  campaignName?: string | null;
  objective?: string | null;
  optimizationGoal?: string | null;
  bidStrategy?: string | null;
  spend?: number | null;
  impressions?: number | null;
  clicks?: number | null;
  conversions?: number | null;
  instagramFollows?: number | null;
  instagramProfileVisits?: number | null;
  revenue?: number | null;
  roas?: number | null;
}

export interface AccountGoalObservationOptions {
  rows?: ObservedAccountGoalRow[] | null;
  currentRange?: { start: string; end: string } | null;
  hasPaymentRecords?: boolean;
  conversionOutcomeMode?: 'business_heavy' | 'intent_heavy' | 'engagement_heavy' | 'noisy_heavy' | 'mixed' | 'unclear' | null;
  hasPrimaryBusinessOutcomes?: boolean | null;
}

export interface AccountInterpretationSummary {
  funnelType: FunnelType;
  funnelTypeLabel: string;
  primaryKpi: PrimaryKpi;
  primaryKpiLabel: string;
  narrative: string;
  detail: string;
  delayedMonetization: boolean;
  audienceBuildingMode: boolean;
  engagementSignalsCountAsSuccess: boolean;
  creativeFatigueSensitive: boolean;
  observedGoalType?: AccountGoalType;
  attributionQuality?: AccountAttributionQuality;
  primaryVisibleKpi?: string;
  classificationReasons?: string[];
}

export interface ResolvedAccountInterpretation extends AccountInterpretationSummary {
  primaryResultSingular: string;
  primaryResultPlural: string;
  costMetricLabel: string;
  usesCustomPrimaryResultLabels: boolean;
}

const defaultPrimaryKpiByFunnelType: Record<FunnelType, PrimaryKpi> = {
  directResponse: 'purchase',
  leadGenDelayedConversion: 'lead',
  audienceGrowth: 'costPerFollower',
  communityFunnel: 'messagingConversation',
  mixed: 'audienceGrowth',
  messy: 'audienceGrowth',
  unknown: 'audienceGrowth',
};

const breakEvenCompatiblePrimaryKpis: PrimaryKpi[] = ['purchase', 'signup'];

const funnelTypeLabels: Record<FunnelType, string> = {
  directResponse: 'Direct response',
  leadGenDelayedConversion: 'Lead gen / delayed conversion',
  audienceGrowth: 'Audience growth / creator / infobiz',
  communityFunnel: 'Community funnel',
  mixed: 'Mixed funnel',
  messy: 'Messy / unclear attribution',
  unknown: 'Unknown funnel',
};

const primaryKpiLabels: Record<PrimaryKpi, string> = {
  purchase: 'Purchase',
  lead: 'Lead',
  signup: 'Signup',
  costPerFollower: 'Cost per follower',
  messagingConversation: 'Messaging conversation',
  engagement: 'Engagement / audience growth',
  audienceGrowth: 'Audience growth',
};

const primaryResultLabels: Record<PrimaryKpi, {
  singular: string;
  plural: string;
  costMetricLabel: string;
  usesCustomLabels: boolean;
}> = {
  purchase: {
    singular: 'conversion',
    plural: 'conversions',
    costMetricLabel: 'CPA',
    usesCustomLabels: false,
  },
  lead: {
    singular: 'lead',
    plural: 'leads',
    costMetricLabel: 'cost per lead',
    usesCustomLabels: true,
  },
  signup: {
    singular: 'signup',
    plural: 'signups',
    costMetricLabel: 'cost per signup',
    usesCustomLabels: true,
  },
  costPerFollower: {
    singular: 'follower',
    plural: 'followers',
    costMetricLabel: 'cost per follower',
    usesCustomLabels: true,
  },
  messagingConversation: {
    singular: 'conversation',
    plural: 'conversations',
    costMetricLabel: 'cost per conversation',
    usesCustomLabels: true,
  },
  engagement: {
    singular: 'engagement result',
    plural: 'engagement results',
    costMetricLabel: 'cost per engagement result',
    usesCustomLabels: true,
  },
  audienceGrowth: {
    singular: 'audience-growth result',
    plural: 'audience-growth results',
    costMetricLabel: 'cost per audience-growth result',
    usesCustomLabels: true,
  },
};

type ObservedSpendGoal = 'direct' | 'lead' | 'audience' | 'community' | 'traffic' | 'awareness' | 'unknown';

interface CampaignHistorySignals {
  hasRevenueSignal: boolean;
  hasConversionSignal: boolean;
}

interface AccountGoalClassification {
  observedGoalType: AccountGoalType;
  attributionQuality: AccountAttributionQuality;
  primaryVisibleKpi: string;
  reasons: string[];
  funnelType: FunnelType;
  primaryKpi: PrimaryKpi;
  hasPaymentOrRevenueSignal: boolean;
}

const directOutcomePatterns = [
  /\bpurchases?\b/,
  /\border(s)?\b/,
  /\bsales?\b/,
  /\bcheckout\b/,
  /\brevenue\b/,
  /\broas\b/,
  /\bvalue\b/,
  /\bcatalog\b/,
  /\bprofit\b/,
];

const genericConversionPatterns = [/\bconversions?\b/, /\bconversion\b/];

const leadPatterns = [
  /\bleads?\b/,
  /\blead gen\b/,
  /\bforms?\b/,
  /\bsign ups?\b/,
  /\bsignups?\b/,
  /\bregistrations?\b/,
  /\bcomplete registration\b/,
  /\bdemos?\b/,
  /\bbook(ing)?\b/,
  /\bappointments?\b/,
];

const audiencePatterns = [
  /\bprofile visits?\b/,
  /\bprofile\b/,
  /\binstagram\b/,
  /\bfollowers?\b/,
  /\bfollows?\b/,
  /\baudience\b/,
  /\bcreator\b/,
];

const communityPatterns = [
  /\bcommunity\b/,
  /\btelegram\b/,
  /\btg\b/,
  /\bchannels?\b/,
  /\bdiscord\b/,
  /\bslack\b/,
  /\bmessages?\b/,
  /\bmessaging\b/,
  /\bconversations?\b/,
  /\bchat\b/,
  /\bdm\b/,
  /\bwhatsapp\b/,
];

const trafficPatterns = [
  /\btraffic\b/,
  /\blink clicks?\b/,
  /\blanding page views?\b/,
  /\boutbound clicks?\b/,
  /\bclicks?\b/,
  /\btof\b/,
  /\btop of funnel\b/,
  /\bprospecting\b/,
  /\bcold\b/,
  /\bbroad\b/,
];

const awarenessPatterns = [
  /\breach\b/,
  /\bawareness\b/,
  /\bimpressions?\b/,
  /\bbrand\b/,
  /\bvideo views?\b/,
  /\bthruplay\b/,
];

export function normalizeClassificationText(value: string | null | undefined) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesPattern(value: string, patterns: RegExp[]) {
  return patterns.some((pattern) => pattern.test(value));
}

function positive(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function campaignHistoryKey(row: ObservedAccountGoalRow) {
  return [row.platform || 'unknown', row.accountId || 'unknown', row.campaignId || row.campaignName || 'unknown'].join(':');
}

function buildCampaignHistory(rows: ObservedAccountGoalRow[]) {
  const historyByKey = new Map<string, CampaignHistorySignals>();

  rows.forEach((row) => {
    const key = campaignHistoryKey(row);
    const existing = historyByKey.get(key) || { hasRevenueSignal: false, hasConversionSignal: false };

    historyByKey.set(key, {
      hasRevenueSignal: existing.hasRevenueSignal || positive(row.revenue) || positive(row.roas),
      hasConversionSignal: existing.hasConversionSignal || positive(row.conversions),
    });
  });

  return historyByKey;
}

function filterVisibleRows(rows: ObservedAccountGoalRow[], currentRange?: AccountGoalObservationOptions['currentRange']) {
  if (!currentRange) {
    return rows;
  }

  return rows.filter((row) => !row.date || (row.date >= currentRange.start && row.date <= currentRange.end));
}

function rowWeight(row: ObservedAccountGoalRow) {
  if (positive(row.spend)) {
    return row.spend as number;
  }

  if (positive(row.clicks) || positive(row.impressions) || positive(row.conversions) || positive(row.instagramFollows) || positive(row.instagramProfileVisits)) {
    return 1;
  }

  return 0;
}

export type CampaignGoalEvidence = {
  explicitText: string;
  campaignName: string | null | undefined;
  hasRevenueSignal: boolean;
  hasConversionSignal: boolean;
  hasAudienceMetric: boolean;
};

export function classifyCampaignGoal(input: CampaignGoalEvidence): ObservedSpendGoal {
  const { hasRevenueSignal, hasConversionSignal, hasAudienceMetric } = input;
  const explicitText = normalizeClassificationText(input.explicitText);
  const namedText = normalizeClassificationText(input.campaignName);
  const combinedText = [explicitText, namedText].filter(Boolean).join(' ');

  const directScore = (matchesPattern(explicitText, directOutcomePatterns) ? 4 : 0)
    + (matchesPattern(namedText, directOutcomePatterns) ? 2 : 0)
    + (hasRevenueSignal ? 3 : 0)
    + (matchesPattern(explicitText, genericConversionPatterns) && hasRevenueSignal ? 2 : 0)
    + (matchesPattern(explicitText, genericConversionPatterns) && !hasRevenueSignal ? 1 : 0);
  const leadScore = (matchesPattern(explicitText, leadPatterns) ? 4 : 0)
    + (matchesPattern(namedText, leadPatterns) ? 2 : 0)
    + (hasConversionSignal && matchesPattern(combinedText, leadPatterns) ? 1 : 0);
  const audienceScore = (matchesPattern(explicitText, audiencePatterns) ? 4 : 0)
    + (matchesPattern(namedText, audiencePatterns) ? 2 : 0)
    + (hasAudienceMetric ? 3 : 0);
  const communityScore = (matchesPattern(explicitText, communityPatterns) ? 4 : 0)
    + (matchesPattern(namedText, communityPatterns) ? 2 : 0);
  const trafficScore = (matchesPattern(explicitText, trafficPatterns) ? 4 : 0)
    + (matchesPattern(namedText, trafficPatterns) ? 2 : 0);
  const awarenessScore = (matchesPattern(explicitText, awarenessPatterns) ? 4 : 0)
    + (matchesPattern(namedText, awarenessPatterns) ? 2 : 0);
  const [goal, score] = ([
    ['direct', directScore],
    ['lead', leadScore],
    ['audience', audienceScore],
    ['community', communityScore],
    ['traffic', trafficScore],
    ['awareness', awarenessScore],
  ] as Array<[ObservedSpendGoal, number]>).sort((left, right) => right[1] - left[1])[0];

  return score > 0 ? goal : 'unknown';
}

function share(value: number, total: number) {
  return total > 0 ? value / total : 0;
}

function strongestVisibleKpi(input: {
  observedGoalType: AccountGoalType;
  profileVisits: number;
  follows: number;
  clicks: number;
}) {
  if (input.observedGoalType === 'direct_response') {
    return 'purchase / revenue efficiency';
  }

  if (input.observedGoalType === 'community_funnel') {
    return 'messages / community growth';
  }

  if (input.profileVisits > 0) {
    return 'profile visits / audience efficiency';
  }

  if (input.follows > 0) {
    return 'followers / audience efficiency';
  }

  if (input.clicks > 0 && (input.observedGoalType === 'audience_growth' || input.observedGoalType === 'mixed')) {
    return 'clicks / audience efficiency';
  }

  if (input.observedGoalType === 'mixed') {
    return 'mixed traffic and business signals';
  }

  if (input.observedGoalType === 'messy') {
    return 'campaign mix and attribution quality';
  }

  return 'visible campaign efficiency';
}

function deriveInterpretationConfigFromObservedGoal(
  observedGoalType: AccountGoalType,
  configuredInterpretation: ResolvedAccountInterpretation,
  signals: { profileVisits: number; follows: number; communityShare: number },
): { funnelType: FunnelType; primaryKpi: PrimaryKpi } {
  if (observedGoalType === 'direct_response') {
    return {
      funnelType: 'directResponse',
      primaryKpi: configuredInterpretation.primaryKpi === 'lead' || configuredInterpretation.primaryKpi === 'signup'
        ? configuredInterpretation.primaryKpi
        : 'purchase',
    };
  }

  if (observedGoalType === 'community_funnel') {
    return { funnelType: 'communityFunnel', primaryKpi: 'messagingConversation' };
  }

  if (observedGoalType === 'mixed') {
    return { funnelType: 'mixed', primaryKpi: signals.communityShare >= 0.35 ? 'messagingConversation' : 'audienceGrowth' };
  }

  if (observedGoalType === 'messy') {
    return { funnelType: 'messy', primaryKpi: signals.profileVisits > 0 || signals.follows > 0 ? 'audienceGrowth' : 'engagement' };
  }

  if (observedGoalType === 'unknown') {
    return { funnelType: 'unknown', primaryKpi: configuredInterpretation.primaryKpi };
  }

  return {
    funnelType: 'audienceGrowth',
    primaryKpi: ['costPerFollower', 'audienceGrowth', 'engagement', 'messagingConversation'].includes(configuredInterpretation.primaryKpi)
      ? configuredInterpretation.primaryKpi
      : signals.follows > 0 && signals.profileVisits === 0 ? 'costPerFollower' : 'audienceGrowth',
  };
}

function classifyObservedAccountGoal(
  configuredInterpretation: ResolvedAccountInterpretation,
  options: AccountGoalObservationOptions | null | undefined,
  classifyGoal: typeof classifyCampaignGoal,
): AccountGoalClassification | null {
  const allRows = options?.rows || [];
  const visibleRows = filterVisibleRows(allRows, options?.currentRange || null);
  const historyByKey = buildCampaignHistory(allRows);
  const spendByGoal: Record<ObservedSpendGoal, number> = {
    direct: 0,
    lead: 0,
    audience: 0,
    community: 0,
    traffic: 0,
    awareness: 0,
    unknown: 0,
  };
  let totalWeight = 0;
  let revenueCoverageWeight = 0;
  let totalRevenue = 0;
  let profileVisits = 0;
  let follows = 0;
  let clicks = 0;

  visibleRows.forEach((row) => {
    const weight = rowWeight(row);
    if (weight <= 0) {
      return;
    }

    const history = historyByKey.get(campaignHistoryKey(row));
    const hasRevenueSignal = positive(row.revenue) || positive(row.roas) || Boolean(history?.hasRevenueSignal);
    const goal = classifyGoal({
      explicitText: [row.objective, row.optimizationGoal, row.bidStrategy].filter(Boolean).join(' '),
      campaignName: row.campaignName,
      hasRevenueSignal,
      hasConversionSignal: positive(row.conversions) || Boolean(history?.hasConversionSignal),
      hasAudienceMetric: positive(row.instagramFollows) || positive(row.instagramProfileVisits),
    });

    spendByGoal[goal] += weight;
    totalWeight += weight;
    if (hasRevenueSignal) {
      revenueCoverageWeight += weight;
    }
    if (positive(row.revenue)) {
      totalRevenue += row.revenue as number;
    }
    profileVisits += Math.max(0, row.instagramProfileVisits || 0);
    follows += Math.max(0, row.instagramFollows || 0);
    clicks += Math.max(0, row.clicks || 0);
  });

  if (totalWeight <= 0) {
    return null;
  }

  const directShare = share(spendByGoal.direct, totalWeight);
  const leadShare = share(spendByGoal.lead, totalWeight);
  const audienceShare = share(spendByGoal.audience, totalWeight);
  const communityShare = share(spendByGoal.community, totalWeight);
  const trafficShare = share(spendByGoal.traffic, totalWeight);
  const awarenessShare = share(spendByGoal.awareness, totalWeight);
  const unknownShare = share(spendByGoal.unknown, totalWeight);
  const acquisitionShare = audienceShare + trafficShare;
  const softShare = acquisitionShare + communityShare + awarenessShare;
  const businessShare = directShare + leadShare;
  const revenueCoverageShare = share(revenueCoverageWeight, totalWeight);
  const hasPaymentOrRevenueSignal = Boolean(options?.hasPaymentRecords) || totalRevenue > 0 || revenueCoverageShare > 0;
  const outcomeMode = options?.conversionOutcomeMode || null;
  const outcomeSuggestsWeakBusinessAttribution = outcomeMode === 'engagement_heavy'
    || outcomeMode === 'noisy_heavy'
    || (outcomeMode === 'mixed' && options?.hasPrimaryBusinessOutcomes === false);
  const purchaseNeedsRevenueAttribution = configuredInterpretation.primaryKpi === 'purchase';
  const purchaseAttributionWeak = purchaseNeedsRevenueAttribution
    && (revenueCoverageShare < 0.4 || softShare >= 0.5 || outcomeSuggestsWeakBusinessAttribution);
  let attributionQuality: AccountAttributionQuality = 'none';

  if (purchaseNeedsRevenueAttribution) {
    if (!purchaseAttributionWeak && directShare >= 0.6 && revenueCoverageShare >= 0.6 && totalRevenue > 0) {
      attributionQuality = 'strong';
    } else if (!purchaseAttributionWeak && directShare >= 0.45 && revenueCoverageShare >= 0.4) {
      attributionQuality = 'partial';
    } else if (hasPaymentOrRevenueSignal || softShare >= 0.5 || directShare > 0) {
      attributionQuality = 'weak';
    }
  } else if (businessShare >= 0.5) {
    attributionQuality = revenueCoverageShare >= 0.4 || visibleRows.some((row) => positive(row.conversions)) ? 'partial' : 'weak';
  } else if (softShare >= 0.5) {
    attributionQuality = hasPaymentOrRevenueSignal ? 'weak' : 'none';
  }

  let observedGoalType: AccountGoalType = 'unknown';
  const reasons: string[] = [];

  if (communityShare >= 0.5) {
    observedGoalType = businessShare >= 0.25 ? 'mixed' : 'community_funnel';
    reasons.push('Community or messaging campaigns hold the largest spend share.');
  } else if (acquisitionShare >= 0.5 || softShare >= 0.6) {
    observedGoalType = businessShare >= 0.25 ? 'mixed' : 'audience_growth';
    reasons.push('Traffic, profile, or audience campaigns hold the majority of spend.');
  } else if (businessShare >= 0.5) {
    if (purchaseNeedsRevenueAttribution && purchaseAttributionWeak) {
      observedGoalType = softShare >= 0.25 ? 'mixed' : 'messy';
      reasons.push('Business-objective spend is visible, but campaign-level revenue attribution is weak.');
    } else {
      observedGoalType = 'direct_response';
      reasons.push('Most spend is attached to business-outcome campaigns with usable attribution.');
    }
  } else if (businessShare >= 0.25 && softShare >= 0.25) {
    observedGoalType = 'mixed';
    reasons.push('Spend is split between business-outcome and audience or traffic campaigns.');
  } else if (unknownShare >= 0.5) {
    if (configuredInterpretation.funnelType === 'directResponse' && softShare === 0 && businessShare === 0) {
      observedGoalType = 'direct_response';
      attributionQuality = purchaseNeedsRevenueAttribution ? 'partial' : attributionQuality;
      reasons.push('No stronger campaign-goal signals override the configured direct-response goal.');
    } else {
      observedGoalType = 'unknown';
      reasons.push('Visible campaign goals are not clear enough to classify confidently.');
    }
  } else if (configuredInterpretation.funnelType === 'audienceGrowth') {
    observedGoalType = 'audience_growth';
    reasons.push('Configured audience-growth goal matches the softer visible signals.');
  } else {
    observedGoalType = 'unknown';
    reasons.push('Visible campaign goals are not clear enough to classify confidently.');
  }

  if (purchaseNeedsRevenueAttribution && observedGoalType === 'direct_response' && purchaseAttributionWeak) {
    observedGoalType = softShare >= 0.25 ? 'mixed' : 'messy';
  }

  if (purchaseNeedsRevenueAttribution && attributionQuality === 'weak') {
    reasons.push('Campaign-level purchase or revenue attribution is weak.');
  }

  const primaryVisibleKpi = strongestVisibleKpi({ observedGoalType, profileVisits, follows, clicks });
  const derived = deriveInterpretationConfigFromObservedGoal(observedGoalType, configuredInterpretation, {
    profileVisits,
    follows,
    communityShare,
  });

  return {
    observedGoalType,
    attributionQuality,
    primaryVisibleKpi,
    reasons: Array.from(new Set(reasons)),
    funnelType: derived.funnelType,
    primaryKpi: derived.primaryKpi,
    hasPaymentOrRevenueSignal,
  };
}

function isFunnelType(value: unknown): value is FunnelType {
  return typeof value === 'string' && funnelTypeValues.includes(value as FunnelType);
}

function isPrimaryKpi(value: unknown): value is PrimaryKpi {
  return typeof value === 'string' && primaryKpiValues.includes(value as PrimaryKpi);
}

function buildNarrative(funnelType: FunnelType, primaryKpiLabel: string) {
  if (funnelType === 'leadGenDelayedConversion') {
    return {
      narrative: 'This account is optimized for delayed conversion, not immediate purchases.',
      detail: `Primary KPI is ${primaryKpiLabel.toLowerCase()}. Follow-up, nurture, and offline sales steps can land after the ad click.`,
    };
  }

  if (funnelType === 'audienceGrowth') {
    return {
      narrative: 'This account is optimized for audience growth, not immediate sales.',
      detail: `Primary KPI is ${primaryKpiLabel.toLowerCase()}. Results are driven by low-cost audience building with delayed monetization, and this funnel depends on repeated touchpoints over time.`,
    };
  }

  if (funnelType === 'communityFunnel') {
    return {
      narrative: 'This account is currently behaving like a community funnel.',
      detail: `Primary visible KPI: ${primaryKpiLabel.toLowerCase()}. Monetization can lag behind community touchpoints, so campaign-level revenue needs separate confirmation.`,
    };
  }

  if (funnelType === 'mixed') {
    return {
      narrative: 'This account is currently behaving like a mixed funnel.',
      detail: `Primary visible KPI: ${primaryKpiLabel.toLowerCase()}. Spend is split across business and audience or traffic goals, so avoid reading one metric as the whole account goal.`,
    };
  }

  if (funnelType === 'messy') {
    return {
      narrative: 'This account has messy campaign-goal signals.',
      detail: `Primary visible KPI: ${primaryKpiLabel.toLowerCase()}. Campaign-level revenue attribution is weak, so do not treat ROAS as the primary read yet.`,
    };
  }

  if (funnelType === 'unknown') {
    return {
      narrative: 'This account goal is unclear from the visible campaign data.',
      detail: `Primary visible KPI: ${primaryKpiLabel.toLowerCase()}. Confirm campaign goals and attribution before making a purchase-first read.`,
    };
  }

  return {
    narrative: 'This account is optimized for direct response.',
    detail: `Primary KPI is ${primaryKpiLabel.toLowerCase()}.`,
  };
}

function buildObservedNarrative(classification: AccountGoalClassification, primaryKpiLabel: string) {
  const weakRevenueDetail = classification.attributionQuality === 'weak'
    ? classification.hasPaymentOrRevenueSignal
      ? ' Payments exist, but campaign-level revenue attribution is weak.'
      : ' Campaign-level revenue attribution is weak.'
    : '';

  switch (classification.observedGoalType) {
    case 'direct_response':
      return {
        narrative: 'This account is currently behaving like a direct-response funnel.',
        detail: `Primary visible KPI: ${classification.primaryVisibleKpi}.`,
      };
    case 'audience_growth':
      return {
        narrative: 'This account is currently behaving like an audience-growth funnel.',
        detail: `Primary visible KPI: ${classification.primaryVisibleKpi}.${weakRevenueDetail}`,
      };
    case 'community_funnel':
      return {
        narrative: 'This account is currently behaving like a community funnel.',
        detail: `Primary visible KPI: ${classification.primaryVisibleKpi}.${weakRevenueDetail}`,
      };
    case 'mixed':
      return {
        narrative: 'This account is currently behaving like a mixed funnel.',
        detail: `Primary visible KPI: ${classification.primaryVisibleKpi}.${weakRevenueDetail}`,
      };
    case 'messy':
      return {
        narrative: 'This account has messy campaign-goal signals.',
        detail: `${classification.hasPaymentOrRevenueSignal ? 'Payments exist, but campaign-level revenue attribution is weak.' : 'Campaign-level revenue attribution is weak.'} Primary visible KPI: ${classification.primaryVisibleKpi}.`,
      };
    default:
      return {
        narrative: 'This account goal is unclear from the visible campaign data.',
        detail: `Primary visible KPI: ${classification.primaryVisibleKpi || primaryKpiLabel.toLowerCase()}.`,
      };
  }
}

export function resolveAccountInterpretation(
  input?: { funnelType?: unknown; primaryKpi?: unknown; narrative?: unknown; detail?: unknown; observedGoalType?: unknown; attributionQuality?: unknown; primaryVisibleKpi?: unknown; classificationReasons?: unknown } | null,
): ResolvedAccountInterpretation {
  const funnelType = isFunnelType(input?.funnelType)
    ? input.funnelType
    : 'directResponse';
  const primaryKpi = isPrimaryKpi(input?.primaryKpi)
    ? input.primaryKpi
    : defaultPrimaryKpiByFunnelType[funnelType];
  const primaryKpiLabel = primaryKpiLabels[primaryKpi];
  const narrative = buildNarrative(funnelType, primaryKpiLabel);
  const resultLabels = primaryResultLabels[primaryKpi];
  const existingNarrative = typeof input?.narrative === 'string' ? input.narrative : null;
  const existingDetail = typeof input?.detail === 'string' ? input.detail : null;
  const observedGoalType = typeof input?.observedGoalType === 'string' && accountGoalTypeValues.includes(input.observedGoalType as AccountGoalType)
    ? input.observedGoalType as AccountGoalType
    : undefined;
  const attributionQuality = typeof input?.attributionQuality === 'string' && accountAttributionQualityValues.includes(input.attributionQuality as AccountAttributionQuality)
    ? input.attributionQuality as AccountAttributionQuality
    : undefined;
  const classificationReasons = Array.isArray(input?.classificationReasons)
    ? input.classificationReasons.filter((reason): reason is string => typeof reason === 'string' && reason.length > 0)
    : undefined;
  const audienceBuildingMode = funnelType === 'audienceGrowth' || funnelType === 'communityFunnel';
  const engagementSignalsCountAsSuccess = funnelType === 'audienceGrowth'
    || funnelType === 'communityFunnel'
    || ['costPerFollower', 'messagingConversation', 'engagement', 'audienceGrowth'].includes(primaryKpi);

  return {
    funnelType,
    funnelTypeLabel: funnelTypeLabels[funnelType],
    primaryKpi,
    primaryKpiLabel,
    narrative: existingNarrative || narrative.narrative,
    detail: existingDetail || narrative.detail,
    delayedMonetization: funnelType !== 'directResponse',
    audienceBuildingMode,
    engagementSignalsCountAsSuccess,
    creativeFatigueSensitive: audienceBuildingMode || funnelType === 'mixed' || funnelType === 'messy' || engagementSignalsCountAsSuccess,
    primaryResultSingular: resultLabels.singular,
    primaryResultPlural: resultLabels.plural,
    costMetricLabel: resultLabels.costMetricLabel,
    usesCustomPrimaryResultLabels: resultLabels.usesCustomLabels,
    ...(observedGoalType ? { observedGoalType } : {}),
    ...(attributionQuality ? { attributionQuality } : {}),
    ...(typeof input?.primaryVisibleKpi === 'string' && input.primaryVisibleKpi ? { primaryVisibleKpi: input.primaryVisibleKpi } : {}),
    ...(classificationReasons && classificationReasons.length > 0 ? { classificationReasons } : {}),
  };
}

export function resolveObservedAccountInterpretation(
  input?: AccountInterpretationConfig | AccountInterpretationSummary | ResolvedAccountInterpretation | null,
  observation?: AccountGoalObservationOptions | null,
  classifyGoal = classifyCampaignGoal,
): ResolvedAccountInterpretation {
  if (input && 'observedGoalType' in input && input.observedGoalType) {
    return resolveAccountInterpretation(input);
  }

  const configuredInterpretation = resolveAccountInterpretation(input || undefined);
  const classification = classifyObservedAccountGoal(configuredInterpretation, observation, classifyGoal);

  if (!classification) {
    return configuredInterpretation;
  }

  const primaryKpiLabel = primaryKpiLabels[classification.primaryKpi];
  const narrative = buildObservedNarrative(classification, primaryKpiLabel);

  return resolveAccountInterpretation({
    funnelType: classification.funnelType,
    primaryKpi: classification.primaryKpi,
    narrative: narrative.narrative,
    detail: narrative.detail,
    observedGoalType: classification.observedGoalType,
    attributionQuality: classification.attributionQuality,
    primaryVisibleKpi: classification.primaryVisibleKpi,
    classificationReasons: classification.reasons,
  });
}

export function supportsBreakEvenFraming(
  interpretation: Pick<AccountInterpretationSummary, 'funnelType' | 'primaryKpi'>,
  metrics?: { revenue?: number | null; roas?: number | null } | null,
): boolean {
  const hasAttributedRevenue = metrics?.revenue !== null && metrics?.revenue !== undefined
    || metrics?.roas !== null && metrics?.roas !== undefined;

  return interpretation.funnelType === 'directResponse'
    && breakEvenCompatiblePrimaryKpis.includes(interpretation.primaryKpi)
    && hasAttributedRevenue;
}

export function formatPrimaryResultCount(
  interpretation: ResolvedAccountInterpretation,
  count: number | null,
  formattedCount: string,
): string {
  const label = count === 1 ? interpretation.primaryResultSingular : interpretation.primaryResultPlural;
  return `${formattedCount} ${label}`;
}
