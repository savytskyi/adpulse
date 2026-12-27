import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BusinessHeroMetricStrip, BusinessMiniSparkline, SecondaryMetricGrid } from './BusinessMetricCards';

describe('BusinessMiniSparkline', () => {
  it('keeps zero-value full-bleed lines above the bottom edge', () => {
    const { container } = render(<BusinessMiniSparkline fullBleed tone="blue" values={[0, 0, 0]} />);

    const linePath = container.querySelector('.business-mini-sparkline__line')?.getAttribute('d');
    const yCoordinate = Number(linePath?.match(/^M \d+\.\d (\d+\.\d)/)?.[1]);

    expect(yCoordinate).toBeLessThan(82);
  });

  it('keeps pending payment-backed cards as skeletons while signal-backed cards render', () => {
    render(
      <BusinessHeroMetricStrip
        audienceCalculationMode="new_audience"
        comparisonLabel="previous period"
        coreFunnelResponse={null}
        currency="EUR"
        daily={[{ spend: 150, newAudience: 15, netAudienceChange: 12, netRevenue: 0, paymentsCount: 0 }]}
        displayMetricDeltas={{}}
        hasAudienceData
        hasPaymentsData={false}
        hasSignalsData
        loadingSources={{ payments: true }}
        totals={{
          spend: 150,
          newAudience: 15,
          audienceLoss: 3,
          netAudienceChange: 12,
          paymentsCount: 0,
          grossRevenue: 0,
          refunds: 0,
          netRevenue: 0,
          cashToSpend: 0,
          costPerAudienceMember: 10,
          costPerPayer: null,
        }}
      />,
    );

    const spendCard = screen.getByText('Total Spend').closest('article') as HTMLElement;
    const netReceivedCard = screen.getByText('Net Received').closest('article') as HTMLElement;

    expect(within(spendCard).getByText('€150')).toBeInTheDocument();
    expect(spendCard).not.toHaveAttribute('aria-busy', 'true');
    expect(netReceivedCard).toHaveAttribute('aria-busy', 'true');
    expect(netReceivedCard.querySelector('.loading-skeleton--value')).not.toBeNull();
    expect(within(netReceivedCard).queryByText('n/a')).not.toBeInTheDocument();
  });

  it('labels measured cash without claiming a trend when part of the period is unverified', () => {
    render(
      <BusinessHeroMetricStrip
        audienceCalculationMode="new_audience"
        comparisonLabel="previous period"
        coreFunnelResponse={null}
        currency="EUR"
        daily={[{ netRevenue: 20 }, { netRevenue: 40 }]}
        displayMetricDeltas={{}}
        hasAudienceData={false}
        hasPaymentsData
        hasSignalsData={false}
        totals={{
          spend: null,
          newAudience: 0,
          audienceLoss: 0,
          netAudienceChange: 0,
          paymentsCount: 2,
          grossRevenue: 60,
          refunds: 0,
          netRevenue: 60,
          cashToSpend: null,
          costPerAudienceMember: null,
          costPerPayer: null,
          cashAvailability: {
            state: 'partial',
            data: 'partial',
            configuredCount: 2,
            connectedCount: 2,
            measuredMovements: 2,
            excludedMovements: 0,
            uncoveredProviders: ['shopify'],
          },
        }}
      />,
    );

    const netReceivedCard = screen.getByText('Net Received').closest('article') as HTMLElement;
    expect(within(netReceivedCard).getByText('€60.00')).toBeInTheDocument();
    expect(within(netReceivedCard).getByText('Partial coverage. Net received includes measured cash only.')).toBeInTheDocument();
  });

  it('renders Domain Rating as a secondary Business Impact card with a sparkline', () => {
    const { container } = render(
      <SecondaryMetricGrid
        audienceCalculationMode="new_audience"
        comparisonLabel="previous period"
        currency="EUR"
        daily={[{ spend: 150, newAudience: 15, audienceLoss: 2, netAudienceChange: 13, netRevenue: 120, paymentsCount: 2, uniquePayers: 2 }]}
        domainRatingResponse={{
          change: null,
          configured: true,
          latest: { date: '2026-06-11', fetchedAt: '2026-06-11T12:00:00.000Z', rating: 42.4 },
          points: [{ date: '2026-06-11', rating: 42.4 }],
          target: 'example.com',
        }}
        hasAudienceData
        hasPaymentsData
        hasSignalsData
        totals={{
          spend: 150,
          newAudience: 15,
          audienceLoss: 2,
          netAudienceChange: 13,
          paymentsCount: 2,
          uniquePayers: 2,
          grossRevenue: 120,
          refunds: 0,
          netRevenue: 120,
          cashToSpend: 0.8,
          costPerAudienceMember: 10,
          costPerPayer: 75,
        }}
      />,
    );

    const card = screen.getByText('Domain Rating').closest('article') as HTMLElement;

    expect(card).toHaveClass('business-metric-card--secondary');
    expect(within(card).getByText('42.4')).toBeInTheDocument();
    expect(within(card).getByText('First reading saved')).toBeInTheDocument();
    expect(within(card).getByText('Ahrefs rating for example.com')).toBeInTheDocument();
    expect(card.querySelector('.business-mini-sparkline__line')).not.toBeNull();
    expect(container.querySelectorAll('.business-secondary-metric-grid > .business-metric-card')).toHaveLength(4);
  });
});
