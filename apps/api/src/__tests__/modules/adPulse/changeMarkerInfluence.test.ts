import {
  buildInsightRelatedChange,
  deriveChangeExperimentState,
  resolveChangeEvaluationReadiness,
  scoreChangeInfluence,
  shouldShowRelatedChange,
  type EvaluatedChangeMarkerForInfluence,
} from '../../../modules/adPulse/insights/changeMarkers/changeMarkerInfluence';
import type { ChangeMarkerEvaluation, ChangeMarkerMetricKey } from '../../../modules/adPulse/insights/changeMarkers/changeMarkerTypes';
import type { ReportSummary } from '../../../modules/adPulse/types';

function summary(overrides: Partial<ReportSummary> = {}): ReportSummary {
  return {
    spend: 50,
    impressions: 1000,
    clicks: 100,
    ctr: 10,
    cpc: 0.5,
    conversions: 5,
    conversionRate: 5,
    cpa: 10,
    instagramFollows: 0,
    costPerInstagramFollow: null,
    instagramProfileVisits: 0,
    costPerInstagramProfileVisit: null,
    newAudience: null,
    costPerNewAudience: null,
    audienceLoss: null,
    audienceLeakRate: null,
    audienceRevenue: null,
    audiencePaybackRatio: null,
    revenue: 100,
    roas: 2,
    ...overrides,
  };
}

function evaluation(overrides: Partial<ChangeMarkerEvaluation> = {}): ChangeMarkerEvaluation {
  return {
    markerId: 'marker-1',
    status: 'improved',
    summary: 'This change likely helped.',
    action: null,
    baselineSummary: null,
    readinessSummary: null,
    beforeMetrics: summary(),
    afterMetrics: summary({ ctr: 14, cpc: 0.36, clicks: 140 }),
    windowDays: 3,
    beforeDays: 3,
    afterDays: 3,
    usesPartialData: false,
    overlappingMarkerCount: 0,
    confidence: 0.74,
    ...overrides,
  };
}

function marker(overrides: Partial<EvaluatedChangeMarkerForInfluence> = {}): EvaluatedChangeMarkerForInfluence {
  return {
    id: 'marker-1',
    accountId: 'act_1',
    platform: 'meta',
    campaignId: 'campaign-1',
    subcampaignId: null,
    date: '2026-05-01',
    type: 'updated_creative',
    note: null,
    evaluation: evaluation(),
    ...overrides,
  };
}

const exactCampaignContext = {
  platform: 'meta' as const,
  externalAccountId: 'act_1',
  campaignId: 'campaign-1',
  entityLevel: 'campaign' as const,
  entityId: 'campaign-1',
  dateRange: { start: '2026-05-04', end: '2026-05-04' },
  currentSignal: 'positive' as const,
  primaryMetricKeys: ['ctr', 'costPerInstagramProfileVisit'] as ChangeMarkerMetricKey[],
};

describe('change marker influence', () => {
  it('scores an exact creative change as related to a current positive campaign signal', () => {
    const change = marker({
      evaluation: evaluation({
        afterMetrics: summary({ ctr: 14, cpc: 0.36, instagramProfileVisits: 60, costPerInstagramProfileVisit: 0.83 }),
      }),
    });
    const influence = scoreChangeInfluence(change, exactCampaignContext);
    const relatedChange = buildInsightRelatedChange(change, influence);

    expect(deriveChangeExperimentState(change.evaluation!)).toBe('likely_helped');
    expect(influence.relationship).toBe('supports_current_signal');
    expect(influence.scopeMatch).toBe('exact');
    expect(influence.influence).toBe('strong_possible_influence');
    expect(shouldShowRelatedChange(influence)).toBe(true);
    expect(relatedChange).toEqual(expect.objectContaining({
      markerId: 'marker-1',
      experimentState: 'likely_helped',
      relationship: 'supports_current_signal',
    }));
  });

  it('keeps weak-attribution audience reads separate from revenue impact', () => {
    const change = marker({
      type: 'changed_landing_page',
      evaluation: evaluation({
        beforeMetrics: summary({ instagramProfileVisits: 20, costPerInstagramProfileVisit: 2, revenue: 0, roas: 0 }),
        afterMetrics: summary({ instagramProfileVisits: 50, costPerInstagramProfileVisit: 1, revenue: 0, roas: 0 }),
      }),
    });
    const influence = scoreChangeInfluence(change, {
      ...exactCampaignContext,
      attributionQuality: 'weak',
      primaryGoal: 'audience_growth',
      primaryMetricKeys: ['instagramProfileVisits', 'costPerInstagramProfileVisit'],
    });
    const readiness = resolveChangeEvaluationReadiness({
      marker: change,
      evaluation: change.evaluation!,
      goal: 'audience_growth',
      attributionQuality: 'weak',
    });

    expect(readiness.explanation).toBe('Ready for audience-efficiency read; not ready for revenue impact.');
    expect(influence.explanation).toContain('revenue impact is still unproven');
    expect(influence.caveats).toContain('Ready for audience-efficiency read; not ready for revenue impact.');
    expect(influence.explanation).not.toMatch(/caused/i);
  });

  it('turns neutral budget increases into useful failed-to-move-metric experiments', () => {
    const change = marker({
      type: 'increased_budget',
      evaluation: evaluation({
        status: 'neutral',
        beforeMetrics: summary({ spend: 50, conversions: 5, cpa: 10 }),
        afterMetrics: summary({ spend: 80, conversions: 5, cpa: 16 }),
      }),
    });
    const influence = scoreChangeInfluence(change, exactCampaignContext);

    expect(deriveChangeExperimentState(change.evaluation!)).toBe('failed_to_move_metric');
    expect(influence.relationship).toBe('experiment_failed');
    expect(influence.explanation).toBe('Budget increase added spend without clear efficiency improvement.');
  });

  it('reduces influence when overlapping changes contaminate the read', () => {
    const clean = marker();
    const overlapping = marker({
      evaluation: evaluation({ overlappingMarkerCount: 2 }),
    });

    const cleanInfluence = scoreChangeInfluence(clean, exactCampaignContext);
    const overlappingInfluence = scoreChangeInfluence(overlapping, exactCampaignContext);

    expect(overlappingInfluence.relevanceScore).toBeLessThan(cleanInfluence.relevanceScore);
    expect(overlappingInfluence.confidenceAdjustment).toBeLessThan(0);
    expect(overlappingInfluence.caveats.join(' ')).toMatch(/overlap/i);
  });

  it('reduces influence when the rest of the account moved similarly', () => {
    const specific = marker();
    const broad = marker({
      evaluation: evaluation({
        baselineSummary: 'The rest of this account also saw CTR rise 20%, so some of this may be broader scope movement.',
      }),
    });

    const specificInfluence = scoreChangeInfluence(specific, exactCampaignContext);
    const broadInfluence = scoreChangeInfluence(broad, exactCampaignContext);

    expect(broadInfluence.relevanceScore).toBeLessThan(specificInfluence.relevanceScore);
    expect(broadInfluence.caveats.join(' ')).toMatch(/broader movement/i);
  });

  it('keeps too-early markers active with concrete readiness guidance', () => {
    const change = marker({
      evaluation: evaluation({
        status: 'too_early',
        beforeMetrics: null,
        afterMetrics: null,
        windowDays: null,
        beforeDays: null,
        afterDays: null,
        confidence: 0.24,
        platformCoverage: [{ platform: 'meta', activityDaysAfterChange: 1, isMarkerScope: true, latestActivityDate: '2026-05-02' }],
      }),
    });
    const readiness = resolveChangeEvaluationReadiness({ marker: change, evaluation: change.evaluation! });
    const influence = scoreChangeInfluence(change, exactCampaignContext);

    expect(deriveChangeExperimentState(change.evaluation!)).toBe('active_waiting_for_data');
    expect(readiness).toEqual(expect.objectContaining({
      readiness: 'needs_more_active_days',
      estimatedReadyInDays: 1,
    }));
    expect(influence.relationship).toBe('experiment_still_running');
    expect(influence.explanation).toContain('Needs 1 more active day');
  });

  it('treats markers inside the relevance window as stale rather than too old', () => {
    const staleChange = marker({ date: '2026-04-10' });
    const influence = scoreChangeInfluence(staleChange, {
      ...exactCampaignContext,
      dateRange: { start: '2026-05-10', end: '2026-05-10' },
    });

    expect(influence.timeProximity).toBe('stale');
    expect(influence.influence).not.toBe('unlikely_related');
  });

  it('marks old markers outside the relevance window as unlikely and hides them', () => {
    const oldChange = marker({ date: '2026-03-01' });
    const influence = scoreChangeInfluence(oldChange, exactCampaignContext);

    expect(influence.timeProximity).toBe('too_old');
    expect(influence.influence).toBe('unlikely_related');
    expect(shouldShowRelatedChange(influence)).toBe(false);
  });
});
