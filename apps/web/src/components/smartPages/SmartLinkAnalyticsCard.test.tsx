import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SmartLinkAnalyticsCard } from './SmartLinkAnalyticsCard';

describe('SmartLinkAnalyticsCard', () => {
  it('renders summary metrics and all analytics breakdown tables', () => {
    render(
      <SmartLinkAnalyticsCard
        analytics={{
          pageId: 'page-1',
          currency: 'EUR',
          excludedPayments: 0,
          warnings: [],
          summary: {
            visits: 100,
            clicks: 25,
            ctr: 25,
            messagingStarts: 14,
            telegramStarts: 12,
            payments: 3,
            revenue: 49.5,
            conversionRate: 3,
            revenuePerVisitor: 0.5,
          },
          byVariant: [{ label: 'Variant A', visits: 80, clicks: 20, ctr: 25, messagingStarts: 11, telegramStarts: 9, payments: 2, revenue: 29.5, conversionRate: 2.5, revenuePerVisitor: 0.37 }],
          byCta: [{ label: 'Join Telegram', visits: 80, clicks: 20, ctr: 25, messagingStarts: 11, telegramStarts: 9, payments: 2, revenue: 29.5, conversionRate: 2.5, revenuePerVisitor: 0.37 }],
          attributionModels: [
            { model: 'community_aware', payments: 3, revenue: 49.5 },
            { model: 'linear', payments: 1.5, revenue: 24.75 },
          ],
          byUtmSource: [{ label: 'instagram', visits: 60 }],
          byUtmCampaign: [{ label: 'spring', visits: 40 }],
          byDevice: [{ label: 'mobile', events: 55 }],
        }}
      />,
    );

    expect(screen.getByText('Attribution summary')).toBeInTheDocument();
    expect(screen.getByText('Messaging starts')).toBeInTheDocument();
    expect(screen.getByText('14')).toBeInTheDocument();
    expect(screen.getAllByText('25.0%')).toHaveLength(2);
    expect(screen.getByText('Variant A')).toBeInTheDocument();
    expect(screen.getByText('Join Telegram')).toBeInTheDocument();
    expect(screen.getByText('Attribution model comparison')).toBeInTheDocument();
    expect(screen.getByText('Recommended')).toBeInTheDocument();
    expect(screen.getByText('Linear')).toBeInTheDocument();
    expect(screen.getByText('instagram')).toBeInTheDocument();
    expect(screen.getByText('spring')).toBeInTheDocument();
    expect(screen.getByText('mobile')).toBeInTheDocument();
    expect(screen.getByText('55')).toBeInTheDocument();
  });
  it('formats revenue in the response currency and shows sales it could not convert', () => {
    render(
      <SmartLinkAnalyticsCard
        analytics={{
          pageId: 'page-1',
          currency: 'GBP',
          excludedPayments: 1,
          warnings: [{ code: 'missing_fx_rate', message: 'No exchange rate for BRL/GBP.', affectedAccounts: [] }],
          summary: { visits: 3, clicks: 0, ctr: 0, telegramStarts: 0, payments: 3, revenue: 90.6, conversionRate: 100, revenuePerVisitor: 30.2 },
          byVariant: [],
          byCta: [{ label: 'Buy', visits: 1, clicks: 1, ctr: 100, telegramStarts: 0, payments: 1, revenue: null, conversionRate: 100, revenuePerVisitor: null }],
          attributionModels: [{ model: 'linear', payments: 3, revenue: 90.6 }],
          byUtmSource: [],
          byUtmCampaign: [],
          byDevice: [],
        }}
      />,
    );

    expect(screen.getAllByText('£90.60')).toHaveLength(2);
    expect(screen.queryByText(/€/)).not.toBeInTheDocument();
    expect(screen.getByText('n/a')).toBeInTheDocument();
    expect(screen.getByText('No exchange rate for BRL/GBP.')).toBeInTheDocument();
    expect(screen.getByText('1 payment is counted but not included in revenue.')).toBeInTheDocument();
  });
});
