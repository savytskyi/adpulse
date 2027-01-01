import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderDataSummary, WorkspaceSummary } from '../../lib/types';
import { WorkspaceDataPanel } from './WorkspaceDataPanel';

const { api } = vi.hoisted(() => ({ api: { listProviderData: vi.fn(), deleteProviderData: vi.fn(), deleteWorkspace: vi.fn() } }));
vi.mock('../../lib/api', () => ({ workspaceApi: api }));
vi.mock('../../lib/telemetry', () => ({ trackEvent: vi.fn(), captureFrontendException: vi.fn() }));

const workspace = (id: string, name: string) => ({ id, name } as WorkspaceSummary);
const entry = (provider: string, extra: Partial<ProviderDataSummary> = {}): ProviderDataSummary => ({
  provider, label: provider, connected: false, rows: 5, policy: { basis: 'official', url: null, maxAgeDays: null }, holdsFinancialRecords: false,
  manualRevocation: null, deletion: null, ...extra,
});
const onDeleted = vi.fn();
const show = (value = workspace('w1', 'Shop')) => <WorkspaceDataPanel onDeleted={onDeleted} token="t" workspace={value} />;

beforeEach(() => {
  vi.resetAllMocks();
  onDeleted.mockResolvedValue(undefined);
  api.listProviderData.mockResolvedValue([
    entry('Google Ads', { connected: true }), entry('Shopify', { holdsFinancialRecords: true }),
    entry('YouTube', { deletion: { startsAt: '2099-01-02T12:00:00.000Z', dueAt: '2099-01-08T12:00:00.000Z', onHold: false } }),
  ]);
  api.deleteProviderData.mockResolvedValue({ message: 'Deletion started' });
});

describe('WorkspaceDataPanel', () => {
  it('offers deletion only after a disconnect, and asks again before it deletes payment records', async () => {
    const user = userEvent.setup();
    render(show());
    expect(await screen.findByRole('button', { name: 'Delete Google Ads data' })).toBeDisabled();
    expect(screen.getByText(/Deletion starts on .* and ends by /)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete Shopify data' }));
    expect(screen.getByText(/This includes payment records/)).toBeInTheDocument();
    expect(api.deleteProviderData).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Delete permanently' }));
    await waitFor(() => expect(api.deleteProviderData).toHaveBeenCalledWith('t', 'w1', 'Shopify'));
    expect(api.listProviderData).toHaveBeenCalledTimes(2);
  });

  it('deletes the workspace only after its exact name, and lists the access that is still open', async () => {
    const user = userEvent.setup();
    api.deleteWorkspace.mockResolvedValue({ revocations: [
      { provider: 'reddit', label: 'Reddit Ads', outcome: 'revoked', manualRevocation: null },
      { provider: 'meta', label: 'Meta Ads', outcome: 'check', manualRevocation: 'Open Business integrations.' },
      { provider: 'linkedin', label: 'LinkedIn', outcome: 'manual', manualRevocation: 'Open Permitted services.' },
    ] });
    render(show());
    const button = await screen.findByRole('button', { name: 'Delete workspace' });
    await user.type(screen.getByLabelText('Type the workspace name to confirm'), 'Sho');
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText('Type the workspace name to confirm'), 'p');
    await user.type(screen.getByLabelText(/Password for workspace deletion/), 'secret');
    await user.click(button);

    const notice = await screen.findByRole('status');
    expect(within(notice).getByText(/Open Permitted services/)).toBeInTheDocument();
    expect(notice).toHaveTextContent(/Meta Ads:.*only when nobody needs it any more\. Open Business integrations/);
    expect(notice).not.toHaveTextContent('Reddit Ads');
    expect(api.deleteWorkspace).toHaveBeenCalledWith('t', 'w1', { name: 'Shop', password: 'secret' });
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });

  it('shows a refusal, and clears the confirmation when another workspace is selected', async () => {
    const user = userEvent.setup();
    api.deleteWorkspace.mockRejectedValue(new Error('Cancel the AdPulse subscription first'));
    const view = render(show());
    await user.type(await screen.findByLabelText('Type the workspace name to confirm'), 'Shop');
    await user.click(screen.getByRole('button', { name: 'Delete workspace' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Cancel the AdPulse subscription first');
    expect(onDeleted).not.toHaveBeenCalled();

    view.rerender(show(workspace('w2', 'Shop')));
    expect(await screen.findByLabelText('Type the workspace name to confirm')).toHaveValue('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(api.listProviderData).toHaveBeenLastCalledWith('t', 'w2');
  });
});
