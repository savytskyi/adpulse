import type { AccountInterpretationConfig } from './accountInterpretation';
import { usesAudienceGrowthMetric } from './audienceGrowthMetrics';
import { formatMoney, formatNumber } from './formatters';
import { getCampaignEfficiencySignals, hasNegativeDelta, hasPositiveDelta } from './reportBenchmarks';
import {
  buildEmergingReadTitle,
  buildPositiveCampaignTitle,
  buildStrongestCampaignCaveat,
  buildWeakestCampaignContext,
  formatPerformanceDetail,
  isEmergingMeaningfulRead,
} from './reportCampaignAssessment';
import { getStrongestEfficiencyRow, getWeakestEfficiencyRow, getZeroConversionRows } from './reportCampaignSelection';
import { getCampaignLabel } from './reportCampaignDistribution';
import { getCampaignSelectionId } from './reportCampaignIdentity';
import { buildTopMovers, formatExistingMoverChange, hasMeaningfulMoverSignal, type ReportMover } from './reportMovers';
import { buildReportNarrativeContext, type ReportNarrativeContext } from './reportNarrativeContext';
import { appendSentence, buildComparisonNarrative, formatPrimaryResults, type ComparisonNarrative, type ReportNarrativeMessage } from './reportNarrativeText';
import { buildOverallVerdict } from './reportOverallVerdict';
import { getPlatformLabel } from './reportTable';
import { getCampaignTriageState, type CampaignTriageState } from './reportTriage';
import { buildWatchNext } from './reportWatchNext';
import type { CampaignRow, ConversionBreakdownSummary } from './types';

export interface ReportExecutiveSummaryItem extends ReportNarrativeMessage {
  id: string;
  label: string;
}

const summaryLabels = {
  'overall-verdict': 'Overall verdict',
  'biggest-risk': 'Biggest risk',
  'biggest-win': 'Best current performer',
  'watch-next': 'Watch next',
};

type SummarySlot = keyof typeof summaryLabels;

function summaryItem(id: SummarySlot, message: ReportNarrativeMessage): ReportExecutiveSummaryItem {
  return { id, label: summaryLabels[id], ...message };
}

export function buildExecutiveSummary(
  currentRows: CampaignRow[],
  previousRows: CampaignRow[] | null,
  currency = 'EUR',
  conversionBreakdownSummary?: ConversionBreakdownSummary | null,
  accountInterpretationInput?: AccountInterpretationConfig | null,
  campaignActiveDays?: Map<string, number>,
  rangeDays?: number,
): ReportExecutiveSummaryItem[] {
  if (!currentRows.length) {
    return buildEmptyExecutiveSummary();
  }

  const context = buildReportNarrativeContext(currentRows, previousRows, conversionBreakdownSummary, accountInterpretationInput);
  const candidates = selectCampaignCandidates(currentRows, context);
  const triage = (row: CampaignRow) => getCampaignTriageState(row, context.benchmarks, {
    accountInterpretation: context.accountInterpretation,
    outcomeInterpretation: context.outcomeInterpretation,
    activeDays: campaignActiveDays?.get(getCampaignSelectionId(row)),
    rangeDays,
  });
  const hasPeerComparison = currentRows.filter((row) => row.spend > 0).length > 1;
  const movers = buildTopMovers(currentRows, previousRows);
  const fastestGainer = movers.gainers.find((item) => hasPositiveDelta(item.delta)) || null;
  const fastestDecliner = movers.decliners.find((item) => hasNegativeDelta(item.delta)) || null;
  const fastestDeclinerNarrative = buildMoverNarrative(fastestDecliner);
  const risk = buildBiggestRisk(context, candidates, fastestDecliner, fastestDeclinerNarrative, triage, currency);

  return [
    summaryItem('overall-verdict', buildOverallVerdict(context, currentRows, candidates, currency)),
    summaryItem('biggest-risk', risk.message),
    summaryItem('biggest-win', buildBestPerformer(context, candidates.strongestRow, triage, hasPeerComparison, currency)),
    summaryItem('watch-next', buildWatchNext({
      context, currentRows, currency, fastestGainer, fastestDecliner, fastestDeclinerNarrative, hasPeerComparison, triage,
      fastestGainerNarrative: buildMoverNarrative(fastestGainer),
      decisiveRiskId: risk.decisiveCampaignId,
      winnerId: candidates.strongestRow ? getCampaignSelectionId(candidates.strongestRow) : null,
    })),
  ];
}

function selectCampaignCandidates(rows: CampaignRow[], context: ReportNarrativeContext) {
  const { accountInterpretation } = context;
  return {
    strongestRow: getStrongestEfficiencyRow(rows, context),
    weakestRow: getWeakestEfficiencyRow(rows, context),
    zeroConversionRow: accountInterpretation.delayedMonetization
      ? null
      : getZeroConversionRows(rows, context, 1)[0] || null,
  };
}

function buildMoverNarrative(mover: ReportMover | null): ComparisonNarrative | null {
  if (mover?.metric !== 'roas' || mover.comparisonState !== 'existing') {
    return null;
  }

  return buildComparisonNarrative('roas', mover.currentValue ?? 0, mover.previousValue ?? 0, {
    roas: mover.currentValue,
    conversions: mover.currentConversions,
  });
}

interface RiskHighlight {
  message: ReportNarrativeMessage;
  // A weak fallback can still be considered for Watch next.
  decisiveCampaignId: string | null;
}

function buildBiggestRisk(
  context: ReportNarrativeContext,
  { weakestRow, zeroConversionRow }: ReturnType<typeof selectCampaignCandidates>,
  fastestDecliner: ReportMover | null,
  declinerNarrative: ComparisonNarrative | null,
  triage: (row: CampaignRow) => CampaignTriageState,
  currency: string,
): RiskHighlight {
  const { accountInterpretation, audienceGrowthMetric, benchmarks, campaignLabels, outcomeCardContext, outcomeInterpretation } = context;

  if (zeroConversionRow) {
    return {
      decisiveCampaignId: getCampaignSelectionId(zeroConversionRow),
      message: {
        tone: 'fix',
        title: `${getCampaignLabel(zeroConversionRow, campaignLabels)} is spending without converting.`,
        detail: appendSentence(
          `${getPlatformLabel(zeroConversionRow.platform)} · ${formatMoney(zeroConversionRow.spend, currency)} spend and ${formatNumber(zeroConversionRow.clicks, 0)} clicks without a conversion.`,
          outcomeCardContext,
        ),
      },
    };
  }

  const weakestSignals = weakestRow ? getCampaignEfficiencySignals(weakestRow, benchmarks) : null;
  const weakestTriage = weakestRow ? triage(weakestRow).key : null;
  const decisiveWeakestRisk = weakestTriage === 'atRisk' || weakestTriage === 'wastingSpend'
    || weakestSignals?.weakEfficiency || (weakestRow?.roas != null && weakestRow.roas < 1);

  if (fastestDecliner && !decisiveWeakestRisk && hasMeaningfulMoverSignal(fastestDecliner)) {
    const inactiveNow = fastestDecliner.comparisonState === 'inactiveNow';
    return {
      decisiveCampaignId: fastestDecliner.id,
      message: {
        tone: 'watch',
        title: inactiveNow
          ? `${fastestDecliner.campaignName} is no longer active in this range.`
          : `${fastestDecliner.campaignName} is slipping the fastest.`,
        detail: appendSentence(
          inactiveNow
            ? `${getPlatformLabel(fastestDecliner.platform)} · ${formatMoney(fastestDecliner.previousSpend, currency)} spent in the comparison period, with no spend recorded now.`
            : `${getPlatformLabel(fastestDecliner.platform)} · ${formatExistingMoverChange(fastestDecliner, declinerNarrative, currency)} versus the comparison period.`,
          outcomeCardContext,
        ),
      },
    };
  }

  if (!weakestRow) {
    return {
      decisiveCampaignId: null,
      message: {
        tone: 'watch',
        title: 'No decisive downside is visible yet.',
        detail: 'The available data is still too thin to call one major risk with confidence.',
      },
    };
  }

  const label = getCampaignLabel(weakestRow, campaignLabels);
  const costConcern = weakestSignals?.expensiveCpa && weakestRow.cpa !== null;
  const riskTitle = costConcern
    ? usesAudienceGrowthMetric(accountInterpretation)
      ? `${label} is the most expensive audience-growth path right now.`
      : `${label} is the most expensive path to a conversion right now.`
    : `${label} is the clearest downside right now.`;
  return {
    decisiveCampaignId: decisiveWeakestRisk ? getCampaignSelectionId(weakestRow) : null,
    message: {
      tone: decisiveWeakestRisk ? 'fix' : 'watch',
      title: decisiveWeakestRisk ? riskTitle : 'No decisive downside is proven yet.',
      detail: appendSentence(
        `${formatPerformanceDetail(weakestRow, currency, accountInterpretation, audienceGrowthMetric)}. ${buildWeakestCampaignContext(weakestRow, benchmarks, weakestSignals, currency, accountInterpretation, outcomeInterpretation, audienceGrowthMetric)}`,
        outcomeCardContext,
      ),
    },
  };
}

const noClearPerformer: ReportNarrativeMessage = {
  tone: 'watch',
  title: 'No clear current leader is visible yet.',
  detail: 'Once one campaign clearly stands out as the best current performer in the range, it will surface here.',
};

function buildBestPerformer(
  context: ReportNarrativeContext,
  row: CampaignRow | null,
  triage: (row: CampaignRow) => CampaignTriageState,
  hasPeerComparison: boolean,
  currency: string,
): ReportNarrativeMessage {
  if (!row) {
    return noClearPerformer;
  }

  const { accountInterpretation, audienceGrowthMetric, campaignLabels, outcomeCardContext, outcomeInterpretation } = context;
  const label = getCampaignLabel(row, campaignLabels);
  const state = triage(row);
  const performance = formatPerformanceDetail(row, currency, accountInterpretation, audienceGrowthMetric);
  const audienceBuilding = accountInterpretation.audienceBuildingMode;
  if (state.key === 'scaling') {
    return {
      tone: 'grow',
      title: buildPositiveCampaignTitle(row, label || row.campaignName, state, hasPeerComparison, accountInterpretation, audienceGrowthMetric),
      detail: appendSentence(performance, audienceBuilding ? accountInterpretation.detail : outcomeCardContext),
    };
  }

  if (!label) {
    return noClearPerformer;
  }

  if (isEmergingMeaningfulRead(state)) {
    return {
      tone: 'watch',
      title: buildEmergingReadTitle(label, state, 'best-current'),
      detail: appendSentence(`${performance}. ${state.summary}.`, outcomeCardContext),
    };
  }

  const caveat = audienceBuilding
    ? accountInterpretation.detail
    : buildStrongestCampaignCaveat(row, accountInterpretation, outcomeInterpretation, audienceGrowthMetric);
  return {
    tone: 'watch',
    title: audienceBuilding
      ? `${label} is building the cheapest ${formatPrimaryResults(accountInterpretation, 2, audienceGrowthMetric).replace(/^2\s+/, '')} right now.`
      : buildPositiveCampaignTitle(row, label, state, hasPeerComparison, accountInterpretation, audienceGrowthMetric),
    detail: appendSentence(`${performance}. ${caveat}`, outcomeCardContext),
  };
}

function buildEmptyExecutiveSummary(): ReportExecutiveSummaryItem[] {
  return [
    summaryItem('overall-verdict', {
      tone: 'watch',
      title: 'No campaign performance is available for this range yet.',
      detail: 'Widen the date range or clear a filter to bring the executive summary back.',
    }),
    summaryItem('biggest-risk', {
      tone: 'watch',
      title: 'Clear risks will appear here once campaign data is available.',
      detail: 'This section needs campaign-level results before it can call out waste or weak spots.',
    }),
    summaryItem('biggest-win', {
      tone: 'watch',
      title: 'The clearest current performer will appear here when the range has enough data.',
      detail: 'Once campaign-level data is available, this strip will surface the best current performer in the visible campaigns.',
    }),
    summaryItem('watch-next', {
      tone: 'watch',
      title: 'The next meaningful shift will surface here.',
      detail: 'This slot is reserved for the strongest current signal or anomaly in the selected range.',
    }),
  ];
}
