import { useEffect, useState } from 'react';
import { type ChangeMarkerFormState } from '../components/ChangeMarkerDialog';
import { useTopNavActionControl } from '../context/TopNavContext';
import { adPulseApi } from '../lib/api';
import { inferChangeMarkerCategoryFromType, type ReportChartChangeMarkerGroup } from '../lib/changeMarkers';
import { buildReportAccountSelection, parseReportAccountSelection } from '../lib/reportAccounts';
import { buildCampaignSelectionKey } from '../lib/reportsDashboard';
import { captureFrontendException, trackEvent } from '../lib/telemetry';
import type {
  ChangeMarker,
  ChangeMarkerCampaignOption,
  ChangeMarkerInput,
  ChangeMarkerType,
} from '../lib/types';

const defaultChangeMarkerType: ChangeMarkerType = 'changed_landing_page';
const readOnlyMarkerMessage = 'Only the workspace owner can change report markers.';

interface UseReportChangeMarkersParams {
  canWrite?: boolean;
  preloadCampaigns?: boolean;
  selectedAccountId: string;
  selectedPlatform: string;
  token: string | null;
  topNavDate?: string;
  workspaceId?: string | null;
}

function buildDefaultMarkerFormState(date: string): ChangeMarkerFormState {
  return {
    accountSelection: '',
    campaignId: '',
    category: inferChangeMarkerCategoryFromType(defaultChangeMarkerType),
    date,
    note: '',
    scope: 'global',
    type: defaultChangeMarkerType,
  };
}

export function useReportChangeMarkers({
  canWrite = true,
  preloadCampaigns = true,
  selectedAccountId,
  selectedPlatform,
  token,
  topNavDate,
  workspaceId,
}: UseReportChangeMarkersParams) {
  const [markerRefreshKey, setMarkerRefreshKey] = useState(0);
  const [activeMarkerId, setActiveMarkerId] = useState<string | null>(null);
  const [activeMarkerDraft, setActiveMarkerDraft] = useState<ChangeMarker | null>(null);
  const [pendingMarkerDate, setPendingMarkerDate] = useState<string | null>(null);
  const [editingMarker, setEditingMarker] = useState(false);
  const [markerFormState, setMarkerFormState] = useState<ChangeMarkerFormState>(() => buildDefaultMarkerFormState(''));
  const [markerActionError, setMarkerActionError] = useState<string | null>(null);
  const [markerActionMessage, setMarkerActionMessage] = useState<string | null>(null);
  const [markerActionLoading, setMarkerActionLoading] = useState<'idle' | 'saving' | 'deleting'>('idle');
  const [changeMarkerCampaigns, setChangeMarkerCampaigns] = useState<ChangeMarkerCampaignOption[]>([]);

  useTopNavActionControl(topNavDate ? {
    disabled: markerActionLoading !== 'idle' || !canWrite,
    id: 'reports',
    label: canWrite ? '+ Change' : 'Read-only',
    onClick: () => openMarkerComposer(topNavDate, { category: '', type: 'other' }),
  } : null);

  const needsCampaigns = canWrite && (preloadCampaigns || Boolean(pendingMarkerDate) || editingMarker);
  useEffect(() => {
    if (!token || !needsCampaigns) {
      setChangeMarkerCampaigns([]);
      return;
    }

    let cancelled = false;
    setChangeMarkerCampaigns([]);
    void adPulseApi.listChangeMarkerCampaigns(token, workspaceId)
      .then((campaigns) => {
        if (!cancelled) {
          setChangeMarkerCampaigns(campaigns);
        }
      })
      .catch((error) => {
        captureFrontendException(error, { area: 'report_change_marker_campaigns_load', workspaceId: workspaceId ?? null });
        if (!cancelled) {
          setChangeMarkerCampaigns([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [needsCampaigns, token, workspaceId]);

  useEffect(() => {
    setActiveMarkerId(null);
    setActiveMarkerDraft(null);
    setPendingMarkerDate(null);
    setEditingMarker(false);
    setMarkerActionError(null);
    setMarkerActionMessage(null);
  }, [workspaceId]);

  function openMarkerComposer(date: string, overrides: Partial<ChangeMarkerFormState> = {}) {
    if (!canWrite) {
      setMarkerActionError(readOnlyMarkerMessage);
      setMarkerActionMessage(null);
      return;
    }

    setPendingMarkerDate(date);
    setEditingMarker(false);
    setActiveMarkerId(null);
    setActiveMarkerDraft(null);
    setMarkerActionError(null);
    setMarkerActionMessage(null);
    setMarkerFormState({ ...buildDefaultMarkerFormState(date), ...overrides });
  }

  function closeMarkerDialog() {
    setPendingMarkerDate(null);
    setEditingMarker(false);
    setActiveMarkerId(null);
    setActiveMarkerDraft(null);
    setMarkerActionError(null);
  }

  function beginMarkerEdit(marker: ChangeMarker) {
    if (!canWrite) {
      setMarkerActionError(readOnlyMarkerMessage);
      setMarkerActionMessage(null);
      return;
    }

    setPendingMarkerDate(null);
    setEditingMarker(true);
    setActiveMarkerId(marker.id);
    setActiveMarkerDraft(marker);
    setMarkerActionError(null);
    setMarkerActionMessage(null);
    setMarkerFormState({
      accountSelection: marker.platform && marker.accountId ? buildReportAccountSelection(marker.platform, marker.accountId) : '',
      campaignId: marker.platform && marker.accountId && marker.campaignId
        ? buildCampaignSelectionKey(marker.platform, marker.accountId, marker.campaignId)
        : '',
      category: marker.category || '',
      date: marker.date,
      note: marker.note || '',
      scope: marker.campaignId ? 'campaign' : marker.platform && marker.accountId ? 'account' : 'global',
      type: marker.type,
    });
  }

  function handleMarkerGroupSelect(groupId: string, chartMarkerGroupsWithTooltips: ReportChartChangeMarkerGroup[]) {
    const group = chartMarkerGroupsWithTooltips.find((item) => item.id === groupId);
    if (!group?.markers[0]) {
      return;
    }

    setPendingMarkerDate(null);
    setEditingMarker(false);
    setActiveMarkerDraft(group.markers[0]);
    setMarkerActionError(null);
    setMarkerActionMessage(null);
    setActiveMarkerId(group.markers[0].id);
  }

  function buildChangeMarkerPayload(): ChangeMarkerInput | null {
    const changeMarkerCampaignBySelectionId = new Map(
      changeMarkerCampaigns.map((campaign) => [buildCampaignSelectionKey(campaign.platform, campaign.accountId, campaign.campaignId), campaign] as const),
    );

    if (!markerFormState.date) {
      setMarkerActionError('Choose a date for this change');
      setMarkerActionMessage(null);
      return null;
    }

    if (markerFormState.scope === 'campaign' && !markerFormState.campaignId) {
      setMarkerActionError('Choose a campaign or switch this change to global');
      setMarkerActionMessage(null);
      return null;
    }

    if (markerFormState.scope === 'campaign') {
      const selectedCampaign = changeMarkerCampaignBySelectionId.get(markerFormState.campaignId);
      if (!selectedCampaign) {
        setMarkerActionError('Choose a valid campaign before saving this change');
        setMarkerActionMessage(null);
        return null;
      }

      return {
        accountId: selectedCampaign.accountId,
        platform: selectedCampaign.platform,
        campaignId: selectedCampaign.campaignId,
        date: markerFormState.date,
        type: markerFormState.type,
        category: markerFormState.category || null,
        note: markerFormState.note.trim() || null,
      };
    }

    if (markerFormState.scope === 'account') {
      const accountSelection = markerFormState.accountSelection || (selectedAccountId !== 'all' ? selectedAccountId : '');
      const parsedAccount = parseReportAccountSelection(accountSelection);
      const resolvedPlatform = (parsedAccount.platform || (selectedPlatform !== 'all' ? selectedPlatform : null)) as ChangeMarkerInput['platform'] | null;

      if (!parsedAccount.accountId) {
        setMarkerActionError('Choose a valid existing account before saving this change');
        setMarkerActionMessage(null);
        return null;
      }

      if (!resolvedPlatform) {
        setMarkerActionError('Choose a valid existing account before saving this change');
        setMarkerActionMessage(null);
        return null;
      }

      return {
        accountId: parsedAccount.accountId,
        platform: resolvedPlatform,
        date: markerFormState.date,
        type: markerFormState.type,
        category: markerFormState.category || null,
        note: markerFormState.note.trim() || null,
      };
    }

    return {
      date: markerFormState.date,
      type: markerFormState.type,
      category: markerFormState.category || null,
      note: markerFormState.note.trim() || null,
    };
  }

  async function handleSaveMarker(activeMarker: ChangeMarker | null) {
    if (!canWrite) {
      setMarkerActionError(readOnlyMarkerMessage);
      setMarkerActionMessage(null);
      return;
    }

    if (!token) {
      return;
    }

    const payload = buildChangeMarkerPayload();
    if (!payload) {
      return;
    }
    if (payload.type === 'other' && !payload.note) {
      setMarkerActionError('Describe what changed, or choose a change type.');
      setMarkerActionMessage(null);
      return;
    }

    try {
      setMarkerActionLoading('saving');
      setMarkerActionError(null);
      setMarkerActionMessage(null);

      const marker = editingMarker && activeMarker
        ? await adPulseApi.updateChangeMarker(token, activeMarker.id, payload, workspaceId)
        : await adPulseApi.createChangeMarker(token, payload, workspaceId);

      trackEvent(editingMarker ? 'change_marker_updated' : 'change_marker_created', { type: payload.type });
      setEditingMarker(false);
      setPendingMarkerDate(null);
      setActiveMarkerDraft(marker);
      setActiveMarkerId(marker.id);
      setMarkerActionMessage(editingMarker ? 'Change updated.' : 'Change saved.');
      setMarkerRefreshKey((current) => current + 1);
    } catch (markerError) {
      captureFrontendException(markerError, { area: editingMarker ? 'change_marker_update' : 'change_marker_create' });
      setMarkerActionError(markerError instanceof Error ? markerError.message : 'Unable to save the change marker');
      setMarkerActionMessage(null);
    } finally {
      setMarkerActionLoading('idle');
    }
  }

  async function handleDeleteMarker(activeMarker: ChangeMarker | null) {
    if (!canWrite) {
      setMarkerActionError(readOnlyMarkerMessage);
      setMarkerActionMessage(null);
      return;
    }

    if (!token || !activeMarker) {
      return;
    }

    if (typeof window !== 'undefined' && !window.confirm('Delete this change marker?')) {
      return;
    }

    try {
      setMarkerActionLoading('deleting');
      setMarkerActionError(null);
      setMarkerActionMessage(null);
      await adPulseApi.deleteChangeMarker(token, activeMarker.id, workspaceId);
      trackEvent('change_marker_deleted', { markerId: activeMarker.id });
      setEditingMarker(false);
      setPendingMarkerDate(null);
      setActiveMarkerId(null);
      setActiveMarkerDraft(null);
      setMarkerActionMessage('Change deleted.');
      setMarkerRefreshKey((current) => current + 1);
    } catch (markerError) {
      captureFrontendException(markerError, { area: 'change_marker_delete', markerId: activeMarker.id });
      setMarkerActionError(markerError instanceof Error ? markerError.message : 'Unable to delete the change marker');
      setMarkerActionMessage(null);
    } finally {
      setMarkerActionLoading('idle');
    }
  }

  return {
    activeMarkerDraft,
    activeMarkerId,
    beginMarkerEdit,
    changeMarkerCampaigns,
    closeMarkerDialog,
    editingMarker,
    handleDeleteMarker,
    handleMarkerGroupSelect,
    handleSaveMarker,
    markerActionError,
    markerActionLoading,
    markerActionMessage,
    markerFormState,
    markerRefreshKey,
    openMarkerComposer,
    pendingMarkerDate,
    setActiveMarkerId,
    setActiveMarkerDraft,
    setEditingMarker,
    setMarkerFormState,
  };
}
