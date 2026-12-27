import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CampaignRow, CoreFunnelDashboardResponse } from '../../../lib/types';
import { FlowBlock } from './FlowBlock';
import { FunnelBlock } from './FunnelBlock';

const response = {
  currency: 'EUR',
  dateRange: { startDate: '2026-04-01', endDate: '2026-04-07' },
  stages: [
    { key: 'spend', label: 'Ad Spend', value: 1000, type: 'currency', breakdown: [] },
    { key: 'intentSignals', label: 'Intent signals', value: 4000, type: 'number', breakdown: [] },
    { key: 'audience', label: 'Audience', value: 200, type: 'number', breakdown: [] },
    { key: 'payments', label: 'Net cash revenue', value: 5000, type: 'currency', breakdown: [] },
  ],
  ratios: { cashToSpend: 5 },
  timeseries: [],
  insights: [],
} as unknown as CoreFunnelDashboardResponse;

function renderFlow(payerCount: number | null) {
  render(<FlowBlock displaySummary={{ conversions: 400 }} error={null} loading={false} payerCount={payerCount} response={response} rows={[]} />);
  return (label: string) => within(screen.getByText(label).closest('article') as HTMLElement);
}

describe('FlowBlock payer figures', () => {
  it('divides by the unique payers from payments', () => {
    const card = renderFlow(20);
    expect(card('Net cash per payer').getByText('€250')).toBeInTheDocument();
    expect(card('Cost per Paying Customer').getByText('€50.00')).toBeInTheDocument();
  });

  it('does not count ad conversions or leads as payers', () => {
    const card = renderFlow(null);
    expect(card('Net cash per payer').getByText('n/a')).toBeInTheDocument();
    expect(card('Cost per Paying Customer').getByText('n/a')).toBeInTheDocument();
  });
});

describe('reports without a valid date range', () => {
  it('asks for a date range instead of connections', () => {
    render(
      <>
        <FlowBlock displaySummary={{}} error={null} isRangeValid={false} loading={false} payerCount={null} response={null} rows={[]} />
        <FunnelBlock error={null} isRangeValid={false} loading={false} response={null} />
      </>,
    );
    expect(screen.getByText('Choose a valid date range to see your flow.')).toBeInTheDocument();
    expect(screen.getByText('Choose a valid date range to see your funnel.')).toBeInTheDocument();
    expect(screen.queryByText(/^Connect /)).not.toBeInTheDocument();
  });
});

describe('FlowBlock channel column', () => {
  const channelResponse = {
    ...response,
    stages: response.stages.map((stage) => stage.key === 'audience'
      ? { ...stage, breakdown: [{ source: 'instagram', value: 150 }, { source: 'telegram', value: 50 }] }
      : stage.key === 'payments' ? { ...stage, breakdown: [{ source: 'stripe', value: 4000 }, { source: 'stripe:not_attributed', value: 1000 }] } : stage),
    flowLinks: [
      { sourceStage: 'audience', targetStage: 'payments', source: 'instagram', target: 'stripe', value: 4000 },
      { sourceStage: 'audience', targetStage: 'payments', source: 'not_attributed', target: 'stripe:not_attributed', value: 1000 },
    ],
  } as unknown as CoreFunnelDashboardResponse;
  const row = {
    platform: 'meta', accountId: 'account-1', accountName: 'Account', campaignId: 'campaign-1', campaignName: 'Launch to instagram',
    status: 'ACTIVE', spend: 1000, impressions: 1, clicks: 1, conversions: 400, revenue: 4000,
  } as unknown as CampaignRow;

  it('counts one thing, and its total is the sum of the channels', () => {
    const { container } = render(<FlowBlock displaySummary={{ conversions: 400 }} error={null} loading={false} payerCount={null} response={channelResponse} rows={[row]} />);
    const labels = Array.from(container.querySelectorAll('.adpulse-flow-node')).map((node) => node.getAttribute('aria-label'));

    expect(screen.getByText('Audience growth')).toBeInTheDocument();
    expect(screen.getByText('200')).toBeInTheDocument();
    expect(labels).toEqual(expect.arrayContaining(['Instagram: 150, 75%', 'Telegram: 50, 25%', 'Not Attributed: No count, €1,000 in sales']));
  });
});
