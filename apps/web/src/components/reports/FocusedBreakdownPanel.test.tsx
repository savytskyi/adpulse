import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FocusedBreakdownPanel } from './FocusedBreakdownPanel';

describe('FocusedBreakdownPanel', () => {
  it('uses audience-growth labels and keeps ad peers scoped to the same ad set', () => {
    render(
      <FocusedBreakdownPanel
        costMetric="costPerInstagramFollow"
        costMetricLabel="cost per follower"
        currency="EUR"
        error={null}
        focusEntityId="ad-1"
        focusLabel="Creator Reel A"
        loading={false}
        primaryMetric="instagramFollows"
        primaryResultLabel="Followers"
        response={{
          startDate: '2026-04-10',
          endDate: '2026-04-10',
          rows: [
            {
              platform: 'meta',
              accountId: 'meta-1',
              accountName: 'Meta Main',
              entityLevel: 'ad',
              entityLabel: 'ad',
              entityId: 'ad-1',
              entityName: 'Creator Reel A',
              adSetId: 'adset-1',
              adSetName: 'Warm Audience',
              campaignId: 'camp-1',
              campaignName: 'Creator Growth',
              status: 'ACTIVE',
              spend: 12,
              impressions: 1000,
              clicks: 60,
              ctr: 6,
              cpc: 0.2,
              cpm: 12,
              conversions: 4,
              cpa: 3,
              instagramFollows: 4,
              costPerInstagramFollow: 3,
              revenue: null,
              roas: null,
            },
            {
              platform: 'meta',
              accountId: 'meta-1',
              accountName: 'Meta Main',
              entityLevel: 'ad',
              entityLabel: 'ad',
              entityId: 'ad-2',
              entityName: 'Creator Reel B',
              adSetId: 'adset-1',
              adSetName: 'Warm Audience',
              campaignId: 'camp-1',
              campaignName: 'Creator Growth',
              status: 'ACTIVE',
              spend: 8,
              impressions: 800,
              clicks: 40,
              ctr: 5,
              cpc: 0.2,
              cpm: 10,
              conversions: 2,
              cpa: 4,
              instagramFollows: 2,
              costPerInstagramFollow: 4,
              revenue: null,
              roas: null,
            },
            {
              platform: 'meta',
              accountId: 'meta-1',
              accountName: 'Meta Main',
              entityLevel: 'ad',
              entityLabel: 'ad',
              entityId: 'ad-3',
              entityName: 'Other Ad',
              adSetId: 'adset-2',
              adSetName: 'Cold Audience',
              campaignId: 'camp-1',
              campaignName: 'Creator Growth',
              status: 'ACTIVE',
              spend: 6,
              impressions: 500,
              clicks: 25,
              ctr: 5,
              cpc: 0.24,
              cpm: 12,
              conversions: 1,
              cpa: 6,
              instagramFollows: 1,
              costPerInstagramFollow: 6,
              revenue: null,
              roas: null,
            },
          ],
        }}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Focused ad details' })).toBeInTheDocument();
    expect(screen.getAllByText('Followers')[0]).toBeInTheDocument();
    expect(screen.getAllByText('cost per follower')[0]).toBeInTheDocument();
    expect(screen.getByText(/Creator Reel A generated .*4 followers, and cost per follower .*3\.00/i)).toBeInTheDocument();
    expect(screen.getByText('Creator Reel B')).toBeInTheDocument();
    expect(screen.queryByText('Other Ad')).not.toBeInTheDocument();
  });

  it('keeps conversion metrics primary for non-audience-growth focused breakdowns even when follow data exists', () => {
    render(
      <FocusedBreakdownPanel
        costMetric="cpa"
        costMetricLabel="CPA"
        currency="EUR"
        error={null}
        focusEntityId="adset-1"
        focusLabel="Warm Audience"
        loading={false}
        primaryMetric="conversions"
        primaryResultLabel="Conversions"
        response={{
          startDate: '2026-04-10',
          endDate: '2026-04-10',
          rows: [
            {
              platform: 'meta',
              accountId: 'meta-1',
              accountName: 'Meta Main',
              entityLevel: 'adset',
              entityLabel: 'ad set',
              entityId: 'adset-1',
              entityName: 'Warm Audience',
              campaignId: 'camp-1',
              campaignName: 'Creator Growth',
              status: 'ACTIVE',
              spend: 40,
              impressions: 4000,
              clicks: 200,
              ctr: 5,
              cpc: 0.2,
              cpm: 10,
              conversions: 3,
              cpa: 13.33,
              instagramFollows: 8,
              costPerInstagramFollow: 5,
              revenue: 120,
              roas: 3,
            },
          ],
        }}
      />,
    );

    expect(screen.getByText(/Warm Audience generated .*3 conversions, and ROAS 3/i)).toBeInTheDocument();
    expect(screen.getByText('Conversions')).toBeInTheDocument();
  });
});
