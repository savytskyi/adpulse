import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DeliveryPreview } from './DeliveryPreview';

const campaignRows = Array.from({ length: 12 }, (_, index) => `Campaign ${index + 1} | Active | US$${index + 1}.00`);
const message = [
  'AdPulse operator brief / 24 Dec 2026',
  ['Campaign/ad set | Status | Spend', 'Brand | Search | Active | US$99.00', ...campaignRows].join('\n'),
  ['Payments', 'Cash payments cover the whole workspace.', 'Provider | Gross | Net', 'Stripe | US$10.00 | US$9.00'].join('\n'),
  ['Data coverage', 'Something to know.'].join('\n'),
  'Open Insights: https://adpulse.example.com/app/insights?startDate=2026-12-24',
].join('\n\n');

describe('DeliveryPreview', () => {
  const channelVariants = [[], ['email'], ['email', 'telegram'], ['email', 'telegram', 'slack']] as const;

  it.each(channelVariants.map((channels) => ({ channels })))(
    'points to the other report tabs with $channels configured', ({ channels }) => {
      render(<DeliveryPreview channels={[...channels]} message={message} />);
      expect(screen.getByText(/Open the other report tabs for detailed results\./)).toBeVisible();
    },
  );

  it('shows campaign rows as a short table that can be expanded', () => {
    render(<DeliveryPreview message={message} />);
    const table = within(screen.getByRole('region', { name: 'Campaign/ad set table' }));

    expect(table.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Campaign/ad set', 'Status', 'Spend']);
    expect(table.getAllByRole('row')).toHaveLength(11);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 13 rows' }));
    expect(table.getAllByRole('row')).toHaveLength(14);
  });

  it('keeps a separator inside a campaign name out of the other columns', () => {
    render(<DeliveryPreview message={message} />);
    const row = screen.getByRole('cell', { name: 'Brand | Search' }).closest('tr') as HTMLElement;
    expect(within(row).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['Brand | Search', 'Active', 'US$99.00']);
  });

  it('titles tables and notes, and turns the insights address into a link', () => {
    const { container } = render(<DeliveryPreview message={message} />);
    expect(screen.getByRole('region', { name: 'Payments table' })).toBeInTheDocument();
    expect(screen.getByText('Cash payments cover the whole workspace.')).toBeInTheDocument();
    expect(screen.getByText('Data coverage')).toHaveClass('delivery-preview__section-title');
    expect(screen.getByRole('link', { name: 'Open Insights' })).toHaveAttribute('href', 'https://adpulse.example.com/app/insights?startDate=2026-12-24');
    expect(container.textContent).not.toContain('https://');
  });
});
