import {
  buildAnomalyAlertCandidates,
  buildAudienceSummaryAlertCandidates,
  buildInsightAlertCandidates,
  buildOperatorAlertCandidates,
  buildPaymentAlertCandidates,
  renderOperatorAlertMessage,
} from './operatorAlertRules';
import type { OperationalAnomaly } from '../insights/anomalyDetection';
import type { DailyInsight } from '../insights/types';
import type { ReportSummary } from '../types';

function buildInsight(overrides: Partial<DailyInsight>): DailyInsight {
  return {
    id: 'insight-1',
    type: 'wasted_spend',
    severity: 'high',
    score: 94,
    confidence: 0.9,
    evidenceStrength: 'strong',
    decisionReadiness: 'actionable',
    actionability: 'act',
    priority: { confidenceLevel: 'high' } as any,
    platform: 'meta',
    entityLevel: 'campaign',
    entityLabel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'Retargeting',
    accountId: 'account-1',
    accountName: 'Growth',
    whatHappened: 'Spend continued without conversions.',
    why: 'Traffic did not convert.',
    action: 'Pause this campaign.',
    metrics: {
      spend: { current: 180, baseline: 120, deltaPercentage: 50, comparison: 'previous_window' },
      clicks: { current: 120, baseline: 90, deltaPercentage: 33, comparison: 'previous_window' },
      conversions: { current: 0, baseline: 4, deltaPercentage: -100, comparison: 'previous_window' },
      revenue: { current: 0, baseline: 400, deltaPercentage: -100, comparison: 'previous_window' },
      cpa: { current: null, baseline: 30, deltaPercentage: null, comparison: 'previous_window' },
      roas: { current: 0, baseline: 3, deltaPercentage: -100, comparison: 'previous_window' },
    },
    context: {
      primaryGoal: 'purchases',
      funnelType: 'ecommerce',
      attributionQuality: 'strong',
      lifecycleStage: 'stable',
      spendTier: 'medium',
      evidenceQuality: 'strong',
      recommendationStrengthCap: 'urgent_action',
      conversionQualityTier: 'purchase',
      conversionStrength: 'hard',
      deliveryStatus: 'enabled',
    },
    ...overrides,
  };
}

function buildAnomaly(overrides: Partial<OperationalAnomaly> = {}): OperationalAnomaly {
  return {
    type: 'spend_spike',
    entityId: 'campaign-1',
    entityLevel: 'campaign',
    entityName: 'Retargeting',
    platform: 'meta',
    accountId: 'account-1',
    accountName: 'Growth',
    severity: 'high',
    confidence: 0.9,
    detectedAt: '2026-04-10',
    window: { current: { start: '2026-04-10', end: '2026-04-10' }, baseline: { start: '2026-04-03', end: '2026-04-09' }, comparison: 'trailing_7d_avg' },
    explanation: 'Retargeting spend jumped sharply versus baseline.',
    suggestedAction: 'Confirm the budget increase was intentional.',
    relatedMetrics: {
      spend: { current: 220, baseline: 80, deltaPercentage: 175 },
      clicks: { current: 120, baseline: 60, deltaPercentage: 100 },
    },
    ...overrides,
  };
}

function buildSummary(overrides: Partial<ReportSummary> = {}): ReportSummary {
  return {
    spend: 0,
    impressions: 0,
    clicks: 0,
    ctr: 0,
    cpc: 0,
    conversions: 0,
    conversionRate: 0,
    cpa: null,
    instagramFollows: null,
    costPerInstagramFollow: null,
    revenue: 0,
    roas: 0,
    ...overrides,
  };
}

describe('operator alert rules', () => {
  it('keeps weak early signals out even when weak-signal alerts are enabled', () => {
    const weakInsight = buildInsight({
      type: 'data_tracking_issue',
      confidence: 0.45,
      evidenceStrength: 'weak',
      decisionReadiness: 'too_early',
      actionability: 'watch',
      isProvisional: true,
    });

    expect(buildInsightAlertCandidates({
      insights: [weakInsight],
      minimumSeverity: 'high',
      weakSignalAlertsEnabled: false,
    })).toEqual([]);

    expect(buildInsightAlertCandidates({
      insights: [weakInsight],
      minimumSeverity: 'high',
      weakSignalAlertsEnabled: true,
    })).toEqual([]);
  });

  it('emits only approved urgent insight categories with high-confidence evidence', () => {
    const alerts = buildInsightAlertCandidates({
      insights: [
        buildInsight({ type: 'data_tracking_issue', whatHappened: 'Spend was recorded, but clicks were zero.' }),
        buildInsight({ type: 'wasted_spend' }),
        buildInsight({ type: 'performance_drop' }),
        buildInsight({ type: 'traffic_without_results' }),
        buildInsight({ type: 'engagement_drop', whatHappened: 'CTR softened.' }),
      ],
      minimumSeverity: 'high',
      weakSignalAlertsEnabled: false,
    });

    expect(alerts.map((alert) => alert.ruleKey)).toEqual([
      'tracking_broken',
      'wasted_spend',
      'performance_collapse',
      'no_meaningful_signal',
    ]);
  });

  it('suppresses low-spend noise, learning volatility, and weak-attribution collapses', () => {
    expect(buildInsightAlertCandidates({
      insights: [
        buildInsight({
          type: 'wasted_spend',
          metrics: { spend: { current: 30, baseline: 20, deltaPercentage: 50, comparison: 'previous_window' }, clicks: { current: 30, baseline: 20, deltaPercentage: 50, comparison: 'previous_window' } },
        }),
        buildInsight({
          type: 'traffic_without_results',
          priorityGroup: 'learning',
          signalBucket: 'limited_trend',
        }),
        buildInsight({
          type: 'performance_drop',
          context: {
            primaryGoal: 'traffic',
            funnelType: 'content',
            attributionQuality: 'weak',
            lifecycleStage: 'stable',
            spendTier: 'medium',
            evidenceQuality: 'strong',
            recommendationStrengthCap: 'urgent_action',
            conversionQualityTier: 'traffic_click',
            conversionStrength: 'diagnostic',
            deliveryStatus: 'enabled',
          },
        }),
      ],
      minimumSeverity: 'high',
      weakSignalAlertsEnabled: true,
    })).toEqual([]);
  });

  it('builds severe spend movement and tracking anomaly alerts while suppressing normal operational noise', () => {
    const alerts = buildAnomalyAlertCandidates({
      anomalies: [
        buildAnomaly(),
        buildAnomaly({
          type: 'spend_drop',
          severity: 'medium',
          confidence: 0.8,
          explanation: 'Retargeting spend dropped sharply versus baseline.',
          relatedMetrics: { spend: { current: 20, baseline: 120, deltaPercentage: -83 } },
        }),
        buildAnomaly({
          type: 'tracking_broken',
          severity: 'critical',
          confidence: 0.93,
          explanation: 'Retargeting recorded spend but no clicks.',
          relatedMetrics: { spend: { current: 45, baseline: 50, deltaPercentage: -10 }, clicks: { current: 0, baseline: 40, deltaPercentage: -100 } },
        }),
        buildAnomaly({ type: 'budget_reset', explanation: 'Budget changed.' }),
        buildAnomaly({ type: 'learning_reset', severity: 'medium', explanation: 'Learning reset.' }),
      ],
      minimumSeverity: 'high',
      weakSignalAlertsEnabled: false,
    });

    expect(alerts.map((alert) => alert.ruleKey)).toEqual([
      'severe_spend_spike',
      'severe_spend_drop',
      'tracking_broken',
    ]);
  });

  it('builds conservative payment and audience alerts from generated snapshot aggregates', () => {
    expect(buildPaymentAlertCandidates({
      currency: 'EUR',
      current: { grossReceived: 0, refunds: 0, netReceived: 0, paymentCount: 0 },
      previous: { grossReceived: 101.14, refunds: 0, netReceived: 101.14, paymentCount: 1 },
    })).toEqual([]);

    expect(buildPaymentAlertCandidates({
      currency: 'EUR',
      current: { grossReceived: 40, refunds: 0, netReceived: 40, paymentCount: 2 },
      previous: { grossReceived: 200, refunds: 0, netReceived: 200, paymentCount: 10 },
    })[0]).toEqual(expect.objectContaining({
      ruleKey: 'payment_revenue_anomaly',
      severity: 'critical',
    }));

    expect(buildPaymentAlertCandidates({
      currency: 'EUR',
      current: { grossReceived: 5, refunds: 0, netReceived: 5, paymentCount: 1 },
      previous: { grossReceived: 30, refunds: 0, netReceived: 30, paymentCount: 3 },
    })).toEqual([]);

    expect(buildAudienceSummaryAlertCandidates({
      current: buildSummary({ audienceLoss: 35, newAudience: 6 }),
      previous: buildSummary({ audienceLoss: 8 }),
    })[0]).toEqual(expect.objectContaining({
      ruleKey: 'audience_churn_spike',
      severity: 'high',
    }));

    expect(buildAudienceSummaryAlertCandidates({
      current: buildSummary({ audienceLoss: 15, newAudience: 6 }),
      previous: buildSummary({ audienceLoss: 8 }),
    })).toEqual([]);
  });

  it('builds all candidates from one generated snapshot without separate source inputs', () => {
    const alerts = buildOperatorAlertCandidates({
      snapshot: {
        insights: [buildInsight({ type: 'wasted_spend' })],
        anomalies: [buildAnomaly()],
        paymentsReport: {
          currency: 'EUR',
          summary: { grossReceived: 40, refunds: 0, netReceived: 40, paymentCount: 2, uniquePayerCount: 2, refundCount: 0 },
          comparison: {
            startDate: '2026-04-09',
            endDate: '2026-04-09',
            summary: { grossReceived: 200, refunds: 0, netReceived: 200, paymentCount: 10, uniquePayerCount: 10, refundCount: 0 },
            deltas: {},
          },
        },
        reportSummary: buildSummary({ audienceLoss: 35, newAudience: 2 }),
        comparisonSummary: buildSummary({ audienceLoss: 5 }),
      },
      minimumSeverity: 'high',
      weakSignalAlertsEnabled: false,
    });

    expect(alerts.map((alert) => alert.ruleKey)).toEqual([
      'wasted_spend',
      'severe_spend_spike',
      'payment_revenue_anomaly',
      'audience_churn_spike',
    ]);
  });

  it('deduplicates alerts by account, entity, and type within a snapshot', () => {
    const alerts = buildOperatorAlertCandidates({
      snapshot: {
        insights: [buildInsight({
          type: 'data_tracking_issue',
          whatHappened: 'Spend was recorded, but clicks were zero.',
          metrics: {
            spend: { current: 60, baseline: 50, deltaPercentage: 20, comparison: 'previous_window' },
            clicks: { current: 0, baseline: 40, deltaPercentage: -100, comparison: 'previous_window' },
          },
        })],
        anomalies: [buildAnomaly({
          type: 'tracking_broken',
          severity: 'critical',
          confidence: 0.93,
          explanation: 'Retargeting recorded spend but no clicks.',
          relatedMetrics: { spend: { current: 60, baseline: 50, deltaPercentage: 20 }, clicks: { current: 0, baseline: 40, deltaPercentage: -100 } },
        })],
      },
      minimumSeverity: 'high',
      weakSignalAlertsEnabled: false,
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toEqual(expect.objectContaining({
      ruleKey: 'tracking_broken',
      severity: 'critical',
    }));
  });

  it('groups alerts into one operator message with required sections and a single link', () => {
    const message = renderOperatorAlertMessage([
      {
        ruleKey: 'wasted_spend',
        entityKey: 'meta:account-1:campaign:campaign-1',
        severity: 'high',
        title: 'High-confidence wasted spend',
        whatHappened: 'Retargeting kept spending without conversions.',
        whyItMatters: 'Budget is likely being wasted.',
        recommendedAction: 'Pause this campaign.',
        confidence: 0.9,
        fingerprint: 'one',
      },
      {
        ruleKey: 'tracking_broken',
        entityKey: 'meta:account-1:account:account-1',
        severity: 'critical',
        title: 'Tracking broken',
        whatHappened: 'Account stopped reporting clicks.',
        whyItMatters: 'Performance decisions are unsafe.',
        recommendedAction: 'Check provider sync.',
        confidence: 0.93,
        fingerprint: 'two',
      },
    ], 'https://app.example.com/app/reports?runId=run-1');

    expect(message).toContain('CRITICAL: Tracking broken');
    expect(message).toContain('HIGH: High-confidence wasted spend');
    expect(message).toContain('What happened:');
    expect(message).toContain('Why it matters:');
    expect(message).toContain('Recommended action:');
    expect(message).toContain('Confidence: 93%');
    expect(message.match(/Link to Insights\/Reports/g)).toHaveLength(1);
  });
});
