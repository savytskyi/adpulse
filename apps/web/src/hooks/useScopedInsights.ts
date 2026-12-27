import { useRef, useState } from 'react';
import { adPulseApi } from '../lib/api';
import type { DateRangeValue } from '../lib/dateRanges';
import { isAccessRequiredError } from '../lib/integrationsPage';
import { validateReportDateRange } from '../lib/reportDateRange';
import { captureFrontendException } from '../lib/telemetry';
import type { ChangeMarker, InsightsResponse } from '../lib/types';

type InsightRequest = { accountIds: string[]; range: DateRangeValue; workspaceId: string | null };

function requestKey({ workspaceId, accountIds, range }: InsightRequest) {
  return JSON.stringify([workspaceId, [...new Set(accountIds)].sort(), range.startDate, range.endDate]);
}

function latestFirst(markers: ChangeMarker[]) {
  return [...markers].sort((left, right) => (
    right.date.localeCompare(left.date)
    || right.createdAt.localeCompare(left.createdAt)
    || right.id.localeCompare(left.id)
  ));
}

export function useScopedInsights(selection: InsightRequest, token: string | null) {
  const key = requestKey(selection);
  const workspaceKey = JSON.stringify([selection.workspaceId, token]);
  const activeWorkspace = useRef(workspaceKey);
  const insightsRequest = useRef(0);
  const memoryRequest = useRef(0);
  activeWorkspace.current = workspaceKey;

  const [query, setQuery] = useState<{
    key: string;
    workspaceKey: string;
    loading: boolean;
    error: string | null;
    accessRequired: boolean;
    response: InsightsResponse | null;
  } | null>(null);
  const [memory, setMemory] = useState<{
    key: string;
    markers: ChangeMarker[];
    loading: boolean;
    error: string | null;
  } | null>(null);

  async function loadInsights(accountIds: string[], range: DateRangeValue, forceFresh: boolean) {
    if (!token || workspaceKey !== activeWorkspace.current) return;
    const { workspaceId } = selection;
    const nextKey = requestKey({ workspaceId, accountIds, range });
    const requestId = ++insightsRequest.current;
    const nextQuery = { key: nextKey, workspaceKey, loading: true, error: null, accessRequired: false, response: null };
    // A refresh can observe a new reporting configuration even for the same dates.
    setQuery(nextQuery);
    const validationError = validateReportDateRange(range.startDate, range.endDate);

    try {
      if (validationError) throw new Error(validationError);
      const response = await adPulseApi.getInsights(token, {
        startDate: range.startDate,
        endDate: range.endDate,
        accountIds: accountIds.length > 0 ? accountIds : undefined,
        ...(forceFresh ? { forceFresh: true } : {}),
      }, workspaceId);
      const provenance = response.provenance;
      if (provenance && (provenance.workspaceId !== workspaceId
        || response.range.start !== range.startDate || response.range.end !== range.endDate
        || provenance.range.start !== range.startDate || provenance.range.end !== range.endDate
        || (accountIds.length > 0 && !sameAccounts(accountIds, provenance.accountIds || [])))) {
        throw new Error('Insights were returned for a different reporting scope.');
      }

      if (requestId === insightsRequest.current && workspaceKey === activeWorkspace.current) {
        setQuery({ ...nextQuery, loading: false, response });
      }
    } catch (error) {
      if (requestId !== insightsRequest.current || workspaceKey !== activeWorkspace.current) return;
      if (!validationError && !isAccessRequiredError(error)) {
        captureFrontendException(error, { area: 'insights_load' });
      }
      setQuery({
        ...nextQuery,
        loading: false,
        error: error instanceof Error ? error.message : 'Unable to load insights',
        accessRequired: isAccessRequiredError(error),
      });
    }
  }

  async function loadMemory() {
    if (!token || workspaceKey !== activeWorkspace.current) return;
    const requestId = ++memoryRequest.current;
    const nextMemory = { key: workspaceKey, markers: [], loading: true, error: null };
    setMemory(nextMemory);
    try {
      // Business memory is workspace-wide and deliberately has no ad account/date filter.
      const markers = await adPulseApi.listChangeMarkers(token, { includeEvaluation: true }, selection.workspaceId);
      if (requestId === memoryRequest.current && workspaceKey === activeWorkspace.current) {
        setMemory({ ...nextMemory, loading: false, markers: latestFirst(markers) });
      }
    } catch (error) {
      if (requestId !== memoryRequest.current || workspaceKey !== activeWorkspace.current) return;
      captureFrontendException(error, { area: 'insights_change_markers_load' });
      setMemory({
        ...nextMemory,
        loading: false,
        error: error instanceof Error ? error.message : 'Unable to load business memory',
      });
    }
  }

  function addChangeMarker(marker: ChangeMarker) {
    if (workspaceKey !== activeWorkspace.current) return;
    setMemory((current) => ({
      key: workspaceKey,
      loading: false,
      error: null,
      markers: latestFirst([
        ...(current?.key === workspaceKey ? current.markers.filter((item) => item.id !== marker.id) : []),
        marker,
      ]),
    }));
  }

  const currentQuery = query?.workspaceKey === workspaceKey && query.key === key ? query : null;
  const currentMemory = memory?.key === workspaceKey ? memory : null;
  return {
    accessRequired: currentQuery?.accessRequired ?? false,
    addChangeMarker,
    changeMarkers: currentMemory?.markers || [],
    changeMarkersError: currentMemory?.error || null,
    changeMarkersLoading: currentMemory?.loading ?? Boolean(token),
    error: currentQuery?.error || null,
    loading: currentQuery?.loading ?? Boolean(token && query?.workspaceKey !== workspaceKey),
    loadInsights,
    loadMemory,
    response: currentQuery?.response || null,
  };
}

function sameAccounts(left: string[], right: string[]) {
  return JSON.stringify([...new Set(left)].sort()) === JSON.stringify([...new Set(right)].sort());
}
