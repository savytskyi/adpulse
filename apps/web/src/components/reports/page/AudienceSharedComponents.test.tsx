import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { FunnelImpactResponse } from '../../../services/reports/funnelImpactModels';
import { AudienceChurnLeakageCard, CostPerNewAudienceCard, NetAudienceChangeCard } from './AudienceSharedComponents';

function buildResponse(isSpendPartial: boolean): FunnelImpactResponse {
  return {
    dateRange: { start: '2026-04-01', end: '2026-04-01' },
    totals: {
      spend: 100, isSpendPartial, newAudience: 10, audienceLoss: 0, netAudienceChange: 10, paymentsCount: 1, grossRevenue: 50, refunds: 0, netRevenue: 50,
      cashToSpend: null, costPerAudienceMember: isSpendPartial ? null : 10, costPerPayer: null,
    },
    daily: [],
    lagAnalysis: [],
    dataQuality: { hasSpend: true, hasAudience: true, hasPayments: true, overlappingDays: 1, confidence: 'low', attributionConfidence: 'directional', notes: [] },
  };
}

describe('CostPerNewAudienceCard', () => {
  it('shows a cost only when every account returned its spend', () => {
    const { rerender } = render(<CostPerNewAudienceCard currency="EUR" response={buildResponse(false)} />);
    expect(screen.getByText(/€10\.00/)).toBeInTheDocument();
    rerender(<CostPerNewAudienceCard currency="EUR" response={buildResponse(true)} />);
    expect(screen.queryByText(/€10\.00/)).not.toBeInTheDocument();
    expect(screen.getByText('No audience cost signal yet.')).toBeInTheDocument();
  });
});

it('does not draw a trend from dates with missing or partial audience movement', () => {
  const response = buildResponse(false);
  response.dataQuality.hasAudience = false;
  response.totals.movementStatus = 'partial';
  const baseDay = {
    spend: 10, newAudience: 2, audienceLoss: 1, netAudienceChange: 1,
    paymentsCount: 0, grossRevenue: 0, refunds: 0, netRevenue: 0, currency: 'EUR',
  };
  response.daily = [
    { ...baseDay, date: '2026-04-01', movementStatus: 'exact' },
    { ...baseDay, date: '2026-04-02', movementStatus: 'partial' },
    { ...baseDay, date: '2026-04-03', movementStatus: 'unavailable', newAudience: 0, audienceLoss: 0, netAudienceChange: 0 },
  ];

  const { container } = render(<>
    <NetAudienceChangeCard response={response} />
    <AudienceChurnLeakageCard response={response} />
  </>);
  expect(screen.getByText('Missing audience movement data.')).toBeInTheDocument();
  expect(container.querySelector('.business-mini-sparkline')).toBeNull();
});
