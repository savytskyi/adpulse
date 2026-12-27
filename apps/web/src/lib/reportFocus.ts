import { getCampaignSelectionId } from './reportsDashboard';
import type { CampaignRow } from './types';

export type ReportFocusEntityLevel = 'campaign' | 'adset' | 'ad';

export interface ReportFocusQueryState {
  campaignId: string | null;
  campaignName: string | null;
  entityId: string | null;
  entityLevel: ReportFocusEntityLevel | null;
  entityName: string | null;
}

export interface ReportFocusResolution {
  campaignSelectionIds: string[];
  label: string | null;
  note: string | null;
  state: 'campaign' | 'campaign_fallback' | 'none' | 'unsupported' | 'unresolved';
}

const reportFocusEntityLevels = new Set<ReportFocusEntityLevel>(['campaign', 'adset', 'ad']);
const reportFocusQueryKeys = ['focusEntityLevel', 'focusEntityId', 'focusEntityName', 'focusCampaignId', 'focusCampaignName'] as const;

function isReportFocusEntityLevel(value: string | null): value is ReportFocusEntityLevel {
  return value !== null && reportFocusEntityLevels.has(value as ReportFocusEntityLevel);
}

export function parseReportFocusQuery(searchParams: URLSearchParams): ReportFocusQueryState {
  const campaignId = searchParams.get('focusCampaignId')?.trim() || null;
  const campaignName = searchParams.get('focusCampaignName')?.trim() || null;
  const entityLevel = searchParams.get('focusEntityLevel');
  const entityId = searchParams.get('focusEntityId')?.trim() || null;
  const entityName = searchParams.get('focusEntityName')?.trim() || null;

  if (!isReportFocusEntityLevel(entityLevel) || !entityId) {
    return {
      campaignId: null,
      campaignName: null,
      entityId: null,
      entityLevel: null,
      entityName: null,
    };
  }

  return {
    campaignId,
    campaignName,
    entityId,
    entityLevel,
    entityName,
  };
}

export function applyReportFocusSearchParams(searchParams: URLSearchParams, focus: ReportFocusQueryState) {
  reportFocusQueryKeys.forEach((key) => {
    searchParams.delete(key);
  });

  if (!focus.entityLevel || !focus.entityId) {
    return searchParams;
  }

  searchParams.set('focusEntityLevel', focus.entityLevel);
  searchParams.set('focusEntityId', focus.entityId);

  if (focus.entityName) {
    searchParams.set('focusEntityName', focus.entityName);
  }

  if (focus.campaignId) {
    searchParams.set('focusCampaignId', focus.campaignId);
  }

  if (focus.campaignName) {
    searchParams.set('focusCampaignName', focus.campaignName);
  }

  return searchParams;
}

export function resolveReportFocus(rows: CampaignRow[], focus: ReportFocusQueryState): ReportFocusResolution {
  if (!focus.entityLevel || !focus.entityId) {
      return {
        campaignSelectionIds: [],
        label: null,
        note: null,
        state: 'none',
      };
    }

  const label = focus.entityName || (focus.entityLevel === 'campaign' ? 'Selected campaign' : focus.entityLevel === 'ad' ? 'Selected ad' : 'Selected ad set');

  const targetCampaignId = focus.entityLevel === 'campaign' ? focus.entityId : focus.campaignId;
  const targetCampaignName = focus.campaignName || 'the related campaign';

  if (targetCampaignId) {
    const campaignSelectionIds = rows
      .filter((row) => row.campaignId === targetCampaignId)
      .map(getCampaignSelectionId);

    if (campaignSelectionIds.length > 0) {
        return {
          campaignSelectionIds,
          label,
          note: focus.entityLevel === 'campaign'
            ? 'Reports is focused on this campaign so the summary, charts, diagnostics, and table stay aligned with the selected insight.'
            : `Reports is narrowed to ${targetCampaignName} for the campaign-level charts. When live lower-level data is available, the selected ${focus.entityLevel === 'ad' ? 'ad' : 'ad set'} also gets its own detail panel above.`,
          state: focus.entityLevel === 'campaign' ? 'campaign' : 'campaign_fallback',
        };
      }

    return {
      campaignSelectionIds: [],
      label,
      note: focus.entityLevel === 'campaign'
        ? 'Reports could not isolate this campaign in the current data, so the broader account view is still visible.'
        : 'Reports could not isolate the related campaign in the current data, so the broader account view is still visible.',
      state: 'unresolved',
    };
  }

  if (focus.entityLevel !== 'campaign') {
    return {
      campaignSelectionIds: [],
      label,
      note: 'This insight points to a lower-level entity. Reports keeps the main charts at campaign scope and adds lower-level details above when live breakdown data is available.',
      state: 'unsupported',
    };
  }

  return {
    campaignSelectionIds: [],
    label,
    note: 'Reports could not isolate this campaign in the current data, so the broader account view is still visible.',
    state: 'unresolved',
  };
}

export function filterRowsByCampaignSelectionIds(rows: CampaignRow[], campaignSelectionIds: string[]) {
  if (campaignSelectionIds.length === 0) {
    return rows;
  }

  const visibleCampaignIds = new Set(campaignSelectionIds);
  return rows.filter((row) => visibleCampaignIds.has(getCampaignSelectionId(row)));
}

