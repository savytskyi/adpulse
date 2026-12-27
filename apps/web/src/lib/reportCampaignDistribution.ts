import type { ReportDistributionItem as ApiReportDistributionItem, CampaignRow } from './types';
import { buildCampaignSelectionKey, getCampaignSelectionId } from './reportCampaignIdentity';
import { getPlatformLabel } from './reportTable';
import { reportMetricMeta } from './reportMetrics';
import { getDataTypeColorVariant } from './dataTypePalette';
import { formatNumber } from './formatters';

export interface ReportDistributionItem {
  id: string;
  label: string;
  value: number;
  color: string;
  platform?: CampaignRow['platform'];
}

const platformColors: Record<CampaignRow['platform'], string> = {
  meta: '#76558b',
  google: '#0d7680',
  tiktok: '#4f7d45',
  linkedin: '#2f6f9f',
  reddit: '#b45f2a',
};

function normalizeCampaignName(value: string) {
  return value.trim().toLowerCase();
}

function buildScopedCampaignLabelMap(items: Array<{
  platform: CampaignRow['platform'];
  accountId: string;
  accountName: string;
  campaignId: string;
  campaignName: string;
}>) {
  const nameScopes = new Map<string, Set<string>>();

  items.forEach((item) => {
    const key = normalizeCampaignName(item.campaignName);
    const scopes = nameScopes.get(key) || new Set<string>();
    scopes.add(buildCampaignSelectionKey(item.platform, item.accountId, item.campaignId));
    nameScopes.set(key, scopes);
  });

  return new Map(
    items.map((item) => {
      const duplicateCount = nameScopes.get(normalizeCampaignName(item.campaignName))?.size || 0;
      return [
        buildCampaignSelectionKey(item.platform, item.accountId, item.campaignId),
        duplicateCount > 1 ? `${item.campaignName} (${item.accountName || getPlatformLabel(item.platform)})` : item.campaignName,
      ] as const;
    }),
  );
}

export function buildCampaignLabelMap(rows: CampaignRow[]) {
  return buildScopedCampaignLabelMap(rows);
}

export function buildDistributionCampaignLabelMap(items: ApiReportDistributionItem[]) {
  return buildScopedCampaignLabelMap(items);
}

export function getCampaignLabel(row: CampaignRow, labelMap: Map<string, string>) {
  return labelMap.get(getCampaignSelectionId(row)) || row.campaignName;
}

export function getPlatformColor(platform: CampaignRow['platform']) {
  return platformColors[platform];
}

export function buildPlatformDistribution(rows: CampaignRow[]) {
  const grouped = new Map<CampaignRow['platform'], number>();

  rows.forEach((row) => {
    grouped.set(row.platform, (grouped.get(row.platform) || 0) + row.spend);
  });

  return Array.from(grouped.entries())
    .map(([platform, value]) => ({ platform, value }))
    .sort((left, right) => right.value - left.value)
    .map(({ platform, value }, index) => ({
      id: platform,
      label: platform.charAt(0).toUpperCase() + platform.slice(1),
      value,
      color: getDataTypeColorVariant('adSpend', index),
      platform,
    }));
}

export function buildDistributionNarrative(items: ReportDistributionItem[]) {
  const total = items.reduce((sum, item) => sum + item.value, 0);

  if (items.length === 0 || total <= 0) {
    return null;
  }

  const [largestSlice] = items;
  const share = (largestSlice.value / total) * 100;

  if (items.length === 1) {
    return `${largestSlice.label} accounts for all tracked spend in this view.`;
  }

  if (share >= 65) {
    return `${largestSlice.label} is driving ${formatNumber(share, 0)}% of spend in this view.`;
  }

  return `${largestSlice.label} is the largest spend driver at ${formatNumber(share, 0)}%, but budget is still spread across multiple platforms.`;
}

export function buildCampaignRanking(rows: CampaignRow[], metric: 'spend' | 'revenue' | 'conversions' | 'instagramFollows' | 'instagramProfileVisits', limit = 6): ReportDistributionItem[] {
  const campaignLabels = buildCampaignLabelMap(rows);

  return rows
    .map((row) => ({
      id: getCampaignSelectionId(row),
      label: getCampaignLabel(row, campaignLabels),
      value: row[metric] ?? 0,
      color: reportMetricMeta[metric].color,
      platform: row.platform,
    }))
    .filter((item) => item.value > 0)
    .sort((left, right) => right.value - left.value)
    .slice(0, limit);
}
