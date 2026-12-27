// Pure conversion policy used by scheduled delivery and browser-filtered reports.
export type ConversionOutcomeCategory =
  | 'primary_business_outcome'
  | 'secondary_intent_signal'
  | 'engagement_outcome'
  | 'negative_or_noisy_action'
  | 'unclear_outcome';

export type ConversionOutcomeMode =
  | 'business_heavy'
  | 'intent_heavy'
  | 'engagement_heavy'
  | 'noisy_heavy'
  | 'mixed'
  | 'unclear';

export type ConversionQualityTier =
  | 'purchase'
  | 'paid_subscription'
  | 'trial'
  | 'lead'
  | 'signup'
  | 'audience_join'
  | 'profile_visit'
  | 'engagement'
  | 'traffic_click'
  | 'unknown';

export type ConversionStrength = 'hard' | 'medium' | 'soft' | 'diagnostic';

export interface ConversionOutcomeOverride {
  category?: ConversionOutcomeCategory;
  qualityTier?: ConversionQualityTier;
  priority?: number;
}

export interface ConversionOutcomeOptions {
  eventOverrides?: Record<string, ConversionOutcomeOverride>;
}

export interface ConversionOutcomeClassification {
  category: ConversionOutcomeCategory;
  categoryLabel: string;
  qualityTier: ConversionQualityTier;
  qualityTierLabel: string;
  strength: ConversionStrength;
  strengthLabel: string;
  priority: number;
}

export interface ConversionOutcomeInterpretation {
  totalCount: number;
  dominantCategory: ConversionOutcomeCategory | null;
  dominantShare: number;
  mode: ConversionOutcomeMode;
  primaryTrackedOutcome: {
    label: string;
    count: number;
    share: number;
    category: ConversionOutcomeCategory;
    qualityTier: ConversionQualityTier;
    qualityTierLabel: string;
    strength: ConversionStrength;
    strengthLabel: string;
  } | null;
  categoriesPresent: ConversionOutcomeCategory[];
  qualityTiersPresent: ConversionQualityTier[];
  strengthsPresent: ConversionStrength[];
  dominantQualityTier: ConversionQualityTier | null;
  dominantQualityTierLabel: string | null;
  dominantStrength: ConversionStrength | null;
  dominantStrengthLabel: string | null;
  hasPrimaryBusinessOutcomes: boolean;
  hasSofterOutcomes: boolean;
  hasEngagementOutcomes: boolean;
  hasSecondaryIntentSignals: boolean;
  hasNoisyActions: boolean;
  hasHardConversions: boolean;
  hasMediumConversions: boolean;
  hasSoftConversions: boolean;
  hasDiagnosticConversions: boolean;
}

export interface OutcomeRowInput {
  conversionKey: string;
  conversionLabel: string;
  count: number;
  metadata?: Record<string, unknown> | null;
  sourceLabel: string | null;
  conversionQualityTier?: ConversionQualityTier;
  conversionStrength?: ConversionStrength;
}

const outcomeCategoryLabels: Record<ConversionOutcomeCategory, string> = {
  primary_business_outcome: 'Primary business outcome',
  secondary_intent_signal: 'Secondary intent signal',
  engagement_outcome: 'Engagement outcome',
  negative_or_noisy_action: 'Low-signal action',
  unclear_outcome: 'Tracked outcome',
};

const outcomeCategoryPriority: Record<ConversionOutcomeCategory, number> = {
  primary_business_outcome: 4,
  secondary_intent_signal: 3,
  engagement_outcome: 2,
  negative_or_noisy_action: 1,
  unclear_outcome: 0,
};

const conversionQualityTierLabels: Record<ConversionQualityTier, string> = {
  purchase: 'Purchase',
  paid_subscription: 'Paid subscription',
  trial: 'Trial',
  lead: 'Lead',
  signup: 'Signup',
  audience_join: 'Audience join',
  profile_visit: 'Profile visit',
  engagement: 'Engagement',
  traffic_click: 'Traffic click',
  unknown: 'Unknown event',
};

const conversionStrengthLabels: Record<ConversionStrength, string> = {
  hard: 'Hard conversion',
  medium: 'Medium conversion',
  soft: 'Soft conversion',
  diagnostic: 'Diagnostic event',
};

const conversionStrengthByTier: Record<ConversionQualityTier, ConversionStrength> = {
  purchase: 'hard',
  paid_subscription: 'hard',
  trial: 'medium',
  lead: 'medium',
  signup: 'medium',
  audience_join: 'soft',
  profile_visit: 'soft',
  engagement: 'diagnostic',
  traffic_click: 'diagnostic',
  unknown: 'diagnostic',
};

const conversionQualityPriority: Record<ConversionQualityTier, number> = {
  purchase: 9,
  paid_subscription: 8,
  trial: 7,
  lead: 6,
  signup: 5,
  audience_join: 4,
  profile_visit: 3,
  engagement: 2,
  traffic_click: 1,
  unknown: 0,
};

const conversionStrengthPriority: Record<ConversionStrength, number> = {
  hard: 3,
  medium: 2,
  soft: 1,
  diagnostic: 0,
};

const qualityTierAliases: Record<string, ConversionQualityTier> = {
  purchase: 'purchase',
  purchases: 'purchase',
  order: 'purchase',
  sale: 'purchase',
  paid_subscription: 'paid_subscription',
  subscription: 'paid_subscription',
  subscribe: 'paid_subscription',
  trial: 'trial',
  lead: 'lead',
  signup: 'signup',
  sign_up: 'signup',
  registration: 'signup',
  audience_join: 'audience_join',
  join: 'audience_join',
  follower: 'audience_join',
  follow: 'audience_join',
  profile_visit: 'profile_visit',
  profile_visits: 'profile_visit',
  profile_view: 'profile_visit',
  engagement: 'engagement',
  traffic_click: 'traffic_click',
  click: 'traffic_click',
  unknown: 'unknown',
};

const qualityCategoryByTier: Record<ConversionQualityTier, ConversionOutcomeCategory> = {
  purchase: 'primary_business_outcome',
  paid_subscription: 'primary_business_outcome',
  trial: 'secondary_intent_signal',
  lead: 'secondary_intent_signal',
  signup: 'secondary_intent_signal',
  audience_join: 'engagement_outcome',
  profile_visit: 'engagement_outcome',
  engagement: 'engagement_outcome',
  traffic_click: 'negative_or_noisy_action',
  unknown: 'unclear_outcome',
};

const categoryAliases: Record<string, ConversionOutcomeCategory> = {
  business: 'primary_business_outcome',
  business_outcome: 'primary_business_outcome',
  hard_outcome: 'primary_business_outcome',
  primary: 'primary_business_outcome',
  primary_business_outcome: 'primary_business_outcome',
  primary_business: 'primary_business_outcome',
  secondary: 'secondary_intent_signal',
  secondary_intent_signal: 'secondary_intent_signal',
  intent: 'secondary_intent_signal',
  intent_signal: 'secondary_intent_signal',
  engagement: 'engagement_outcome',
  engagement_outcome: 'engagement_outcome',
  noisy: 'negative_or_noisy_action',
  low_signal: 'negative_or_noisy_action',
  negative_or_noisy_action: 'negative_or_noisy_action',
  unclear: 'unclear_outcome',
  other: 'unclear_outcome',
  tracked_outcome: 'unclear_outcome',
  unclear_outcome: 'unclear_outcome',
  unknown: 'unclear_outcome',
};

const uppercaseTerms = new Set(['api', 'crm', 'cta', 'ctr', 'cpa', 'cpc', 'cpm', 'fb', 'id', 'ios', 'mql', 'roas', 'sms', 'sql', 'url', 'utm']);

const primaryBusinessPatterns = [
  /\bpurchase\b/,
  /\border\b/,
  /\bsale\b/,
  /\bcheckout( completed?)?\b/,
  /\bcomplete registration\b/,
  /\bregistration\b/,
  /\bsign[\s_-]?up\b/,
  /\bsubscribe\b/,
  /\bsubscription\b/,
  /\btrial\b/,
  /\blead\b/,
  /\bqualified lead\b/,
  /\bcontact\b/,
  /\bdemo\b/,
  /\bbook\b/,
  /\bappointment\b/,
  /\bapply\b/,
  /\bapplication\b/,
  /\bquote\b/,
];

const secondaryIntentPatterns = [
  /\badd to cart\b/,
  /\badd payment info\b/,
  /\badd to wishlist\b/,
  /\binitiate checkout\b/,
  /\bbegin checkout\b/,
  /\bstart checkout\b/,
  /\bview content\b/,
  /\bcontent view\b/,
  /\bproduct view\b/,
  /\bdownload\b/,
  /\bstart application\b/,
  /\bsubmit application\b/,
  /\bsearch\b/,
];

const engagementPatterns = [
  /\bpost save\b/,
  /\bsave\b/,
  /\blike\b/,
  /\bcomment\b/,
  /\breaction\b/,
  /\bshare\b/,
  /\bfollow\b/,
  /\bengagement\b/,
  /\bmessage\b/,
  /\bmessaging\b/,
  /\bconversation\b/,
  /\bchat\b/,
  /\bwhatsapp\b/,
  /\bpage engagement\b/,
  /\bpost engagement\b/,
];

const noisyActionPatterns = [
  /\blanding page view\b/,
  /\bpage view\b/,
  /\blink click\b/,
  /\boutbound click\b/,
  /\bvideo view\b/,
  /\bthruplay\b/,
  /\bimpression\b/,
  /\breach\b/,
  /\bvideo play\b/,
];

const profileVisitPatterns = [
  /\bprofile visits?\b/,
  /\bprofile[_\s-]?views?\b/,
  /\binstagram profile visits?\b/,
  /\big profile visits?\b/,
];

const audienceJoinPatterns = [
  /\btelegram (join|start|subscribe|subscription)\b/,
  /\b(tg|telegram)[_\s-]?(join|start|subscribe)\b/,
  /\b(channel|group|community|audience)[_\s-]?(join|start|subscribe|member)\b/,
  /\bjoin(ed)? (channel|group|community|audience)\b/,
  /\bfollow(er|ers|s)?\b/,
];

const purchasePatterns = [
  /\bpurchase\b/,
  /\border\b/,
  /\bsale\b/,
  /\bcheckout completed?\b/,
  /\bcomplete checkout\b/,
];

const paidSubscriptionPatterns = [
  /\bpaid subscription\b/,
  /\bsubscription\b/,
  /\bsubscribe\b/,
];

const trialPatterns = [
  /\btrial\b/,
  /\bstart trial\b/,
];

const leadPatterns = [
  /\blead\b/,
  /\bqualified lead\b/,
  /\bcontact\b/,
  /\bdemo\b/,
  /\bbook\b/,
  /\bappointment\b/,
  /\bapply\b/,
  /\bapplication\b/,
  /\bquote\b/,
];

const signupPatterns = [
  /\bcomplete registration\b/,
  /\bregistration\b/,
  /\bsign[\s_-]?up\b/,
  /\bsignup\b/,
];

const trafficClickPatterns = [
  /\blink click\b/,
  /\boutbound click\b/,
  /\blanding page view\b/,
  /\bpage view\b/,
  /\btraffic\b/,
  /\bclick\b/,
  /\bview content\b/,
  /\bcontent view\b/,
  /\bproduct view\b/,
  /\bsearch\b/,
  /\bdownload\b/,
];

const diagnosticEngagementPatterns = [
  ...engagementPatterns,
  /\badd to cart\b/,
  /\badd payment info\b/,
  /\badd to wishlist\b/,
  /\binitiate checkout\b/,
  /\bbegin checkout\b/,
  /\bstart checkout\b/,
  /\bvideo view\b/,
  /\bthruplay\b/,
  /\bvideo play\b/,
];

function round(value: number, precision = 1) {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function normalizeLookupKey(value: string | null | undefined) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function normalizeCategory(value: unknown): ConversionOutcomeCategory | null {
  if (typeof value !== 'string') {
    return null;
  }

  return categoryAliases[normalizeLookupKey(value)] || null;
}

function normalizeQualityTier(value: unknown): ConversionQualityTier | null {
  if (typeof value !== 'string') {
    return null;
  }

  return qualityTierAliases[normalizeLookupKey(value)] || null;
}

function readMetadataString(metadata: Record<string, unknown> | null | undefined, key: string) {
  const value = metadata && typeof metadata[key] === 'string'
    ? String(metadata[key]).trim()
    : '';

  return value || null;
}

function looksTechnicalLabel(value: string) {
  const trimmed = value.trim();
  if (!trimmed) {
    return false;
  }

  const hasWhitespace = /\s/.test(trimmed);

  return /^urn:[^:]+:/i.test(trimmed)
    || trimmed.includes('_')
    || trimmed.includes('.')
    || (!hasWhitespace && trimmed.includes('-'))
    || (!hasWhitespace && /[a-z0-9][A-Z]/.test(trimmed))
    || (!hasWhitespace && /^[A-Z0-9-]+$/.test(trimmed));
}

function humanizeTechnicalLabel(value: string) {
  const normalized = value
    .replace(/^urn:li:[^:]+:/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/^[^a-zA-Z0-9]+/, '')
    .replace(/[._/:-]+/g, ' ')
    .trim();

  if (!normalized) {
    return value.trim();
  }

  return normalized
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => {
      const normalizedPart = /^[A-Z0-9]+$/.test(part) ? part.toLowerCase() : part;
      if (uppercaseTerms.has(normalizedPart.toLowerCase())) {
        return normalizedPart.toUpperCase();
      }

      return `${normalizedPart.charAt(0).toUpperCase()}${normalizedPart.slice(1)}`;
    })
    .join(' ');
}

export function formatOutcomeLabel(value: string | null | undefined, fallback = 'Unknown event') {
  const trimmed = value?.trim() || '';
  if (!trimmed) {
    return fallback;
  }

  return looksTechnicalLabel(trimmed)
    ? humanizeTechnicalLabel(trimmed)
    : trimmed;
}

function resolveOverride(row: OutcomeRowInput, options?: ConversionOutcomeOptions) {
  const overrides = options?.eventOverrides;
  if (!overrides) {
    return null;
  }

  const keys = [row.conversionKey, row.conversionLabel, row.sourceLabel]
    .map((value) => normalizeLookupKey(value))
    .filter(Boolean);

  for (const key of keys) {
    const override = overrides[key];
    if (override) {
      return override;
    }
  }

  return null;
}

function classifyQualityByPatterns(combinedText: string): ConversionQualityTier {
  if (profileVisitPatterns.some((pattern) => pattern.test(combinedText))) {
    return 'profile_visit';
  }

  if (audienceJoinPatterns.some((pattern) => pattern.test(combinedText))) {
    return 'audience_join';
  }

  if (purchasePatterns.some((pattern) => pattern.test(combinedText))) {
    return 'purchase';
  }

  if (trialPatterns.some((pattern) => pattern.test(combinedText))) {
    return 'trial';
  }

  if (leadPatterns.some((pattern) => pattern.test(combinedText))) {
    return 'lead';
  }

  if (signupPatterns.some((pattern) => pattern.test(combinedText))) {
    return 'signup';
  }

  if (paidSubscriptionPatterns.some((pattern) => pattern.test(combinedText))) {
    return 'paid_subscription';
  }

  if (trafficClickPatterns.some((pattern) => pattern.test(combinedText))) {
    return 'traffic_click';
  }

  if (diagnosticEngagementPatterns.some((pattern) => pattern.test(combinedText))) {
    return 'engagement';
  }

  return 'unknown';
}

function classifyByPatterns(combinedText: string): ConversionOutcomeCategory {
  if (primaryBusinessPatterns.some((pattern) => pattern.test(combinedText))) {
    return 'primary_business_outcome';
  }

  if (secondaryIntentPatterns.some((pattern) => pattern.test(combinedText))) {
    return 'secondary_intent_signal';
  }

  if (engagementPatterns.some((pattern) => pattern.test(combinedText))) {
    return 'engagement_outcome';
  }

  if (noisyActionPatterns.some((pattern) => pattern.test(combinedText))) {
    return 'negative_or_noisy_action';
  }

  return 'unclear_outcome';
}

export function classifyConversionOutcome(row: OutcomeRowInput, options?: ConversionOutcomeOptions): ConversionOutcomeClassification {
  const metadata = row.metadata || null;
  const override = resolveOverride(row, options);
  const metadataQualityTier = normalizeQualityTier(row.conversionQualityTier)
    || normalizeQualityTier(readMetadataString(metadata, 'conversionQualityTier'))
    || normalizeQualityTier(readMetadataString(metadata, 'qualityTier'));
  const metadataCategory = normalizeCategory(readMetadataString(metadata, 'outcomeCategory'));
  const overrideQualityTier = normalizeQualityTier(override?.qualityTier);
  const overrideCategory = normalizeCategory(override?.category);
  const combinedText = [
    row.conversionLabel,
    row.sourceLabel,
    row.conversionKey,
    readMetadataString(metadata, 'customEventType'),
    readMetadataString(metadata, 'rawActionType'),
    readMetadataString(metadata, 'outcomeLabel'),
  ].filter(Boolean).join(' ').toLowerCase();
  const qualityTier = metadataQualityTier
    || overrideQualityTier
    || classifyQualityByPatterns(combinedText);
  const strength = conversionStrengthByTier[qualityTier];
  const category = metadataCategory
    || overrideCategory
    || qualityCategoryByTier[qualityTier]
    || classifyByPatterns(combinedText);
  const overridePriority = typeof override?.priority === 'number' && Number.isFinite(override.priority)
    ? override.priority
    : null;

  return {
    category,
    categoryLabel: outcomeCategoryLabels[category],
    qualityTier,
    qualityTierLabel: conversionQualityTierLabels[qualityTier],
    strength,
    strengthLabel: conversionStrengthLabels[strength],
    priority: overridePriority ?? conversionQualityPriority[qualityTier],
  };
}

export function groupConversionOutcomeRows(rows: OutcomeRowInput[]): OutcomeRowInput[] {
  const grouped = new Map<string, OutcomeRowInput>();
  rows.forEach((row) => {
    const key = `${normalizeLookupKey(row.conversionLabel || row.conversionKey)}:${normalizeLookupKey(row.sourceLabel)}`;
    const current = grouped.get(key);
    if (current) {
      current.count = round(current.count + row.count, 2);
      return;
    }

    grouped.set(key, {
      conversionKey: row.conversionKey,
      conversionLabel: row.conversionLabel,
      sourceLabel: row.sourceLabel,
      metadata: row.metadata || null,
      conversionQualityTier: row.conversionQualityTier,
      conversionStrength: row.conversionStrength,
      count: row.count,
    });
  });

  return Array.from(grouped.values());
}

export function buildConversionOutcomeInterpretation(
  rows: OutcomeRowInput[],
  options?: ConversionOutcomeOptions,
): ConversionOutcomeInterpretation | null {
  const populatedRows = rows.filter((row) => row.count > 0);
  if (populatedRows.length === 0) {
    return null;
  }

  const normalizedRows = groupConversionOutcomeRows(populatedRows);
  const totalCount = round(normalizedRows.reduce((sum, row) => sum + row.count, 0), 2);
  if (totalCount <= 0) {
    return null;
  }

  const categoryCounts = new Map<ConversionOutcomeCategory, number>();
  const qualityTierCounts = new Map<ConversionQualityTier, number>();
  const strengthCounts = new Map<ConversionStrength, number>();
  const rankedRows = normalizedRows
    .map((row) => {
      const classification = classifyConversionOutcome(row, options);
      categoryCounts.set(classification.category, round((categoryCounts.get(classification.category) || 0) + row.count, 2));
      qualityTierCounts.set(classification.qualityTier, round((qualityTierCounts.get(classification.qualityTier) || 0) + row.count, 2));
      strengthCounts.set(classification.strength, round((strengthCounts.get(classification.strength) || 0) + row.count, 2));
      return {
        ...row,
        classification,
        displayLabel: formatOutcomeLabel(row.conversionLabel || row.conversionKey),
      };
    })
    .sort((left, right) => right.count - left.count || right.classification.priority - left.classification.priority || left.displayLabel.localeCompare(right.displayLabel));

  const primaryTrackedOutcome = rankedRows[0]
    ? {
        label: rankedRows[0].displayLabel,
        count: round(rankedRows[0].count, 2),
        share: round((rankedRows[0].count / totalCount) * 100, 1),
        category: rankedRows[0].classification.category,
        qualityTier: rankedRows[0].classification.qualityTier,
        qualityTierLabel: rankedRows[0].classification.qualityTierLabel,
        strength: rankedRows[0].classification.strength,
        strengthLabel: rankedRows[0].classification.strengthLabel,
      }
    : null;
  const dominantEntry = Array.from(categoryCounts.entries())
    .sort((left, right) => right[1] - left[1] || outcomeCategoryPriority[right[0]] - outcomeCategoryPriority[left[0]])[0] || null;
  const dominantQualityEntry = Array.from(qualityTierCounts.entries())
    .sort((left, right) => right[1] - left[1] || conversionQualityPriority[right[0]] - conversionQualityPriority[left[0]])[0] || null;
  const dominantStrengthEntry = Array.from(strengthCounts.entries())
    .sort((left, right) => right[1] - left[1] || conversionStrengthPriority[right[0]] - conversionStrengthPriority[left[0]])[0] || null;
  const dominantCategory = dominantEntry?.[0] || null;
  const dominantShare = dominantEntry ? round((dominantEntry[1] / totalCount) * 100, 1) : 0;
  const dominantQualityTier = dominantQualityEntry?.[0] || null;
  const dominantStrength = dominantStrengthEntry?.[0] || null;
  const categoriesPresent = Array.from(categoryCounts.entries())
    .filter(([, count]) => count > 0)
    .sort((left, right) => outcomeCategoryPriority[right[0]] - outcomeCategoryPriority[left[0]])
    .map(([category]) => category);
  const qualityTiersPresent = Array.from(qualityTierCounts.entries())
    .filter(([, count]) => count > 0)
    .sort((left, right) => conversionQualityPriority[right[0]] - conversionQualityPriority[left[0]])
    .map(([tier]) => tier);
  const strengthsPresent = Array.from(strengthCounts.entries())
    .filter(([, count]) => count > 0)
    .sort((left, right) => conversionStrengthPriority[right[0]] - conversionStrengthPriority[left[0]])
    .map(([strength]) => strength);
  const hasHardConversions = strengthCounts.has('hard');
  const hasMediumConversions = strengthCounts.has('medium');
  const hasSoftConversions = strengthCounts.has('soft');
  const hasDiagnosticConversions = strengthCounts.has('diagnostic');
  const hasPrimaryBusinessOutcomes = hasHardConversions;
  const hasSecondaryIntentSignals = hasMediumConversions;
  const hasEngagementOutcomes = hasSoftConversions || qualityTierCounts.has('engagement');
  const hasNoisyActions = hasDiagnosticConversions;
  const hasSofterOutcomes = hasMediumConversions || hasSoftConversions || hasDiagnosticConversions;
  let mode: ConversionOutcomeMode = 'unclear';

  if (dominantCategory && dominantShare >= 60) {
    mode = dominantCategory === 'primary_business_outcome'
      ? 'business_heavy'
      : dominantCategory === 'secondary_intent_signal'
        ? 'intent_heavy'
        : dominantCategory === 'engagement_outcome'
          ? 'engagement_heavy'
          : dominantCategory === 'negative_or_noisy_action'
            ? 'noisy_heavy'
            : 'unclear';
  } else if (categoriesPresent.length > 1) {
    mode = 'mixed';
  }

  return {
    totalCount,
    dominantCategory,
    dominantShare,
    mode,
    primaryTrackedOutcome,
    categoriesPresent,
    qualityTiersPresent,
    strengthsPresent,
    dominantQualityTier,
    dominantQualityTierLabel: dominantQualityTier ? conversionQualityTierLabels[dominantQualityTier] : null,
    dominantStrength,
    dominantStrengthLabel: dominantStrength ? conversionStrengthLabels[dominantStrength] : null,
    hasPrimaryBusinessOutcomes,
    hasSofterOutcomes,
    hasEngagementOutcomes,
    hasSecondaryIntentSignals,
    hasNoisyActions,
    hasHardConversions,
    hasMediumConversions,
    hasSoftConversions,
    hasDiagnosticConversions,
  };
}

function buildSummaryLine(interpretation: ConversionOutcomeInterpretation) {
  switch (interpretation.mode) {
    case 'business_heavy':
      return 'Results are driven mainly by hard conversions.';
    case 'intent_heavy':
      return 'Results are driven mainly by medium conversions such as leads, signups, or trials.';
    case 'engagement_heavy':
      return interpretation.dominantStrength === 'soft'
        ? 'Results are driven mainly by soft conversions.'
        : 'Results are driven mainly by diagnostic engagement events.';
    case 'noisy_heavy':
      return 'Results are driven mainly by diagnostic conversions, not purchase-quality outcomes.';
    case 'mixed':
      if (interpretation.hasPrimaryBusinessOutcomes && interpretation.hasSofterOutcomes) {
        return 'Tracked results mix hard conversions with medium, soft, or diagnostic signals.';
      }

      if (!interpretation.hasPrimaryBusinessOutcomes && interpretation.hasSofterOutcomes) {
        return 'Tracked results are not purchase-quality; they mix medium, soft, or diagnostic signals.';
      }

      return 'Tracked results are spread across different outcome types.';
    default:
      return 'Tracked results are not clearly classified yet, so AdPulse will not treat them as purchase-quality.';
  }
}

function buildPrimaryOutcomeLine(interpretation: ConversionOutcomeInterpretation) {
  if (!interpretation.primaryTrackedOutcome) {
    return null;
  }

  if (interpretation.mode === 'business_heavy' && interpretation.hasSofterOutcomes) {
    return `Primary tracked outcome is ${interpretation.primaryTrackedOutcome.label} (${interpretation.primaryTrackedOutcome.strengthLabel.toLowerCase()}), with softer signals also in the mix.`;
  }

  return `Primary tracked outcome is ${interpretation.primaryTrackedOutcome.label} (${interpretation.primaryTrackedOutcome.strengthLabel.toLowerCase()}).`;
}

function buildAdvisoryLine(
  interpretation: ConversionOutcomeInterpretation,
  accountInterpretation: OutcomeNarrativeContext,
) {
  switch (interpretation.mode) {
    case 'intent_heavy':
      return 'These medium conversions sit earlier than purchases, so confirm they continue through to business goals.';
    case 'engagement_heavy':
      if (interpretation.dominantStrength === 'soft') {
        return accountInterpretation.engagementSignalsCountAsSuccess
          ? 'These soft conversions match the selected primary KPI and can be read as valid success signals even when revenue lands later.'
          : 'These are soft conversions, so confirm whether they correlate with business goals before making profit-style decisions.';
      }

      return accountInterpretation.engagementSignalsCountAsSuccess
        ? 'These diagnostic engagement events match the selected primary KPI and can be read as valid success signals even when revenue lands later.'
        : 'This account is generating diagnostic engagement events; confirm whether these correlate with business goals.';
    case 'noisy_heavy':
      return 'These diagnostic events can be noisy, so do not treat them as purchase-quality conversions.';
    case 'mixed':
      return interpretation.hasPrimaryBusinessOutcomes && interpretation.hasSofterOutcomes
        ? 'Read total conversions in context because medium, soft, or diagnostic signals are also part of the mix.'
        : !interpretation.hasPrimaryBusinessOutcomes && accountInterpretation.engagementSignalsCountAsSuccess
          ? 'Read total conversions in context because non-hard conversions are carrying the volume, and that can still be valid for the selected KPI.'
          : !interpretation.hasPrimaryBusinessOutcomes
          ? 'Read total conversions in context because non-hard conversions are carrying the volume.'
          : null;
    default:
      return null;
  }
}

interface OutcomeNarrativeContext {
  engagementSignalsCountAsSuccess: boolean;
}

export function buildConversionOutcomeNarrativeLines(
  interpretation: ConversionOutcomeInterpretation | null,
  accountInterpretation: OutcomeNarrativeContext,
) {
  if (!interpretation) {
    return [] as string[];
  }


  return [
    buildSummaryLine(interpretation),
    buildPrimaryOutcomeLine(interpretation),
    buildAdvisoryLine(interpretation, accountInterpretation),
  ].filter((line): line is string => Boolean(line));
}

export function buildConversionOutcomeCardContext(
  interpretation: ConversionOutcomeInterpretation | null,
  accountInterpretation: OutcomeNarrativeContext,
) {
  if (!interpretation) {
    return null;
  }

  const primaryLine = buildPrimaryOutcomeLine(interpretation);
  const advisoryLine = buildAdvisoryLine(interpretation, accountInterpretation);
  return [primaryLine, advisoryLine].filter((line): line is string => Boolean(line)).join(' ');
}
