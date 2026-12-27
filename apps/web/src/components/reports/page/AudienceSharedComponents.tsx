import type { ReactNode } from 'react';
import type { IconType } from 'react-icons';
import { LuBadgeDollarSign, LuCircleDollarSign, LuCreditCard, LuWalletCards } from 'react-icons/lu';
import { formatCount, formatMoney, formatNumber } from '../../../lib/formatters';
import type { PaybackSignal } from '../../../lib/types';
import { buildAudienceCalculationMetrics, getAudienceCalculationCopy, readAudienceMovement } from '../../../services/reports/funnelAudienceCalculation';
import type { AudienceCalculationMode } from '../../../services/reports/funnelImpactModels';
import { BusinessMiniSparkline, type BusinessImpactDailyRow } from './BusinessMetricCards';
import type { ReportsPageData } from './ReportsPageContent.types';

export type AudienceIconTone = 'blue' | 'green' | 'orange' | 'purple';

export function AudienceImpactIcon({ icon: Icon, tone = 'blue' }: { icon: IconType; tone?: AudienceIconTone }) {
  return (
    <span className={`audience-impact-icon audience-impact-icon--${tone}`}>
      <Icon aria-hidden="true" focusable="false" />
    </span>
  );
}

export function AudienceImpactInfoCard({ children, icon, title, tone }: { children: ReactNode; icon: IconType; title: string; tone?: AudienceIconTone }) {
  return (
    <article className="audience-impact-info-card">
      <AudienceImpactIcon icon={icon} tone={tone} />
      <div>
        <h3>{title}</h3>
        {children}
      </div>
    </article>
  );
}

export function AudienceMetricPair({ label, value }: { label: string; value: string }) {
  return (
    <div className="audience-metric-pair">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function divideOrNull(numerator: number | null | undefined, denominator: number | null | undefined) {
  return typeof numerator === 'number' && typeof denominator === 'number' && Number.isFinite(numerator) && Number.isFinite(denominator) && denominator > 0
    ? numerator / denominator
    : null;
}

function formatPercent(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value)
    ? `${formatNumber(value * 100, value >= 0.1 ? 0 : 1)}%`
    : 'n/a';
}

function getCostPerNewAudience(input: { isSpendPartial?: boolean; newAudience?: number | null; spend?: number | null }) {
  return input.isSpendPartial ? null : divideOrNull(input.spend, input.newAudience);
}

function getRevenuePerAudienceMember(input: { netRevenue?: number | null; newAudience?: number | null }) {
  return divideOrNull(input.netRevenue, input.newAudience);
}

function formatSignedCount(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 'n/a';
  }

  return `${value > 0 ? '+' : ''}${formatCount(value, 0)}`;
}

function formatPaybackConfidence(confidence: PaybackSignal['confidence']) {
  switch (confidence) {
    case 'strong':
      return 'strong';
    case 'moderate':
      return 'moderate';
    case 'directional':
      return 'directional';
    case 'weak':
      return 'weak';
    default:
      return 'none';
  }
}

function buildPaybackSignalDetail(signal: PaybackSignal) {
  return [
    `Confidence: ${formatPaybackConfidence(signal.confidence)}.`,
    signal.supportingSignals[0],
    signal.supportingSignals.find((entry) => /payment activity/i.test(entry)),
    signal.caveats[0],
    signal.missingData?.[0],
  ].filter(Boolean).join(' ');
}

export function AudienceMetricInsightCard({ detail, title, value, values }: { detail: ReactNode; title: string; value: string; values: Array<number | null | undefined> }) {
  return (
    <article className="audience-impact-panel audience-live-metrics-card audience-leak-card">
      <h3>{title}</h3>
      <strong>{value}</strong>
      <p>{detail}</p>
      <BusinessMiniSparkline tone="orange" values={values} />
    </article>
  );
}

export function AudienceLiveMetricsCard({ response }: { response: NonNullable<ReportsPageData['funnelImpactResponse']> }) {
  const leakRate = response.dataQuality.hasAudience ? divideOrNull(response.totals.audienceLoss, response.totals.newAudience) : null;
  const hasAudienceAcquisition = leakRate !== null;
  const leakRateLabel = formatPercent(leakRate);
  const netLabel = formatSignedCount(response.totals.netAudienceChange);
  return (
    <AudienceMetricInsightCard
      detail={hasAudienceAcquisition ? `${formatCount(response.totals.newAudience, 0)} added, ${formatCount(response.totals.audienceLoss, 0)} lost, ${netLabel} net.` : 'Connect or select audience sources with daily acquisition and churn signals.'}
      title="Audience leak rate"
      value={hasAudienceAcquisition ? `${leakRateLabel} losses per acquisition.` : 'No audience acquisition data detected.'}
      values={response.daily.map((row: BusinessImpactDailyRow) => divideOrNull(readAudienceMovement(row, 'audienceLoss'), readAudienceMovement(row, 'newAudience')))}
    />
  );
}

export function CostPerNewAudienceCard({ currency, response }: { currency?: string | null; response: NonNullable<ReportsPageData['funnelImpactResponse']> }) {
  const costPerNewAudience = response.dataQuality.hasAudience ? response.totals.costPerAudienceMember : null;

  return (
    <AudienceMetricInsightCard
      detail={costPerNewAudience !== null ? 'Total spend divided by new audience. Directional only, not attribution.' : 'Missing spend or new audience data.'}
      title="Cost Per New Audience Member"
      value={costPerNewAudience !== null ? `${formatMoney(costPerNewAudience, currency || undefined)} cost per new audience member.` : 'No audience cost signal yet.'}
      values={response.daily.map((row: BusinessImpactDailyRow) => (costPerNewAudience === null ? null : getCostPerNewAudience(row)))}
    />
  );
}

export function NetAudienceChangeCard({ response }: { response: NonNullable<ReportsPageData['funnelImpactResponse']> }) {
  return (
    <AudienceMetricInsightCard
      detail={response.dataQuality.hasAudience ? `${formatCount(response.totals.newAudience, 0)} new audience, ${formatCount(response.totals.audienceLoss, 0)} lost audience.` : 'Missing follows, joins, leaves, or unfollows for this range.'}
      title="Net Audience Change"
      value={response.dataQuality.hasAudience ? `${formatSignedCount(response.totals.netAudienceChange)} net audience change.` : 'Missing audience movement data.'}
      values={response.daily.map((row: BusinessImpactDailyRow) => readAudienceMovement(row, 'netAudienceChange'))}
    />
  );
}

export function AudienceChurnLeakageCard({ response }: { response: NonNullable<ReportsPageData['funnelImpactResponse']> }) {
  const leakageRate = response.dataQuality.hasAudience ? divideOrNull(response.totals.audienceLoss, response.totals.newAudience) : null;
  const churnRate = response.paybackSignal?.metrics.audienceChurnRate;
  const movementNote = response.totals.movementStatus === 'inferred' ? 'Includes estimates from net movement.' : '';

  return (
    <AudienceMetricInsightCard
      detail={leakageRate !== null ? `${formatCount(response.totals.audienceLoss, 0)} losses and ${formatCount(response.totals.newAudience, 0)} acquisitions. ${movementNote}`.trim() : 'Needs new audience plus audience loss data.'}
      title="Audience Churn and Leakage"
      value={`${formatPercent(churnRate)} churn · ${formatPercent(leakageRate)} leakage`}
      values={response.daily.map((row: BusinessImpactDailyRow) => divideOrNull(readAudienceMovement(row, 'audienceLoss'), readAudienceMovement(row, 'newAudience')))}
    />
  );
}

export function AudiencePaybackSignalCard({ currency, response }: { currency?: string | null; response: NonNullable<ReportsPageData['funnelImpactResponse']> }) {
  if (response.paybackSignal) {
    return (
      <AudienceMetricInsightCard
        detail={buildPaybackSignalDetail(response.paybackSignal)}
        title="Audience Payback Signal"
        value={response.paybackSignal.explanation || 'No payback signal yet.'}
        values={[]}
      />
    );
  }

  const revenuePerNewAudience = response.dataQuality.hasAudience && response.dataQuality.hasPayments
    && response.totals.cashMatchesAudience !== false && (!response.totals.cashAvailability || response.totals.cashAvailability.data === 'available')
    ? getRevenuePerAudienceMember(response.totals)
    : null;
  const costPerNewAudience = response.dataQuality.hasAudience ? response.totals.costPerAudienceMember : null;
  const paybackRatio = response.totals.cashToSpend;

  return (
    <AudienceMetricInsightCard
      detail={paybackRatio !== null ? `${formatNumber(paybackRatio, 2)}x payback across this period. Directional only, not attribution.` : 'Needs spend, revenue, and new audience data.'}
      title="Audience Payback Signal"
      value={revenuePerNewAudience !== null && costPerNewAudience !== null ? `${formatMoney(revenuePerNewAudience, currency || undefined)} directional revenue per ${formatMoney(costPerNewAudience, currency || undefined)} audience cost.` : 'No payback signal yet.'}
      values={[]}
    />
  );
}

export function RevenuePerAudienceMemberCard({ currency, response }: { currency?: string | null; response: NonNullable<ReportsPageData['funnelImpactResponse']> }) {
  const comparable = response.dataQuality.hasAudience && response.dataQuality.hasPayments && response.totals.cashMatchesAudience !== false
    && (!response.totals.cashAvailability || response.totals.cashAvailability.data === 'available');
  const revenuePerAudienceMember = comparable ? getRevenuePerAudienceMember(response.totals) : null;

  return (
    <AudienceMetricInsightCard
      detail={revenuePerAudienceMember !== null ? 'First-party net revenue divided by new audience. Directional only, not attribution.' : 'Missing payment or new audience data.'}
      title="Net Cash per New Audience Member"
      value={revenuePerAudienceMember !== null ? `${formatMoney(revenuePerAudienceMember, currency || undefined)} directional revenue per new audience member.` : 'No revenue-per-audience signal yet.'}
      values={response.daily.map((row: BusinessImpactDailyRow) => comparable && row.cashMeasured !== false ? getRevenuePerAudienceMember(row) : null)}
    />
  );
}

export function DelayedPaymentSignalCard({ currency, response }: { currency?: string | null; response: NonNullable<ReportsPageData['funnelImpactResponse']> }) {
  const delayedSignal = response.paybackSignal?.metrics?.delayedPaymentSignal || null;
  const fallbackLag = !delayedSignal && response.bestLag?.sourceMetric === 'netAudienceChange' ? response.bestLag : null;
  const targetLabel = delayedSignal?.targetMetric === 'paymentsCount' || fallbackLag?.targetMetric === 'paymentsCount' ? 'payments' : 'revenue';
  const lagDays = delayedSignal?.lagDays ?? fallbackLag?.lagDays ?? null;
  const afterGrowthAverage = delayedSignal?.afterGrowthAverage ?? null;
  const baselineAverage = delayedSignal?.baselineAverage ?? null;
  const averageFormatter = targetLabel === 'payments'
    ? (value: number) => formatCount(value, 0)
    : (value: number) => formatMoney(value, currency || undefined);

  return (
    <AudienceMetricInsightCard
      detail={delayedSignal && afterGrowthAverage !== null && baselineAverage !== null ? `Average ${targetLabel} moved from ${averageFormatter(baselineAverage)} to ${averageFormatter(afterGrowthAverage)} after growth days. Observed relationship, not attribution.` : fallbackLag ? `Best observed lag has ${fallbackLag.confidence} confidence. Observed relationship, not attribution.` : 'Needs enough audience growth days, baseline days, and payment activity.'}
      title="Delayed Payment Signal"
      value={lagDays !== null ? `Payment ${targetLabel} strengthened about ${lagDays} ${lagDays === 1 ? 'day' : 'days'} after audience growth.` : 'No delayed payment signal yet.'}
      values={response.daily.map((row: BusinessImpactDailyRow) => row.cashMeasured === false ? null : row.netRevenue)}
    />
  );
}

export function AudienceConversionRatiosCard({ audienceCalculationMode, currency, response }: { audienceCalculationMode: AudienceCalculationMode; currency?: string | null; response: NonNullable<ReportsPageData['funnelImpactResponse']> }) {
  const audienceCalculationCopy = getAudienceCalculationCopy(audienceCalculationMode);
  const audienceMetrics = buildAudienceCalculationMetrics(response.totals, audienceCalculationMode);

  return (
    <article className="audience-impact-panel audience-conversion-ratios-card">
      <h3>Conversion ratios</h3>
      <p>Spend, {audienceCalculationCopy.audienceLabel.toLowerCase()}, payments.</p>
      <div className="audience-ladder-steps" aria-label="Audience conversion ratio path">
        <div>
          <strong>{formatMoney(response.totals.spend, currency || undefined)}</strong>
          <span>Total spend</span>
        </div>
        <span>-&gt;</span>
        <div>
          <strong>{formatCount(response.dataQuality.hasAudience ? audienceMetrics.audienceDenominator : null, 0)}</strong>
          <span>{audienceCalculationCopy.audienceLabel}</span>
        </div>
        <span>-&gt;</span>
        <div>
          <strong>{formatCount(response.dataQuality.hasPayments ? response.totals.paymentsCount : null, 0)}</strong>
          <span>Payments</span>
        </div>
      </div>
      <div className="audience-ratio-mini-grid">
        <AudienceMetricPair label={audienceCalculationCopy.costLabel} value={formatMoney(audienceMetrics.costPerAudienceMember, currency || undefined)} />
        <AudienceMetricPair label={audienceCalculationCopy.paymentsLabel} value={formatCount(audienceMetrics.paymentsPer100Audience)} />
        <AudienceMetricPair label="Blended cost per payer" value={formatMoney(response.totals.costPerPayer, currency || undefined)} />
      </div>
      <p>All ratios are directional and compare totals in this range.</p>
    </article>
  );
}

export function AudienceMeaningCard({ audienceCalculationMode, response }: { audienceCalculationMode: AudienceCalculationMode; response: NonNullable<ReportsPageData['funnelImpactResponse']> }) {
  const audienceCalculationCopy = getAudienceCalculationCopy(audienceCalculationMode);
  const acquiredButLostMore = response.dataQuality.hasAudience && response.totals.newAudience > 0 && response.totals.netAudienceChange < 0;

  return (
    <article className="audience-impact-panel audience-meaning-card">
      <h3>What this means</h3>
      <p>{audienceCalculationCopy.viewCopy}</p>
      {acquiredButLostMore ? <p>Audience losses exceeded acquisition in this period, so net growth should be treated as the main retention warning.</p> : null}
      <strong>Key question:</strong>
      <p>How expensive is it to gain audience, and how effectively are payments tied to that audience?</p>
    </article>
  );
}

export function AudienceDirectionalRatios({ audienceCalculationMode, comparisonLabel, currency, response }: { audienceCalculationMode: AudienceCalculationMode; comparisonLabel: string; currency?: string | null; response: NonNullable<ReportsPageData['funnelImpactResponse']> }) {
  const audienceCalculationCopy = getAudienceCalculationCopy(audienceCalculationMode);
  const audienceMetrics = buildAudienceCalculationMetrics(response.totals, audienceCalculationMode);
  const cards: Array<{ detail: string; icon: IconType; label: string; tone: AudienceIconTone; value: string }> = [
    {
      icon: LuCircleDollarSign,
      label: audienceCalculationCopy.costLabel,
      value: formatMoney(audienceMetrics.costPerAudienceMember, currency || undefined),
      detail: 'Selected audience growth from total spend and selected audience signals.',
      tone: 'purple',
    },
    {
      icon: LuCreditCard,
      label: audienceCalculationCopy.paymentsLabel,
      value: formatCount(audienceMetrics.paymentsPer100Audience),
      detail: 'Eligible charges per 100 units of the selected audience movement.',
      tone: 'green',
    },
    {
      icon: LuBadgeDollarSign,
      label: audienceCalculationCopy.revenueLabel,
      value: formatMoney(audienceMetrics.revenuePer100Audience, currency || undefined),
      detail: 'Net cash per 100 units of the selected audience movement.',
      tone: 'green',
    },
    {
      icon: LuWalletCards,
      label: 'Cost per payer',
      value: formatMoney(response.totals.costPerPayer, currency || undefined),
      detail: 'Ad spend divided by the distinct identified payers in this period.',
      tone: 'blue',
    },
  ];

  return (
    <section className="audience-directional-ratios">
      <div className="audience-subsection-header">
        <h3>Directional ratios</h3>
        <p>Useful for comparing movement between spend, audience, and first-party payments.</p>
      </div>
      <div className="audience-ratio-card-grid">
        {cards.map((card) => (
          <article className={`audience-ratio-card audience-ratio-card--${card.tone}`} key={card.label}>
            <AudienceImpactIcon icon={card.icon} tone={card.tone} />
            <div>
              <h4>{card.label}</h4>
              <p>{card.detail}</p>
              <strong>{card.value}</strong>
              <span>vs {comparisonLabel}</span>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
