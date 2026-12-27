import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildReportAccountSelection } from '../lib/reportAccounts';
import { buildCampaignSelectionKey } from '../lib/reportsDashboard';
import type { ChangeMarker, ChangeMarkerCampaignOption } from '../lib/types';
import { useReportChangeMarkers } from './useReportChangeMarkers';

const { adPulseApiMock, captureFrontendExceptionMock, trackEventMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    listChangeMarkerCampaigns: vi.fn(),
    createChangeMarker: vi.fn(),
    updateChangeMarker: vi.fn(),
    deleteChangeMarker: vi.fn(),
  },
  captureFrontendExceptionMock: vi.fn(),
  trackEventMock: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  adPulseApi: adPulseApiMock,
}));

vi.mock('../lib/telemetry', () => ({
  captureFrontendException: captureFrontendExceptionMock,
  trackEvent: trackEventMock,
}));

function createMarker(overrides: Partial<ChangeMarker> = {}): ChangeMarker {
  return {
    id: 'marker-1',
    accountId: null,
    platform: null,
    campaignId: null,
    subcampaignId: null,
    date: '2026-04-12',
    type: 'changed_landing_page',
    typeLabel: 'Changed landing page',
    note: null,
    createdAt: '2026-04-12T08:00:00.000Z',
    updatedAt: '2026-04-12T08:00:00.000Z',
    evaluation: null,
    ...overrides,
  };
}

type ReportChangeMarkersHookProps = Parameters<typeof useReportChangeMarkers>[0];

function buildReportChangeMarkersProps(options: Partial<ReportChangeMarkersHookProps> = {}): ReportChangeMarkersHookProps {
  return {
    canWrite: options.canWrite,
    selectedAccountId: options.selectedAccountId ?? 'all',
    selectedPlatform: options.selectedPlatform ?? 'all',
    token: options.token === undefined ? 'token-1' : options.token,
    workspaceId: options.workspaceId === undefined ? 'workspace-1' : options.workspaceId,
  };
}

function renderReportChangeMarkers(options: Partial<ReportChangeMarkersHookProps> = {}) {
  return renderHook((props: ReportChangeMarkersHookProps) => useReportChangeMarkers(props), {
    initialProps: buildReportChangeMarkersProps(options),
  });
}

describe('useReportChangeMarkers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adPulseApiMock.listChangeMarkerCampaigns.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates a global marker with trimmed note semantics and refreshes the active marker state', async () => {
    const savedMarker = createMarker({ id: 'marker-global', type: 'paused_campaign' });
    adPulseApiMock.createChangeMarker.mockResolvedValueOnce(savedMarker);
    const { result } = renderReportChangeMarkers();

    act(() => {
      result.current.openMarkerComposer('2026-04-12');
    });
    act(() => {
      result.current.setMarkerFormState((current) => ({
        ...current,
        category: '',
        note: '   ',
        type: 'paused_campaign',
      }));
    });
    await act(async () => {
      await result.current.handleSaveMarker(null);
    });

    expect(adPulseApiMock.createChangeMarker).toHaveBeenCalledWith('token-1', {
      date: '2026-04-12',
      type: 'paused_campaign',
      category: null,
      note: null,
    }, 'workspace-1');
    expect(trackEventMock).toHaveBeenCalledWith('change_marker_created', { type: 'paused_campaign' });
    expect(result.current.activeMarkerDraft).toBe(savedMarker);
    expect(result.current.activeMarkerId).toBe('marker-global');
    expect(result.current.markerActionMessage).toBe('Change saved.');
    expect(result.current.markerRefreshKey).toBe(1);
    expect(result.current.pendingMarkerDate).toBeNull();
  });

  it('asks what changed instead of saving an "Other" change without a note', async () => {
    const { result } = renderReportChangeMarkers();

    act(() => {
      result.current.openMarkerComposer('2026-04-12');
    });
    act(() => {
      result.current.setMarkerFormState((current) => ({ ...current, note: '   ', type: 'other' }));
    });
    await act(async () => {
      await result.current.handleSaveMarker(null);
    });

    expect(adPulseApiMock.createChangeMarker).not.toHaveBeenCalled();
    expect(result.current.markerActionError).toBe('Describe what changed, or choose a change type.');
    expect(result.current.pendingMarkerDate).toBe('2026-04-12');
  });

  it('blocks read-only guests from creating, editing, or deleting markers', async () => {
    const marker = createMarker();
    const { result } = renderReportChangeMarkers({ canWrite: false });

    act(() => {
      result.current.openMarkerComposer('2026-04-12');
    });
    expect(result.current.markerActionError).toBe('Only the workspace owner can change report markers.');
    expect(result.current.pendingMarkerDate).toBeNull();

    act(() => {
      result.current.beginMarkerEdit(marker);
    });
    expect(result.current.markerActionError).toBe('Only the workspace owner can change report markers.');
    expect(result.current.editingMarker).toBe(false);

    await act(async () => {
      await result.current.handleSaveMarker(null);
    });
    await act(async () => {
      await result.current.handleDeleteMarker(marker);
    });

    expect(adPulseApiMock.createChangeMarker).not.toHaveBeenCalled();
    expect(adPulseApiMock.updateChangeMarker).not.toHaveBeenCalled();
    expect(adPulseApiMock.deleteChangeMarker).not.toHaveBeenCalled();
  });

  it('builds a campaign-scoped payload from the loaded campaign options', async () => {
    const campaign: ChangeMarkerCampaignOption = {
      platform: 'linkedin',
      accountId: 'account:west',
      accountName: 'West Account',
      campaignId: 'urn:li:sponsoredCampaign:456',
      campaignName: 'Launch Campaign',
      status: 'ACTIVE',
    };
    const savedMarker = createMarker({
      id: 'marker-campaign',
      accountId: campaign.accountId,
      platform: campaign.platform,
      campaignId: campaign.campaignId,
      note: 'Launch offer',
      type: 'updated_creative',
    });
    adPulseApiMock.listChangeMarkerCampaigns.mockResolvedValueOnce([campaign]);
    adPulseApiMock.createChangeMarker.mockResolvedValueOnce(savedMarker);
    const { result } = renderReportChangeMarkers();

    await waitFor(() => {
      expect(result.current.changeMarkerCampaigns).toEqual([campaign]);
    });
    expect(adPulseApiMock.listChangeMarkerCampaigns).toHaveBeenCalledWith('token-1', 'workspace-1');
    act(() => {
      result.current.openMarkerComposer('2026-04-13');
    });
    act(() => {
      result.current.setMarkerFormState((current) => ({
        ...current,
        campaignId: buildCampaignSelectionKey(campaign.platform, campaign.accountId, campaign.campaignId),
        note: '  Launch offer  ',
        scope: 'campaign',
        type: 'updated_creative',
      }));
    });
    await act(async () => {
      await result.current.handleSaveMarker(null);
    });

    expect(adPulseApiMock.createChangeMarker).toHaveBeenCalledWith('token-1', {
      accountId: 'account:west',
      platform: 'linkedin',
      campaignId: 'urn:li:sponsoredCampaign:456',
      date: '2026-04-13',
      type: 'updated_creative',
      category: 'marketing',
      note: 'Launch offer',
    }, 'workspace-1');
    expect(result.current.activeMarkerDraft).toBe(savedMarker);
    expect(result.current.markerActionError).toBeNull();
  });

  it('falls back to the selected report account and platform for account-scoped markers', async () => {
    adPulseApiMock.createChangeMarker.mockResolvedValueOnce(createMarker({
      accountId: 'account-1',
      platform: 'google',
      note: 'Account-only change',
    }));
    const { result } = renderReportChangeMarkers({
      selectedAccountId: 'account-1',
      selectedPlatform: 'google',
    });

    act(() => {
      result.current.openMarkerComposer('2026-04-14');
    });
    act(() => {
      result.current.setMarkerFormState((current) => ({
        ...current,
        note: 'Account-only change',
        scope: 'account',
      }));
    });
    await act(async () => {
      await result.current.handleSaveMarker(null);
    });

    expect(adPulseApiMock.createChangeMarker).toHaveBeenCalledWith('token-1', {
      accountId: 'account-1',
      platform: 'google',
      date: '2026-04-14',
      type: 'changed_landing_page',
      category: 'marketing',
      note: 'Account-only change',
    }, 'workspace-1');
    expect(result.current.markerActionError).toBeNull();
  });

  it('builds account-scoped payloads from explicit account selections when report filters are broad', async () => {
    adPulseApiMock.createChangeMarker.mockResolvedValueOnce(createMarker({
      id: 'marker-account',
      accountId: 'account:west',
      platform: 'tiktok',
      note: 'Account change',
    }));
    const { result } = renderReportChangeMarkers();

    act(() => {
      result.current.openMarkerComposer('2026-04-16');
    });
    act(() => {
      result.current.setMarkerFormState((current) => ({
        ...current,
        accountSelection: buildReportAccountSelection('tiktok', 'account:west'),
        note: 'Account change',
        scope: 'account',
      }));
    });
    await act(async () => {
      await result.current.handleSaveMarker(null);
    });

    expect(adPulseApiMock.createChangeMarker).toHaveBeenCalledWith('token-1', {
      accountId: 'account:west',
      platform: 'tiktok',
      date: '2026-04-16',
      type: 'changed_landing_page',
      category: 'marketing',
      note: 'Account change',
    }, 'workspace-1');
    expect(result.current.markerActionError).toBeNull();
  });

  it('reloads campaign options and clears active marker state when the workspace changes', async () => {
    const campaign: ChangeMarkerCampaignOption = {
      platform: 'meta',
      accountId: 'account-1',
      accountName: 'Primary Account',
      campaignId: 'campaign-1',
      campaignName: 'Workspace Campaign',
      status: 'ACTIVE',
    };
    const marker = createMarker({ id: 'marker-workspace-1' });
    adPulseApiMock.listChangeMarkerCampaigns
      .mockResolvedValueOnce([campaign])
      .mockReturnValue(new Promise(() => undefined));
    const { result, rerender } = renderReportChangeMarkers({ workspaceId: 'workspace-1' });

    await waitFor(() => {
      expect(result.current.changeMarkerCampaigns).toEqual([campaign]);
    });
    act(() => {
      result.current.beginMarkerEdit(marker);
    });
    expect(result.current.activeMarkerId).toBe('marker-workspace-1');

    rerender(buildReportChangeMarkersProps({ workspaceId: 'workspace-2' }));

    await waitFor(() => expect(result.current.activeMarkerId).toBeNull());
    expect(result.current.activeMarkerDraft).toBeNull();
    expect(result.current.editingMarker).toBe(false);
    expect(result.current.changeMarkerCampaigns).toEqual([]);
    expect(adPulseApiMock.listChangeMarkerCampaigns).toHaveBeenLastCalledWith('token-1', 'workspace-2');
  });

  it('validates date, campaign, and account input before sending a save request', async () => {
    const { result } = renderReportChangeMarkers();

    await act(async () => {
      await result.current.handleSaveMarker(null);
    });
    expect(result.current.markerActionError).toBe('Choose a date for this change');

    act(() => {
      result.current.openMarkerComposer('2026-04-15');
    });
    act(() => {
      result.current.setMarkerFormState((current) => ({
        ...current,
        campaignId: '',
        scope: 'campaign',
      }));
    });
    await act(async () => {
      await result.current.handleSaveMarker(null);
    });
    expect(result.current.markerActionError).toBe('Choose a campaign or switch this change to global');

    act(() => {
      result.current.setMarkerFormState((current) => ({
        ...current,
        campaignId: 'missing-campaign',
        scope: 'campaign',
      }));
    });
    await act(async () => {
      await result.current.handleSaveMarker(null);
    });
    expect(result.current.markerActionError).toBe('Choose a valid campaign before saving this change');

    act(() => {
      result.current.setMarkerFormState((current) => ({
        ...current,
        accountSelection: 'all',
        scope: 'account',
      }));
    });
    await act(async () => {
      await result.current.handleSaveMarker(null);
    });
    expect(result.current.markerActionError).toBe('Choose a valid existing account before saving this change');
    expect(adPulseApiMock.createChangeMarker).not.toHaveBeenCalled();
    expect(trackEventMock).not.toHaveBeenCalled();
  });

  it('updates the active marker draft when editing an existing marker', async () => {
    const originalMarker = createMarker({
      id: 'marker-1',
      accountId: 'account-1',
      platform: 'google',
      note: 'Old note',
      type: 'changed_offer',
    });
    const updatedMarker = createMarker({
      ...originalMarker,
      note: 'New note',
    });
    adPulseApiMock.updateChangeMarker.mockResolvedValueOnce(updatedMarker);
    const { result } = renderReportChangeMarkers();

    act(() => {
      result.current.beginMarkerEdit(originalMarker);
    });
    act(() => {
      result.current.setMarkerFormState((current) => ({
        ...current,
        note: '  New note  ',
      }));
    });
    await act(async () => {
      await result.current.handleSaveMarker(originalMarker);
    });

    expect(adPulseApiMock.updateChangeMarker).toHaveBeenCalledWith('token-1', 'marker-1', {
      accountId: 'account-1',
      platform: 'google',
      date: '2026-04-12',
      type: 'changed_offer',
      category: null,
      note: 'New note',
    }, 'workspace-1');
    expect(trackEventMock).toHaveBeenCalledWith('change_marker_updated', { type: 'changed_offer' });
    expect(result.current.editingMarker).toBe(false);
    expect(result.current.activeMarkerDraft).toBe(updatedMarker);
    expect(result.current.markerActionMessage).toBe('Change updated.');
  });

  it('surfaces save failures without closing the composer or reporting success', async () => {
    adPulseApiMock.createChangeMarker.mockRejectedValueOnce(new Error('Create failed'));
    const { result } = renderReportChangeMarkers();

    act(() => {
      result.current.openMarkerComposer('2026-04-17');
    });
    act(() => {
      result.current.setMarkerFormState((current) => ({
        ...current,
        note: 'Offer changed',
        type: 'changed_offer',
      }));
    });
    await act(async () => {
      await result.current.handleSaveMarker(null);
    });

    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(
      expect.any(Error),
      { area: 'change_marker_create' },
    );
    expect(trackEventMock).not.toHaveBeenCalledWith('change_marker_created', expect.anything());
    expect(result.current.pendingMarkerDate).toBe('2026-04-17');
    expect(result.current.activeMarkerDraft).toBeNull();
    expect(result.current.markerActionError).toBe('Create failed');
    expect(result.current.markerActionMessage).toBeNull();
    expect(result.current.markerActionLoading).toBe('idle');
  });

  it('deletes a confirmed marker and clears the active marker state', async () => {
    const marker = createMarker({ id: 'marker-delete', note: 'Delete me' });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    adPulseApiMock.deleteChangeMarker.mockResolvedValueOnce(undefined);
    const { result } = renderReportChangeMarkers();

    act(() => {
      result.current.beginMarkerEdit(marker);
    });
    await act(async () => {
      await result.current.handleDeleteMarker(marker);
    });

    expect(confirmSpy).toHaveBeenCalledWith('Delete this change marker?');
    expect(adPulseApiMock.deleteChangeMarker).toHaveBeenCalledWith('token-1', 'marker-delete', 'workspace-1');
    expect(trackEventMock).toHaveBeenCalledWith('change_marker_deleted', { markerId: 'marker-delete' });
    expect(result.current.editingMarker).toBe(false);
    expect(result.current.activeMarkerId).toBeNull();
    expect(result.current.activeMarkerDraft).toBeNull();
    expect(result.current.markerActionMessage).toBe('Change deleted.');
    expect(result.current.markerRefreshKey).toBe(1);
  });

  it('keeps a marker open and skips the API call when deletion is cancelled', async () => {
    const marker = createMarker({ id: 'marker-cancel-delete', note: 'Keep me' });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { result } = renderReportChangeMarkers();

    act(() => {
      result.current.beginMarkerEdit(marker);
    });
    await act(async () => {
      await result.current.handleDeleteMarker(marker);
    });

    expect(confirmSpy).toHaveBeenCalledWith('Delete this change marker?');
    expect(adPulseApiMock.deleteChangeMarker).not.toHaveBeenCalled();
    expect(trackEventMock).not.toHaveBeenCalledWith('change_marker_deleted', expect.anything());
    expect(result.current.activeMarkerId).toBe('marker-cancel-delete');
    expect(result.current.activeMarkerDraft).toBe(marker);
    expect(result.current.markerActionLoading).toBe('idle');
  });

  it('surfaces delete failures without clearing the active marker', async () => {
    const marker = createMarker({ id: 'marker-delete', note: 'Delete me' });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    adPulseApiMock.deleteChangeMarker.mockRejectedValueOnce(new Error('Delete failed'));
    const { result } = renderReportChangeMarkers();

    act(() => {
      result.current.beginMarkerEdit(marker);
    });

    await act(async () => {
      await result.current.handleDeleteMarker(marker);
    });

    expect(confirmSpy).toHaveBeenCalledWith('Delete this change marker?');
    expect(adPulseApiMock.deleteChangeMarker).toHaveBeenCalledWith('token-1', 'marker-delete', 'workspace-1');
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ area: 'change_marker_delete', markerId: 'marker-delete' }),
    );
    expect(result.current.markerActionError).toBe('Delete failed');
    expect(result.current.markerActionMessage).toBeNull();
    expect(result.current.markerActionLoading).toBe('idle');
    expect(result.current.activeMarkerId).toBe('marker-delete');
  });

  it('clears campaign options and captures telemetry when campaign loading fails', async () => {
    adPulseApiMock.listChangeMarkerCampaigns.mockRejectedValueOnce(new Error('Campaigns unavailable'));

    const { result } = renderReportChangeMarkers();

    await waitFor(() => {
      expect(captureFrontendExceptionMock).toHaveBeenCalledWith(
        expect.any(Error),
        { area: 'report_change_marker_campaigns_load', workspaceId: 'workspace-1' },
      );
    });

    expect(result.current.changeMarkerCampaigns).toEqual([]);
  });
});
