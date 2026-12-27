import { describe, expect, it } from 'vitest';
import {
  appDataTypePalette,
  audienceMovementColors,
  funnelStagePalette,
  getDataTypeColorVariant,
  metricColors,
  type AppDataType,
} from './dataTypePalette';

const expectedBaseColors: Record<AppDataType, string> = {
  adSpend: '#2f6f9f',
  leads: '#b45f2a',
  audience: '#76558b',
  sales: '#4f7d45',
};

const oldNeonPalette = new Set([
  '#3b82f6',
  '#60a5fa',
  '#93c5fd',
  '#2563eb',
  '#38bdf8',
  '#1d4ed8',
  '#f97316',
  '#fb923c',
  '#fdba74',
  '#ea580c',
  '#facc15',
  '#c2410c',
  '#a855f7',
  '#c084fc',
  '#d8b4fe',
  '#9333ea',
  '#e879f9',
  '#7e22ce',
  '#22c55e',
  '#4ade80',
  '#86efac',
  '#16a34a',
  '#34d399',
  '#15803d',
]);

function extractAlpha(rgba: string) {
  const match = rgba.match(/rgba\(\d+, \d+, \d+, ([\d.]+)\)/);
  return match ? Number(match[1]) : Number.NaN;
}

describe('data type palette', () => {
  it('uses muted editorial chart bases instead of the previous neon dashboard colors', () => {
    expect(Object.fromEntries(Object.entries(appDataTypePalette).map(([key, value]) => [key, value.base]))).toEqual(expectedBaseColors);

    Object.values(appDataTypePalette).forEach((entry) => {
      expect(entry.variants).toHaveLength(6);
      expect(entry.variants.some((color) => oldNeonPalette.has(color))).toBe(false);
      expect(extractAlpha(entry.glow)).toBeLessThanOrEqual(0.18);
    });
  });

  it('keeps metric, funnel, and audience movement colors aligned to the shared palette', () => {
    expect(metricColors.spend).toBe(appDataTypePalette.adSpend.base);
    expect(metricColors.impressions).toBe(appDataTypePalette.leads.base);
    expect(metricColors.instagramFollows).toBe(appDataTypePalette.audience.base);
    expect(metricColors.revenue).toBe(appDataTypePalette.sales.base);

    expect(funnelStagePalette.spend.color).toBe(appDataTypePalette.adSpend.base);
    expect(funnelStagePalette.leads.color).toBe(appDataTypePalette.leads.base);
    expect(funnelStagePalette.audience.color).toBe(appDataTypePalette.audience.base);
    expect(funnelStagePalette.payments.color).toBe(appDataTypePalette.sales.base);

    expect(audienceMovementColors.newAudience).toBe(appDataTypePalette.sales.base);
    expect(audienceMovementColors.audienceLoss).toBe(appDataTypePalette.audience.strong);
    expect(audienceMovementColors.netAudienceChange).toBe(appDataTypePalette.audience.soft);
  });

  it('wraps color variants for long series without leaving the data type family', () => {
    expect(getDataTypeColorVariant('adSpend', 0)).toBe(appDataTypePalette.adSpend.variants[0]);
    expect(getDataTypeColorVariant('adSpend', 6)).toBe(appDataTypePalette.adSpend.variants[0]);
    expect(getDataTypeColorVariant('sales', 13)).toBe(appDataTypePalette.sales.variants[1]);
  });
});
