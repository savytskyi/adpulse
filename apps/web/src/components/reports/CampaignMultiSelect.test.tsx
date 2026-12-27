import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { getCampaignSelectionId } from '../../lib/reportsDashboard';
import type { CampaignRow } from '../../lib/types';
import { CampaignMultiSelect } from './CampaignMultiSelect';

function createRow(overrides: Partial<CampaignRow>): CampaignRow {
  return {
    platform: 'meta',
    accountId: 'account-1',
    accountName: 'Growth',
    campaignId: 'campaign-1',
    campaignName: 'Retargeting',
    status: 'ACTIVE',
    spend: 100,
    impressions: 1000,
    clicks: 100,
    ctr: 10,
    cpc: 1,
    cpm: 10,
    conversions: 5,
    cpa: 20,
    revenue: 250,
    roas: 2.5,
    deltas: {},
    ...overrides,
  };
}

describe('CampaignMultiSelect', () => {
  it('renders grouped options and updates selection actions', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const rows = [
      createRow({
        platform: 'meta',
        accountId: 'acc:1',
        campaignId: 'campaign/1',
        campaignName: 'Retargeting',
        spend: 180,
      }),
      createRow({
        platform: 'google',
        accountId: 'acc 2',
        campaignId: 'campaign 2',
        campaignName: 'Prospecting',
        spend: 240,
        status: 'PAUSED',
      }),
      createRow({
        platform: 'google',
        accountId: 'acc 2',
        campaignId: 'campaign 3',
        campaignName: 'Brand Search',
        spend: 90,
        status: 'REMOVED',
      }),
    ];
    const rowIds = rows.map(getCampaignSelectionId);

    const { rerender } = render(
      <CampaignMultiSelect onChange={onChange} rows={rows} selectedIds={[]} />,
    );

    expect(screen.getByRole('button', { name: 'Select campaigns' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Select campaigns' }));

    expect(screen.getByText('Meta')).toBeInTheDocument();
    expect(screen.getByText('Google')).toBeInTheDocument();
    expect(screen.getByText('0/1 selected')).toBeInTheDocument();
    expect(screen.getByText('0/2 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Retargeting/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Prospecting/ })).not.toBeChecked();
    expect(document.querySelectorAll('.campaign-multi-select__option--dimmed')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Select all' }));
    expect(onChange).toHaveBeenLastCalledWith(rowIds);

    rerender(<CampaignMultiSelect onChange={onChange} rows={rows} selectedIds={rowIds} />);

    expect(screen.getByRole('button', { name: 'All campaigns' })).toBeInTheDocument();
    expect(screen.getByText('1/1 selected')).toBeInTheDocument();
    expect(screen.getByText('2/2 selected')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onChange).toHaveBeenLastCalledWith([]);

    rerender(<CampaignMultiSelect onChange={onChange} rows={rows} selectedIds={[rowIds[0]]} />);

    expect(screen.getByRole('button', { name: '1 campaigns selected' })).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /Prospecting/ }));
    expect(onChange).toHaveBeenLastCalledWith([rowIds[0], rowIds[1]]);

    await user.click(screen.getByRole('checkbox', { name: /Retargeting/ }));
    expect(onChange).toHaveBeenLastCalledWith([]);

    const popover = document.querySelector('.campaign-multi-select__popover');
    expect(popover).not.toBeNull();

    fireEvent.pointerDown(popover!);
    fireEvent.mouseDown(document.body);

    expect(screen.queryByRole('button', { name: 'Select all' })).not.toBeInTheDocument();
  });
});
