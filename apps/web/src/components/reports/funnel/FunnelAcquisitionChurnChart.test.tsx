import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { FunnelAcquisitionChurnChart } from './FunnelAcquisitionChurnChart';
import { audienceMovementColors } from '../../../lib/dataTypePalette';

const dailyRows = [
  { date: '2026-04-01', spend: 100, newAudience: 12, audienceLoss: 3, netAudienceChange: 9, audienceTotal: 120, paymentsCount: 2, grossRevenue: 80, refunds: 0, netRevenue: 80, currency: 'USD' },
  { date: '2026-04-02', spend: 90, newAudience: 4, audienceLoss: 9, netAudienceChange: -5, audienceTotal: 115, paymentsCount: 1, grossRevenue: 40, refunds: 0, netRevenue: 40, currency: 'USD' },
];

describe('FunnelAcquisitionChurnChart', () => {
  it('renders new audience and audience loss bars with a net line', () => {
    const { container } = render(
      <FunnelAcquisitionChurnChart
        hasAudienceData
        daily={dailyRows}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Acquisition vs Churn' })).toBeInTheDocument();
    const newAudienceBars = container.querySelectorAll('rect[data-series-role="bar"][data-series-id="newAudience"]');
    expect(newAudienceBars).toHaveLength(2);
    expect(newAudienceBars[0]).toHaveAttribute('fill', audienceMovementColors.newAudience);
    expect(container.querySelectorAll('rect[data-series-role="bar"][data-series-id="audienceLoss"]')).toHaveLength(2);
    expect(container.querySelector('path[data-series-role="line"][data-series-id="netAudienceChange"]')).not.toBeNull();
  });

  it('shows tooltip details for the currently hovered day', async () => {
    const user = userEvent.setup();
    render(<FunnelAcquisitionChurnChart hasAudienceData daily={dailyRows} />);

    expect(screen.getByText('2 Apr 2026')).toBeInTheDocument();
    expect(screen.getByText('Audience movement is directional and may combine exact joins with inferred loss from audience snapshots.')).toBeInTheDocument();
    expect(screen.getAllByText('New audience').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Audience loss').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Net audience change').length).toBeGreaterThan(0);

    await user.hover(screen.getByRole('button', { name: 'Inspect 1 Apr' }));

    expect(screen.getByText('1 Apr 2026')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('9')).toBeInTheDocument();
  });
});
