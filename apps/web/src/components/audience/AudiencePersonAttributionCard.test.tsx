import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AudiencePersonAttributionCard } from './AudiencePersonAttributionCard';
import type { AudiencePersonDetailResponse } from '../../lib/types';

describe('AudiencePersonAttributionCard', () => {
  it('shows attribution model revenue when credits are available', () => {
    const attributionSummary: AudiencePersonDetailResponse['attributionSummary'] = {
      firstTouch: {
        occurredAt: '2026-04-01T08:00:00.000Z',
        utmSource: 'google',
        utmMedium: 'cpc',
        utmCampaign: 'brand',
        sourceName: null,
      },
      firstPurchaseAt: '2026-04-11T12:00:00.000Z',
      timeToPurchaseDays: 10,
      modelCredits: [
        { model: 'community_aware', currency: 'USD', revenueCredit: 99, touchCount: 1 },
        { model: 'linear', currency: 'USD', revenueCredit: 99, touchCount: 2 },
      ],
    };

    render(<AudiencePersonAttributionCard attributionSummary={attributionSummary} />);

    expect(screen.getByText('First touch: google')).toBeInTheDocument();
    expect(screen.getByText('Recommended')).toBeInTheDocument();
    expect(screen.getByText(/\$99\.00 · 1 touch/)).toBeInTheDocument();
    expect(screen.getByText('Linear')).toBeInTheDocument();
    expect(screen.getByText(/\$99\.00 · 2 touches/)).toBeInTheDocument();
  });

  it('shows an empty state when no model credits exist', () => {
    render(<AudiencePersonAttributionCard attributionSummary={{
      firstTouch: null,
      firstPurchaseAt: null,
      timeToPurchaseDays: null,
      modelCredits: [],
    }} />);

    expect(screen.getByText('No model credits recorded yet.')).toBeInTheDocument();
  });
});
