import { useEffect, useMemo, useRef, useState } from 'react';
import { adPulseApi } from '../../lib/api';
import { getComparisonDateRange, type ReportComparisonMode } from '../../lib/reportComparison';
import { validateReportDateRange } from '../../lib/reportDateRange';
import { captureFrontendException } from '../../lib/telemetry';
import type { AudienceGrowthVsSpendResponse, PaymentsReportResponse } from '../../lib/types';
import { buildFunnelImpactResponse } from '../../services/reports/funnelImpactService';
import type { FunnelImpactFilters, FunnelImpactResponse } from '../../services/reports/funnelImpactModels';

type FunnelImpactHookState = {
  /** The earlier period was requested and at least one of its reports failed. */
  comparisonUnavailable: boolean;
  errorMessages: string[];
  loading: boolean;
  paymentsError: string | null;
  paymentsResponse: PaymentsReportResponse | null;
  comparisonSignalsResponse: AudienceGrowthVsSpendResponse | null;
  response: FunnelImpactResponse | null;
  signalsError: string | null;
  signalsResponse: AudienceGrowthVsSpendResponse | null;
};

function buildRequestKeys(filters: FunnelImpactFilters) {
  return {
    adAccountIdsKey: filters.adAccountIds.join('\u0001'),
    audienceProvidersKey: filters.audienceProviders.join('\u0001'),
    audienceSourceIdsKey: filters.audienceSourceIds.join('\u0001'),
    audienceScopeMode: filters.audienceScopeMode,
    campaignIdsKey: filters.campaignIds.join('\u0001'),
    paymentProvidersKey: (filters.paymentProviders || []).join('\u0001'),
    spendProvidersKey: filters.spendProviders.join('\u0001'),
  };
}

function buildSignalsRequestParams(startDate: string, endDate: string, filters: FunnelImpactFilters) {
  return {
    dateFrom: startDate,
    dateTo: endDate,
    spendProviders: filters.spendProviders,
    adAccountIds: filters.adAccountIds,
    campaignIds: filters.campaignIds,
    audienceProviders: filters.audienceProviders,
    audienceSourceIds: filters.audienceSourceIds,
    ...(filters.paymentProviders && filters.paymentProviders.length > 0 ? { paymentProviders: filters.paymentProviders } : {}),
    audienceMetric: filters.audienceMetric,
    audienceScopeMode: filters.audienceScopeMode,
    groupBy: 'day' as const,
    aggregateSpend: filters.aggregateSpend,
    aggregateAudience: filters.aggregateAudience,
  };
}

function buildPaymentsRequestParams(startDate: string, endDate: string, filters: FunnelImpactFilters) {
  return {
    startDate,
    endDate,
    ...(filters.paymentProviders && filters.paymentProviders.length > 0 ? { paymentProviders: filters.paymentProviders } : {}),
  };
}

function dateRangesMatch(
  left: { startDate: string; endDate: string } | null,
  right: { startDate: string; endDate: string } | null,
) {
  return Boolean(left && right && left.startDate === right.startDate && left.endDate === right.endDate);
}

export function useFunnelImpactData({
  comparisonMode = 'previousPeriod',
  enabled = true,
  endDate,
  fallbackCurrency,
  filters,
  includeComparison = false,
  includeTrendWindow = false,
  startDate,
  token,
  workspaceId,
}: {
  comparisonMode?: ReportComparisonMode;
  enabled?: boolean;
  endDate: string;
  fallbackCurrency?: string | null;
  filters: FunnelImpactFilters;
  includeComparison?: boolean;
  includeTrendWindow?: boolean;
  startDate: string;
  token: string | null;
  workspaceId?: string | null;
}): FunnelImpactHookState {
  const [loading, setLoading] = useState(false);
  const [errorMessages, setErrorMessages] = useState<string[]>([]);
  const [signalsError, setSignalsError] = useState<string | null>(null);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);
  const [signalsResponse, setSignalsResponse] = useState<AudienceGrowthVsSpendResponse | null>(null);
  const [comparisonSignalsResponse, setComparisonSignalsResponse] = useState<AudienceGrowthVsSpendResponse | null>(null);
  const [paymentsResponse, setPaymentsResponse] = useState<PaymentsReportResponse | null>(null);
  const [comparisonUnavailable, setComparisonUnavailable] = useState(false);
  const [response, setResponse] = useState<FunnelImpactResponse | null>(null);
  const loadedBaseRequestKeyRef = useRef<string | null>(null);
  const [publishedBaseRequestKey, setPublishedBaseRequestKey] = useState<string | null>(null);
  const rangeValidationMessage = useMemo(() => validateReportDateRange(startDate, endDate), [endDate, startDate]);
  const comparisonRange = useMemo(
    () => includeComparison && !rangeValidationMessage ? getComparisonDateRange(startDate, endDate, comparisonMode) : null,
    [comparisonMode, endDate, includeComparison, rangeValidationMessage, startDate],
  );
  const trendRange = useMemo(
    () => includeTrendWindow && !rangeValidationMessage ? getComparisonDateRange(startDate, endDate, 'previousPeriod') : null,
    [endDate, includeTrendWindow, rangeValidationMessage, startDate],
  );
  const shouldLoadSeparateTrendRange = Boolean(trendRange && !dateRangesMatch(trendRange, comparisonRange));
  const requestKeys = useMemo(() => buildRequestKeys(filters), [filters]);
  const baseRequestKey = useMemo(() => JSON.stringify({
    comparisonEndDate: comparisonRange?.endDate || null,
    comparisonStartDate: comparisonRange?.startDate || null,
    endDate,
    fallbackCurrency: fallbackCurrency || null,
    filters: {
      adAccountIds: requestKeys.adAccountIdsKey,
      aggregateAudience: filters.aggregateAudience,
      aggregateSpend: filters.aggregateSpend,
      audienceMetric: filters.audienceMetric,
      audienceProviders: requestKeys.audienceProvidersKey,
      audienceScopeMode: requestKeys.audienceScopeMode,
      audienceSourceIds: requestKeys.audienceSourceIdsKey,
      campaignIds: requestKeys.campaignIdsKey,
      paymentProviders: requestKeys.paymentProvidersKey,
      spendProviders: requestKeys.spendProvidersKey,
    },
    includeComparison,
    startDate,
    token,
    workspaceId: workspaceId || null,
  }), [
    comparisonRange,
    endDate,
    fallbackCurrency,
    filters.aggregateAudience,
    filters.aggregateSpend,
    filters.audienceMetric,
    includeComparison,
    requestKeys.adAccountIdsKey,
    requestKeys.audienceProvidersKey,
    requestKeys.audienceScopeMode,
    requestKeys.audienceSourceIdsKey,
    requestKeys.campaignIdsKey,
    requestKeys.paymentProvidersKey,
    requestKeys.spendProvidersKey,
    startDate,
    token,
    workspaceId,
  ]);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }

    if (!token || rangeValidationMessage) {
      setLoading(false);
      setErrorMessages([]);
      setSignalsError(null);
      setPaymentsError(null);
      setSignalsResponse(null);
      setComparisonSignalsResponse(null);
      setPaymentsResponse(null);
      setResponse(null);
      loadedBaseRequestKeyRef.current = null;
      setPublishedBaseRequestKey(null);
      return;
    }

    if (response && loadedBaseRequestKeyRef.current === baseRequestKey && (!includeTrendWindow || !trendRange || response.trendDaily)) {
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    const isStaleBaseResponse = loadedBaseRequestKeyRef.current !== baseRequestKey;
    setLoading(true);
    setErrorMessages([]);
    setComparisonUnavailable(false);
    setSignalsError(null);
    setPaymentsError(null);
    if (isStaleBaseResponse) {
      setSignalsResponse(null);
      setComparisonSignalsResponse(null);
      setPaymentsResponse(null);
      setResponse(null);
    }

    const signalsRequest = adPulseApi.getAudienceGrowthVsSpend(token, buildSignalsRequestParams(startDate, endDate, filters), workspaceId, signal);
    const paymentsRequest = adPulseApi.getPaymentsReport(token, buildPaymentsRequestParams(startDate, endDate, filters), workspaceId, signal);
    const comparisonSignalsRequest = comparisonRange
      ? adPulseApi.getAudienceGrowthVsSpend(token, buildSignalsRequestParams(comparisonRange.startDate, comparisonRange.endDate, filters), workspaceId, signal)
      : Promise.resolve(null);
    const comparisonPaymentsRequest = comparisonRange
      ? adPulseApi.getPaymentsReport(token, buildPaymentsRequestParams(comparisonRange.startDate, comparisonRange.endDate, filters), workspaceId, signal)
      : Promise.resolve(null);
    const trendSignalsRequest = trendRange && shouldLoadSeparateTrendRange
      ? adPulseApi.getAudienceGrowthVsSpend(token, buildSignalsRequestParams(trendRange.startDate, trendRange.endDate, filters), workspaceId, signal)
      : Promise.resolve(null);
    const trendPaymentsRequest = trendRange && shouldLoadSeparateTrendRange
      ? adPulseApi.getPaymentsReport(token, buildPaymentsRequestParams(trendRange.startDate, trendRange.endDate, filters), workspaceId, signal)
      : Promise.resolve(null);

    let nextSignalsResponse: AudienceGrowthVsSpendResponse | null = isStaleBaseResponse ? null : signalsResponse;
    let nextPaymentsResponse: PaymentsReportResponse | null = isStaleBaseResponse ? null : paymentsResponse;

    function publishCurrentResponse() {
      if (signal.aborted || (!nextSignalsResponse && !nextPaymentsResponse)) {
        return;
      }

      setPublishedBaseRequestKey(baseRequestKey);
      setSignalsResponse(nextSignalsResponse);
      setPaymentsResponse(nextPaymentsResponse);
      setResponse(buildFunnelImpactResponse({
        startDate,
        endDate,
        fallbackCurrency,
        filters,
        signalsResponse: nextSignalsResponse,
        paymentsResponse: nextPaymentsResponse,
      }));
    }

    signalsRequest.then((value) => {
      nextSignalsResponse = value;
      publishCurrentResponse();
    }, () => {
      publishCurrentResponse();
    });

    paymentsRequest.then((value) => {
      nextPaymentsResponse = value;
      publishCurrentResponse();
    }, () => {
      publishCurrentResponse();
    });

    void Promise.allSettled([
      signalsRequest,
      paymentsRequest,
      comparisonSignalsRequest,
      comparisonPaymentsRequest,
      trendSignalsRequest,
      trendPaymentsRequest,
    ])
      .then(([signalsResult, paymentsResult, comparisonSignalsResult, comparisonPaymentsResult, trendSignalsResult, trendPaymentsResult]) => {
        if (signal.aborted) {
          return;
        }

        const nextSignalsResponse = signalsResult.status === 'fulfilled' ? signalsResult.value : null;
        const nextPaymentsResponse = paymentsResult.status === 'fulfilled' ? paymentsResult.value : null;
        const nextComparisonSignalsResponse = comparisonSignalsResult.status === 'fulfilled' ? comparisonSignalsResult.value : null;
        const nextComparisonPaymentsResponse = comparisonPaymentsResult.status === 'fulfilled' ? comparisonPaymentsResult.value : null;
        const nextTrendSignalsResponse = trendSignalsResult.status === 'fulfilled' ? trendSignalsResult.value : null;
        const nextTrendPaymentsResponse = trendPaymentsResult.status === 'fulfilled' ? trendPaymentsResult.value : null;
        const nextErrors: string[] = [];

        if (signalsResult.status === 'rejected') {
          captureFrontendException(signalsResult.reason, {
            area: 'funnel_impact_signals',
            startDate,
            endDate,
            filters,
            workspaceId: workspaceId ?? null,
          });
          const message = signalsResult.reason instanceof Error ? signalsResult.reason.message : 'Audience and spend signals are unavailable';
          nextErrors.push(message);
          setSignalsError(message);
        }

        if (paymentsResult.status === 'rejected') {
          captureFrontendException(paymentsResult.reason, {
            area: 'funnel_impact_payments',
            startDate,
            endDate,
            filters,
            workspaceId: workspaceId ?? null,
          });
          const message = paymentsResult.reason instanceof Error ? paymentsResult.reason.message : 'Payments are unavailable';
          nextErrors.push(message);
          setPaymentsError(message);
        }

        if (comparisonRange && comparisonSignalsResult.status === 'rejected') {
          captureFrontendException(comparisonSignalsResult.reason, {
            area: 'funnel_impact_comparison_signals',
            startDate: comparisonRange.startDate,
            endDate: comparisonRange.endDate,
            filters,
            workspaceId: workspaceId ?? null,
          });
        }

        if (comparisonRange && comparisonPaymentsResult.status === 'rejected') {
          captureFrontendException(comparisonPaymentsResult.reason, {
            area: 'funnel_impact_comparison_payments',
            startDate: comparisonRange.startDate,
            endDate: comparisonRange.endDate,
            filters,
            workspaceId: workspaceId ?? null,
          });
        }

        if (trendRange && shouldLoadSeparateTrendRange && trendSignalsResult.status === 'rejected') {
          captureFrontendException(trendSignalsResult.reason, {
            area: 'funnel_impact_trend_signals',
            startDate: trendRange.startDate,
            endDate: trendRange.endDate,
            filters,
            workspaceId: workspaceId ?? null,
          });
        }

        if (trendRange && shouldLoadSeparateTrendRange && trendPaymentsResult.status === 'rejected') {
          captureFrontendException(trendPaymentsResult.reason, {
            area: 'funnel_impact_trend_payments',
            startDate: trendRange.startDate,
            endDate: trendRange.endDate,
            filters,
            workspaceId: workspaceId ?? null,
          });
        }

        const nextResponse = buildFunnelImpactResponse({
          startDate,
          endDate,
          fallbackCurrency,
          filters,
          signalsResponse: nextSignalsResponse,
          paymentsResponse: nextPaymentsResponse,
        });

        const comparisonResponse = comparisonRange && (nextComparisonSignalsResponse || nextComparisonPaymentsResponse)
          ? buildFunnelImpactResponse({
              startDate: comparisonRange.startDate,
              endDate: comparisonRange.endDate,
              fallbackCurrency,
              filters,
              signalsResponse: nextComparisonSignalsResponse,
              paymentsResponse: nextComparisonPaymentsResponse,
            })
          : null;
        const trendSignalsResponse = shouldLoadSeparateTrendRange ? nextTrendSignalsResponse : nextComparisonSignalsResponse;
        const trendPaymentsResponse = shouldLoadSeparateTrendRange ? nextTrendPaymentsResponse : nextComparisonPaymentsResponse;
        const trendResponse = trendRange && trendSignalsResponse && trendPaymentsResponse
          ? buildFunnelImpactResponse({
              startDate: trendRange.startDate,
              endDate: trendRange.endDate,
              fallbackCurrency,
              filters,
              signalsResponse: trendSignalsResponse,
              paymentsResponse: trendPaymentsResponse,
            })
          : null;

        const comparisonMatchesCurrency = comparisonResponse?.currency === nextResponse.currency;
        const trendMatchesCurrency = trendResponse?.currency === nextResponse.currency;
        setPublishedBaseRequestKey(baseRequestKey);
        setSignalsResponse(nextSignalsResponse);
        setComparisonSignalsResponse(comparisonRange ? nextComparisonSignalsResponse : null);
        setPaymentsResponse(nextPaymentsResponse);
        setResponse({
          ...nextResponse,
          ...(comparisonResponse && comparisonMatchesCurrency ? {
            comparison: {
              dateRange: comparisonResponse.dateRange,
              totals: comparisonResponse.totals,
            },
          } : {}),
          ...(trendResponse && trendMatchesCurrency ? { trendDaily: [...trendResponse.daily, ...nextResponse.daily] } : {}),
        });
        loadedBaseRequestKeyRef.current = baseRequestKey;
        setErrorMessages(nextErrors);
        setComparisonUnavailable(Boolean(comparisonResponse && !comparisonMatchesCurrency || trendResponse && !trendMatchesCurrency)
          || [comparisonSignalsResult, comparisonPaymentsResult, trendSignalsResult, trendPaymentsResult].some((result) => result.status === 'rejected'));
      })
      .finally(() => {
        if (!signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- baseRequestKey stands for the filters, and the published responses must not start another request
  }, [
    baseRequestKey,
    comparisonRange,
    endDate,
    enabled,
    fallbackCurrency,
    rangeValidationMessage,
    shouldLoadSeparateTrendRange,
    trendRange,
    filters.aggregateAudience,
    filters.aggregateSpend,
    filters.audienceMetric,
    requestKeys.audienceScopeMode,
    requestKeys.adAccountIdsKey,
    requestKeys.audienceProvidersKey,
    requestKeys.audienceSourceIdsKey,
    requestKeys.campaignIdsKey,
    requestKeys.paymentProvidersKey,
    requestKeys.spendProvidersKey,
    startDate,
    token,
    workspaceId,
  ]);

  const visible = publishedBaseRequestKey === baseRequestKey;
  return {
    comparisonUnavailable: visible && comparisonUnavailable,
    errorMessages: visible ? errorMessages : [],
    loading: enabled && (loading || (!visible && Boolean(token) && !rangeValidationMessage)),
    paymentsError: visible ? paymentsError : null,
    paymentsResponse: visible ? paymentsResponse : null,
    comparisonSignalsResponse: visible ? comparisonSignalsResponse : null,
    response: visible ? response : null,
    signalsError: visible ? signalsError : null,
    signalsResponse: visible ? signalsResponse : null,
  };
}
