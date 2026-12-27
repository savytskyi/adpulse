export const reportTabs = [
  { id: 'general', label: 'General' },
  { id: 'business', label: 'Business' },
  { id: 'ads', label: 'Ads' },
  { id: 'audience', label: 'Audience' },
  { id: 'sales', label: 'Sales' },
  { id: 'reports', label: 'Reports' },
] as const;

export type ReportTabId = typeof reportTabs[number]['id'];

export const defaultReportTab: ReportTabId = 'general';

const reportSectionTabMap: Record<string, ReportTabId> = {
  businessImpact: 'business',
  campaignEfficiency: 'ads',
  campaignLeaderboard: 'ads',
  conversionBreakdown: 'ads',
  currentReport: 'ads',
  deliveryPreview: 'reports',
  diagnostics: 'ads',
  directionalView: 'business',
  funnelSignals: 'audience',
  mainTrend: 'business',
  mobileAttribution: 'audience',
  organicSocial: 'audience',
  paymentsReceived: 'sales',
  recentRuns: 'reports',
  spendDistribution: 'ads',
  telegramAcquisition: 'audience',
};

export function isReportTabId(value: string | null): value is ReportTabId {
  return Boolean(value && reportTabs.some((tab) => tab.id === value));
}

export function resolveReportTabFromSearchParams(searchParams: URLSearchParams): ReportTabId {
  const tabParam = searchParams.get('tab');
  if (isReportTabId(tabParam)) {
    return tabParam;
  }

  const sectionParam = searchParams.get('section');
  if (isReportTabId(sectionParam)) {
    return sectionParam;
  }

  if (sectionParam && reportSectionTabMap[sectionParam]) {
    return reportSectionTabMap[sectionParam];
  }

  return defaultReportTab;
}

export function resolveReportTabFromPathname(pathname: string): ReportTabId | null {
  const match = pathname.match(/(?:^|\/)reports\/([^/]+)/);
  const tabSegment = match?.[1] || null;

  return isReportTabId(tabSegment) ? tabSegment : null;
}

export function buildReportTabSearch(searchParams: URLSearchParams) {
  const nextSearchParams = new URLSearchParams(searchParams);
  nextSearchParams.delete('section');
  nextSearchParams.delete('tab');

  const search = nextSearchParams.toString();
  return search ? `?${search}` : '';
}

export function buildReportTabTo(tabId: ReportTabId, searchParams: URLSearchParams) {
  return {
    pathname: `/app/reports/${tabId}`,
    search: buildReportTabSearch(searchParams),
  };
}

export function getReportTabLabel(tabId: ReportTabId) {
  return reportTabs.find((tab) => tab.id === tabId)?.label || 'General';
}
