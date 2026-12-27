import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { ReportScopeStatus } from '../../lib/types';
import { ReportScopeNotice } from './ReportScopeNotice';

const status: ReportScopeStatus = {
  state: 'partial', explicit: true, availableAccountIds: ['a'], blocksScheduledDelivery: true,
  message: 'Shop (Meta Ads) needs to be reconnected.',
  unavailableAccounts: [{ id: 'b', accountId: '2', name: 'Shop', platform: 'meta', reason: 'reconnect_required' }],
};

function renderNotice(overrides: Partial<ReportScopeStatus> = {}, canChange = true) {
  const onChangeScope = vi.fn();
  render(<MemoryRouter><ReportScopeNotice canChange={canChange} onChangeScope={onChangeScope} status={{ ...status, ...overrides }} /></MemoryRouter>);
  return onChangeScope;
}

describe('ReportScopeNotice', () => {
  it('names the account and changes the scope only on request', () => {
    const onChangeScope = renderNotice();
    expect(screen.getByRole('alert')).toHaveTextContent('Scheduled reports are paused');
    expect(screen.getByRole('alert')).toHaveTextContent('Shop (Meta Ads) needs to be reconnected.');
    expect(onChangeScope).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use only the available accounts' }));
    expect(onChangeScope).toHaveBeenLastCalledWith({ includedAccountIds: ['a'], includedPlatforms: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Report on all connected accounts' }));
    expect(onChangeScope).toHaveBeenLastCalledWith({ includedAccountIds: [], includedPlatforms: [] });
  });

  it('offers no narrowing without an available account and no change to a guest', () => {
    renderNotice({ availableAccountIds: [], state: 'unavailable' });
    expect(screen.queryByRole('button', { name: 'Use only the available accounts' })).toBeNull();
  });

  it('is read-only for a guest', () => {
    renderNotice({}, false);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
