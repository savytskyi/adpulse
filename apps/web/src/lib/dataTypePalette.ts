export type AppDataType = 'adSpend' | 'leads' | 'audience' | 'sales';

type DataTypePaletteEntry = {
  label: string;
  base: string;
  accent: string;
  soft: string;
  strong: string;
  deep: string;
  glow: string;
  glowColor: string;
  variants: readonly string[];
};

export const appDataTypePalette: Record<AppDataType, DataTypePaletteEntry> = {
  adSpend: {
    label: 'Ad spend',
    base: '#2f6f9f',
    accent: '#4b86ad',
    soft: '#8fb5cc',
    strong: '#1f5a84',
    deep: '#173f5f',
    glow: 'rgba(47, 111, 159, 0.18)',
    glowColor: '#1f5a84',
    variants: ['#2f6f9f', '#4b86ad', '#8fb5cc', '#1f5a84', '#0d7680', '#173f5f'],
  },
  leads: {
    label: 'Leads',
    base: '#b45f2a',
    accent: '#c9793f',
    soft: '#dba66d',
    strong: '#9c4f1d',
    deep: '#763a16',
    glow: 'rgba(180, 95, 42, 0.18)',
    glowColor: '#9c4f1d',
    variants: ['#b45f2a', '#c9793f', '#dba66d', '#9c4f1d', '#b8893d', '#763a16'],
  },
  audience: {
    label: 'Audience',
    base: '#76558b',
    accent: '#8a6c9e',
    soft: '#b39ac1',
    strong: '#654577',
    deep: '#4d365e',
    glow: 'rgba(118, 85, 139, 0.18)',
    glowColor: '#654577',
    variants: ['#76558b', '#8a6c9e', '#b39ac1', '#654577', '#990f3d', '#4d365e'],
  },
  sales: {
    label: 'Sales',
    base: '#4f7d45',
    accent: '#6a925f',
    soft: '#a3b889',
    strong: '#3f6a38',
    deep: '#2f512a',
    glow: 'rgba(79, 125, 69, 0.18)',
    glowColor: '#3f6a38',
    variants: ['#4f7d45', '#6a925f', '#a3b889', '#3f6a38', '#0d7680', '#2f512a'],
  },
};

export const metricDataTypes = {
  spend: 'adSpend',
  cpc: 'adSpend',
  cpm: 'adSpend',
  impressions: 'leads',
  clicks: 'leads',
  ctr: 'leads',
  instagramFollows: 'audience',
  instagramProfileVisits: 'audience',
  costPerInstagramFollow: 'audience',
  costPerInstagramProfileVisit: 'audience',
  revenue: 'sales',
  conversions: 'sales',
  cpa: 'sales',
  roas: 'sales',
} as const satisfies Record<string, AppDataType>;

export type PaletteMetricKey = keyof typeof metricDataTypes;

export const metricColors = {
  spend: appDataTypePalette.adSpend.base,
  cpc: appDataTypePalette.adSpend.accent,
  cpm: appDataTypePalette.adSpend.soft,
  impressions: appDataTypePalette.leads.base,
  clicks: appDataTypePalette.leads.accent,
  ctr: appDataTypePalette.leads.soft,
  instagramFollows: appDataTypePalette.audience.base,
  instagramProfileVisits: appDataTypePalette.audience.accent,
  costPerInstagramFollow: appDataTypePalette.audience.soft,
  costPerInstagramProfileVisit: appDataTypePalette.audience.strong,
  revenue: appDataTypePalette.sales.base,
  conversions: appDataTypePalette.sales.accent,
  cpa: appDataTypePalette.sales.strong,
  roas: appDataTypePalette.sales.soft,
} as const satisfies Record<PaletteMetricKey, string>;

export const funnelStagePalette = {
  spend: { color: appDataTypePalette.adSpend.base, glowColor: appDataTypePalette.adSpend.glowColor },
  leads: { color: appDataTypePalette.leads.base, glowColor: appDataTypePalette.leads.glowColor },
  audience: { color: appDataTypePalette.audience.base, glowColor: appDataTypePalette.audience.glowColor },
  payments: { color: appDataTypePalette.sales.base, glowColor: appDataTypePalette.sales.glowColor },
} as const;

export const audienceMovementColors = {
  newAudience: appDataTypePalette.sales.base,
  audienceLoss: appDataTypePalette.audience.strong,
  netAudienceChange: appDataTypePalette.audience.soft,
} as const;

export function getDataTypeColorVariant(dataType: AppDataType, index: number) {
  const variants = appDataTypePalette[dataType].variants;
  return variants[index % variants.length];
}
