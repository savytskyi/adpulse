import type { CampaignRow, ConversionBreakdownSummary } from './types';
import type {
  AccountInterpretationConfig,
  AccountInterpretationSummary,
} from './accountInterpretation';
import { resolveAccountInterpretation } from './accountInterpretation';

import { getCampaignSelectionId } from './reportCampaignIdentity';
import {
  buildConversionOutcomeInterpretation,
  buildConversionOutcomeCardContext as formatCardContext,
  buildConversionOutcomeNarrativeLines as formatNarrativeLines,
  type ConversionOutcomeInterpretation,
  groupConversionOutcomeRows,
  type ConversionQualityTier,
  type ConversionStrength,
} from '../../../api/src/modules/adPulse/conversionOutcomePolicy';

export {
  buildConversionOutcomeInterpretation,
  classifyConversionOutcome,
  formatOutcomeLabel,
  type ConversionOutcomeCategory,
  type ConversionOutcomeClassification,
  type ConversionOutcomeInterpretation,
  type ConversionOutcomeMode,
  type ConversionOutcomeOptions,
  type ConversionOutcomeOverride,
  type ConversionQualityTier,
  type ConversionStrength,
} from '../../../api/src/modules/adPulse/conversionOutcomePolicy';

const businessGoalPrimaryKpis = new Set(['purchase', 'lead', 'signup']);

export function interpretVisibleCampaignOutcomes(
  summary: ConversionBreakdownSummary | null | undefined,
  campaignRows: CampaignRow[],
) {
  if (!summary) {
    return null;
  }

  const visibleCampaignIds = new Set(campaignRows.map(getCampaignSelectionId));
  // Historical browser reports group the visible rows before dropping nonpositive totals.
  const visibleRows = summary.rows.filter((row) => visibleCampaignIds.has(getCampaignSelectionId(row)));
  return buildConversionOutcomeInterpretation(groupConversionOutcomeRows(visibleRows));
}

function hasPositiveAttributedRevenue(metrics?: { revenue?: number | null; roas?: number | null } | null) {
  return (typeof metrics?.revenue === 'number' && metrics.revenue > 0)
    || (typeof metrics?.roas === 'number' && metrics.roas > 0);
}

export function buildAccountModeMismatchNote(
  interpretation: ConversionOutcomeInterpretation | null,
  accountInterpretationInput?: AccountInterpretationConfig | AccountInterpretationSummary | null,
  metrics?: { revenue?: number | null; roas?: number | null } | null,
) {
  if (!interpretation || !accountInterpretationInput) {
    return null;
  }

  const accountInterpretation = resolveAccountInterpretation(accountInterpretationInput || undefined);

  if (accountInterpretation.engagementSignalsCountAsSuccess) {
    return null;
  }

  if (!businessGoalPrimaryKpis.has(accountInterpretation.primaryKpi)) {
    return null;
  }

  if (!['engagement_heavy', 'noisy_heavy', 'mixed'].includes(interpretation.mode)) {
    return null;
  }

  if (interpretation.totalCount < 5 || interpretation.dominantShare < 75) {
    return null;
  }

  if (interpretation.hasPrimaryBusinessOutcomes) {
    return null;
  }

  if (hasPositiveAttributedRevenue(metrics)) {
    return null;
  }

  const outcomeType = interpretation.dominantStrength === 'soft'
    ? 'soft conversions'
    : interpretation.dominantStrength === 'diagnostic'
      ? 'diagnostic events'
      : 'non-hard conversions';

  return `This account is configured for ${accountInterpretation.funnelTypeLabel.toLowerCase()} with ${accountInterpretation.primaryKpiLabel.toLowerCase()} as the primary KPI, but current tracked outcomes are mostly ${outcomeType}. Confirm that primary KPI and tracked outcomes reflect your real goal.`;
}

function pluralizeUnit(count: number | null | undefined, singular: string, plural = `${singular}s`) {
  return count === 1 ? singular : plural;
}

export function getConversionQualityUnitLabel(tier: ConversionQualityTier | null | undefined, count?: number | null) {
  switch (tier) {
    case 'purchase':
      return pluralizeUnit(count, 'purchase');
    case 'paid_subscription':
      return pluralizeUnit(count, 'paid subscription');
    case 'trial':
      return pluralizeUnit(count, 'trial');
    case 'lead':
      return pluralizeUnit(count, 'lead');
    case 'signup':
      return pluralizeUnit(count, 'signup');
    case 'audience_join':
      return pluralizeUnit(count, 'audience join');
    case 'profile_visit':
      return pluralizeUnit(count, 'profile visit');
    case 'engagement':
      return pluralizeUnit(count, 'engagement');
    case 'traffic_click':
      return pluralizeUnit(count, 'traffic click');
    default:
      return pluralizeUnit(count, 'tracked conversion');
  }
}

export function getConversionStrengthUnitLabel(strength: ConversionStrength | null | undefined, count?: number | null) {
  switch (strength) {
    case 'hard':
      return pluralizeUnit(count, 'hard conversion');
    case 'medium':
      return pluralizeUnit(count, 'medium conversion');
    case 'soft':
      return pluralizeUnit(count, 'soft conversion');
    case 'diagnostic':
      return pluralizeUnit(count, 'diagnostic conversion');
    default:
      return pluralizeUnit(count, 'tracked conversion');
  }
}

export function buildConversionMetricCopy(interpretation: ConversionOutcomeInterpretation | null | undefined) {
  const primary = interpretation?.primaryTrackedOutcome;
  const tier = primary?.share !== undefined && primary.share >= 60
    ? primary.qualityTier
    : interpretation?.dominantQualityTier || null;
  const strength = primary?.share !== undefined && primary.share >= 60
    ? primary.strength
    : interpretation?.dominantStrength || null;

  if (!interpretation || !tier || !strength || strength === 'hard') {
    return null;
  }

  const primaryUnit = getConversionQualityUnitLabel(tier, 2);
  const strengthUnit = getConversionStrengthUnitLabel(strength, 2);
  const label = tier === 'unknown'
    ? 'Tracked conversions'
    : tier === 'engagement'
      ? 'Engagement conversions'
      : tier === 'traffic_click'
        ? 'Traffic clicks'
        : primaryUnit.charAt(0).toUpperCase() + primaryUnit.slice(1);
  const costLabel = tier === 'unknown'
    ? 'Cost per tracked conversion'
    : `Cost per ${getConversionQualityUnitLabel(tier, 1)}`;
  const conversionTooltip = `${label} are ${strengthUnit}; AdPulse does not treat them as purchase-quality conversions.`;
  const costTooltip = `${costLabel} is ad spend divided by ${primaryUnit}. It is not purchase CPA unless the tracked outcome is a hard conversion.`;

  return {
    conversions: {
      label,
      labelTooltip: conversionTooltip,
    },
    cpa: {
      label: costLabel,
      labelTooltip: costTooltip,
    },
  };
}

export function buildConversionOutcomeNarrativeLines(
  interpretation: ConversionOutcomeInterpretation | null,
  accountInterpretationInput?: AccountInterpretationConfig | AccountInterpretationSummary | null,
  metrics?: { revenue?: number | null; roas?: number | null } | null,
) {
  if (!interpretation) {
    return [] as string[];
  }

  const accountInterpretation = resolveAccountInterpretation(accountInterpretationInput || undefined);
  const mismatchNote = buildAccountModeMismatchNote(interpretation, accountInterpretationInput, metrics);

  const lines = formatNarrativeLines(interpretation, accountInterpretation);
  return mismatchNote ? [...lines, mismatchNote] : lines;
}

export function buildConversionOutcomeCardContext(
  interpretation: ConversionOutcomeInterpretation | null,
  accountInterpretationInput?: AccountInterpretationConfig | AccountInterpretationSummary | null,
) {
  return formatCardContext(interpretation, resolveAccountInterpretation(accountInterpretationInput || undefined));
}
