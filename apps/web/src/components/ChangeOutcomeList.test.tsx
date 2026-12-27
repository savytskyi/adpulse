import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChangeOutcomeList } from './ChangeOutcomeList';
import type { ChangeMarker, MetricSummary } from '../lib/types';

function createMarker(overrides: Partial<ChangeMarker> = {}): ChangeMarker {
  return {
    id: 'marker-1',
    accountId: 'account-1',
    platform: 'meta',
    campaignId: 'campaign-1',
    subcampaignId: null,
    date: '2026-04-09',
    type: 'changed_targeting',
    typeLabel: 'Changed targeting',
    note: 'Audience expansion',
    createdAt: '2026-04-09T12:00:00.000Z',
    updatedAt: '2026-04-09T12:00:00.000Z',
    evaluation: {
      markerId: 'marker-1',
      status: 'worsened',
      summary: 'CPA worsened after this change.',
      action: 'Review or revert this change before making bigger budget moves elsewhere.',
      baselineSummary: 'The rest of this account stayed flatter on CPA, which makes this move stand out more.',
      readinessSummary: null,
      beforeMetrics: null,
      afterMetrics: null,
      windowDays: 3,
      beforeDays: 3,
      afterDays: 3,
      usesPartialData: false,
      overlappingMarkerCount: 0,
      confidence: 0.83,
    },
    ...overrides,
  };
}

function createMetricSummary(overrides: Partial<MetricSummary> = {}): MetricSummary {
  return {
    spend: 50,
    impressions: 1000,
    clicks: 100,
    ctr: 10,
    cpc: 0.5,
    conversions: 2,
    cpa: 25,
    revenue: 50,
    roas: 1,
    ...overrides,
  };
}

describe('ChangeOutcomeList', () => {
  it('shows guidance when no evaluated markers are available', () => {
    const handleLogChange = vi.fn();
    render(<ChangeOutcomeList markers={[]} onLogChange={handleLogChange} />);

    expect(screen.getByRole('heading', { name: 'Start building your business memory' })).toBeInTheDocument();
    expect(screen.getByText('Log important decisions and events so AdPulse can show what actually helped or hurt over time.')).toBeInTheDocument();
    expect(screen.getByText('Worked from another country')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ Log change' })).toBeInTheDocument();
  });

  it('distinguishes pending and failed empty states before any outcomes are visible', () => {
    const { container, rerender } = render(<ChangeOutcomeList loading markers={[]} />);

    expect(container.querySelectorAll('.insight-card-skeleton')).toHaveLength(2);
    expect(screen.queryByText('Checking recent change outcomes...')).not.toBeInTheDocument();

    rerender(<ChangeOutcomeList error="Temporary outage" markers={[]} />);

    expect(screen.getByText('Business memory is unavailable right now: Temporary outage.')).toBeInTheDocument();
  });

  it('shows outcome skeletons while refreshing', () => {
    const { container } = render(<ChangeOutcomeList loading markers={[createMarker()]} />);

    expect(container.querySelectorAll('.insight-card-skeleton')).toHaveLength(2);
    expect(screen.queryByText('Updating recent change outcomes...')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Audience expansion' })).not.toBeInTheDocument();
  });

  it('keeps visible outcomes and shows a stale warning when the latest refresh fails', () => {
    render(<ChangeOutcomeList error="Temporary outage" markers={[createMarker()]} />);

    expect(screen.getByText('Business memory may be stale: Temporary outage.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Audience expansion' })).toBeInTheDocument();
  });

  it('keeps too-early change cards visible when a recent marker has not matured yet', () => {
    render(<ChangeOutcomeList markers={[createMarker({
      evaluation: {
        markerId: 'marker-1',
        status: 'too_early',
        summary: 'Too early to judge. Needs ~2 more active days.',
        action: 'Wait for more post-change reporting days before calling this one.',
        baselineSummary: null,
        readinessSummary: 'Too early to judge. Needs ~2 more active days.',
        readiness: {
          readiness: 'needs_more_active_days',
          estimatedReadyInDays: 3,
          needed: { activeDays: 3 },
          explanation: 'Needs 3 more active days before this change can be judged.',
        },
        beforeMetrics: null,
        afterMetrics: null,
        windowDays: null,
        beforeDays: null,
        afterDays: null,
        usesPartialData: false,
        overlappingMarkerCount: 0,
        confidence: 0.24,
      },
    })]} relatedChanges={[{
      markerId: 'marker-1',
      type: 'changed_targeting',
      date: '2026-04-09',
      status: 'too_early',
      experimentState: 'active_waiting_for_data',
      influence: 'possible_influence',
      relationship: 'experiment_still_running',
      relevanceScore: 52,
      summary: 'Needs 2 more active days before this change can be judged.',
      caveats: [],
    }]} />);

    expect(screen.getByRole('heading', { name: 'Audience expansion' })).toBeInTheDocument();
    expect(screen.getByText('Testing')).toBeInTheDocument();
    expect(screen.getByText('Early signal, needs more data')).toBeInTheDocument();
    expect(screen.getByText('Low change-outcome confidence')).toBeInTheDocument();
    expect(screen.getByText('Wait for more post-change reporting days before calling this one.')).toBeInTheDocument();
    expect(screen.getAllByText('Too early to judge. Needs ~2 more active days.')).toHaveLength(1);
    expect(screen.queryByText('Needs 2 more active days before this change can be judged.')).not.toBeInTheDocument();
    expect(screen.queryByText('Needs 3 more active days before this change can be judged.')).not.toBeInTheDocument();
  });

  it('shows historical likely outcomes in business memory even without a related insight', () => {
    render(<ChangeOutcomeList currentContextAvailable markers={[createMarker({
      evaluation: {
        markerId: 'marker-1',
        status: 'improved',
        experimentState: 'likely_helped',
        summary: 'CTR improved after this change.',
        beforeMetrics: null,
        afterMetrics: null,
        windowDays: 3,
        confidence: 0.8,
      },
    })]} relatedChanges={[]} />);

    expect(screen.getByRole('heading', { name: 'What historically helped' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Audience expansion' })).toBeInTheDocument();
  });

  it('shows related changes under the hurt section', () => {
    render(<ChangeOutcomeList currentContextAvailable markers={[createMarker()]} relatedChanges={[{
      markerId: 'marker-1',
      type: 'changed_targeting',
      date: '2026-04-09',
      status: 'worsened',
      experimentState: 'likely_hurt',
      influence: 'possible_influence',
      relationship: 'supports_current_signal',
      relevanceScore: 76,
      summary: 'Performance weakened after the targeting change; this may explain the current drop.',
      caveats: ['Before-and-after correlation only.'],
    }]} />);

    expect(screen.getByRole('heading', { name: 'What historically hurt' })).toBeInTheDocument();
    expect(screen.getByText('Performance weakened after the targeting change; this may explain the current drop.')).toBeInTheDocument();
  });

  it('can show all outcomes as a newest-first business memory list', () => {
    render(<ChangeOutcomeList groupByOutcome={false} sortBy="latest" markers={[
      createMarker({
        id: 'older-marker',
        date: '2026-04-09',
        note: 'Audience expansion',
        createdAt: '2026-04-09T12:00:00.000Z',
      }),
      createMarker({
        id: 'newer-marker',
        date: '2026-04-11',
        note: 'Search headline refresh',
        createdAt: '2026-04-11T12:00:00.000Z',
        evaluation: {
          markerId: 'newer-marker',
          status: 'improved',
          summary: 'ROAS improved after this change.',
          beforeMetrics: null,
          afterMetrics: null,
          windowDays: 3,
        },
      }),
    ]} />);

    const latestChange = screen.getByRole('heading', { name: 'Search headline refresh' });
    const olderChange = screen.getByRole('heading', { name: 'Audience expansion' });
    expect(latestChange.compareDocumentPosition(olderChange) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'What historically helped' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'What historically hurt' })).not.toBeInTheDocument();
  });

  it('labels logged changes without an evaluation as needing data', () => {
    render(<ChangeOutcomeList groupByOutcome={false} sortBy="latest" markers={[createMarker({
      evaluation: null,
      note: 'Pricing change',
    })]} />);

    expect(screen.getByRole('heading', { name: 'Pricing change' })).toBeInTheDocument();
    expect(screen.getByText('Needs data')).toBeInTheDocument();
    expect(screen.getByText('Needs more data to judge')).toBeInTheDocument();
    expect(screen.getByText('This change has not been evaluated yet.')).toBeInTheDocument();
  });

  it('shows baseline context when the surrounding scope moved too', () => {
    render(<ChangeOutcomeList markers={[createMarker()]} />);

    expect(screen.getByText('The rest of this account stayed flatter on CPA, which makes this move stand out more.')).toBeInTheDocument();
  });

  it('renders before-and-after metric evidence for evaluated changes', () => {
    render(<ChangeOutcomeList markers={[createMarker({
      evaluation: {
        markerId: 'marker-1',
        status: 'improved',
        summary: 'The offer test lifted conversions and ROAS after launch.',
        action: 'Keep the offer live while validating the next traffic segment.',
        baselineSummary: null,
        readinessSummary: null,
        beforeMetrics: createMetricSummary({ conversions: 2, revenue: 50, roas: 1, cpa: 25, spend: 50 }),
        afterMetrics: createMetricSummary({ conversions: 5, revenue: 140, roas: 2.8, cpa: 14, spend: 70 }),
        windowDays: 7,
        beforeDays: 3,
        afterDays: 2,
        usesPartialData: true,
        overlappingMarkerCount: 1,
        confidence: 0.77,
      },
    })]} />);

    const details = screen.getByText('View metric details').closest('details') as HTMLDetailsElement;
    details.open = true;
    const metricList = screen.getByRole('list', { name: /Audience expansion.*metric movement/ });

    expect(screen.getByText(/over next 7 days/)).toBeInTheDocument();
    expect(screen.getByText('The offer test lifted conversions and ROAS after launch.')).toBeInTheDocument();
    expect(screen.getByText('Compared 3 of 7 reporting days before vs 2 of 7 after')).toBeInTheDocument();
    expect(screen.getByText('Sparse reporting window \u00b7 1 overlapping change')).toBeInTheDocument();
    expect(within(metricList).getByText('Conversions/day')).toBeInTheDocument();
    expect(within(metricList).getByText('2 -> 5')).toBeInTheDocument();
    expect(within(metricList).getByText('+150%')).toBeInTheDocument();
    expect(within(metricList).getByText('ROAS')).toBeInTheDocument();
    expect(within(metricList).getByText('1 -> 2.8')).toBeInTheDocument();
  });
});
