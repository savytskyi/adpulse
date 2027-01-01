import { resolveDefaultReportDeliveryChannels } from '../modules/adPulse/delivery/reportConfigDefaults';
import { logger } from '../lib/logger';
import '../config/loadEnv';
import { exitOnDeploymentProblem } from '../config/deployment';
import { createHash } from 'node:crypto';
import { Prisma, type ChangeMarkerType } from '../generated/prisma/client';
import prisma from '../lib/database';
import { workspaceService } from '../services/workspaceService';
import { recomputeAttribution } from '../modules/adPulse/attribution/attributionRecomputation';
import { calculatePurchaseAttributionModels } from '../modules/adPulse/attribution/purchaseAttribution';
import { SEEDED_CONNECTION_SOURCE } from '../modules/adPulse/syntheticData/syntheticData';
import { normalizePlatformAccountId } from '../modules/adPulse/adMetrics/accountIds';
import { ReportingService } from '../modules/adPulse/reporting/reportingService';
import { globalChangeMarkerAccountId } from '../modules/adPulse/insights/changeMarkers/changeMarkerTypes';
import {
  platformDbToSlug,
  type AdPlatformDb,
  type AdPlatformSlug,
} from '../modules/adPulse/types';
import type { ChangeEffectMultipliers } from '../modules/adPulse/syntheticData/syntheticAdData';

const SEED_SOURCE = 'local_mock_data';
const PAYMENT_SCALE: Record<ScenarioName, number> = { large: 11, minimal: 5 };
const DAYS_TO_SEED = 90;
const MOCK_REPORT_MESSAGE_PREFIX = 'Local mock data report';
const PRODUCTION_ENV = 'production';
const MOCK_CHANGE_NOTE_PREFIX = 'Mock data:';

type ScenarioName = 'large' | 'minimal';
type PaymentProviderDb = 'STRIPE' | 'PADDLE' | 'APPLE_IAP' | 'GOOGLE_PLAY';
type AudienceProviderDb = 'INSTAGRAM' | 'FACEBOOK_PAGE' | 'DISCORD';
type CampaignDestination = 'website' | 'instagram' | 'telegram' | 'discord' | 'facebook_page';

type UserSeedTarget = {
  id: string;
  email: string | null;
  name: string;
};

async function getSeedWorkspaceId(user: UserSeedTarget) {
  const workspace = await workspaceService.ensureDefaultWorkspace(user);
  return workspace.id;
}

type PlatformSeedConfig = {
  platform: AdPlatformDb;
  displayName: string;
  accountCount: number;
  campaignsPerAccount: number;
};

type CampaignSeed = {
  platform: AdPlatformDb;
  platformSlug: AdPlatformSlug;
  accountExternalId: string;
  accountName: string;
  campaignId: string;
  campaignName: string;
  destination: CampaignDestination;
  status: 'ACTIVE' | 'PAUSED';
  spendBase: number;
  impressionBase: number;
  clickBase: number;
  conversionBase: number;
  revenueMultiplier: number;
  instagramFollowsBase: number | null;
  instagramProfileVisitsBase: number | null;
};

type AccountSeed = {
  id: string;
  platform: AdPlatformDb;
  platformSlug: AdPlatformSlug;
  externalAccountId: string;
  normalizedAccountId: string;
  name: string;
  campaigns: CampaignSeed[];
};

type ChangeMarkerSeed = {
  id: string;
  accountId: string;
  platform: AdPlatformDb | null;
  campaignId: string | null;
  subcampaignId: string | null;
  date: string;
  type: ChangeMarkerType;
  note: string;
  durationDays: number;
  multipliers: ChangeEffectMultipliers;
  statusAfter?: 'ACTIVE' | 'PAUSED';
};

type LeadAttributionSeed = {
  isAttributed: boolean;
  campaign: CampaignSeed | null;
  source: string | null;
  medium: string | null;
  campaignName: string | null;
  content: string | null;
  adId: string | null;
};

type PaymentAttributionKind = 'paid_ad' | 'audience' | 'direct' | 'unattributed';

type PaymentAttributionSeed = {
  kind: PaymentAttributionKind;
  source: string;
  medium: string | null;
  sourceType: string;
  sourceLabel: string;
  campaignId: string | null;
  campaignName: string | null;
};

type AudienceConnectionSeed = {
  provider: AudienceProviderDb;
  authProvider: 'meta' | 'discord';
  externalAccountId: string;
  name: string;
  sourceType: string;
  baseAudience: number;
  dailyGrowthBase: number;
};

type TelegramSeed = {
  telegramChatId: string;
  username: string;
  title: string;
  baseAudience: number;
  dailyGrowthBase: number;
};

type AudienceSourceReference = {
  id: string;
  provider: string;
  externalSourceId: string;
  name: string;
};

type PersonSeedReference = {
  id: string;
  email: string;
  displayName: string;
  firstSeenAt: Date;
  audienceSourceId: string | null;
};

/** One interaction before a sale. A sale has none, one or several, so the attribution models can differ. */
type JourneyStep = {
  kind: 'ad_click' | 'community_join';
  occurredAt: Date;
  campaign: CampaignSeed;
};

type CreateManyDelegate = {
  createMany(args: { data: unknown[]; skipDuplicates?: boolean }): Promise<unknown>;
};

const largeCompanies = [
  'Northstar Labs',
  'Summit Skincare',
  'Atlas Fitness',
  'Moonshot Courses',
  'Pixel Pantry',
  'Forge SaaS',
  'Cedar Coaching',
  'Nova Supplements',
  'Evergreen Studio',
  'Brightline Apps',
  'Signal Academy',
  'Harbor Commerce',
  'Wildflower Wellness',
  'Apex Creators',
  'Circuit Events',
];

const minimalCompanies = [
  'Bluebird Studio',
  'Canyon Apparel',
  'Freshline Coaching',
  'Oak & Pixel',
];

const largePlatformConfigs: PlatformSeedConfig[] = [
  { platform: 'META', displayName: 'Meta Ads', accountCount: 3, campaignsPerAccount: 12 },
  { platform: 'GOOGLE', displayName: 'Google Ads', accountCount: 3, campaignsPerAccount: 10 },
  { platform: 'TIKTOK', displayName: 'TikTok Ads', accountCount: 3, campaignsPerAccount: 9 },
  { platform: 'LINKEDIN', displayName: 'LinkedIn Ads', accountCount: 2, campaignsPerAccount: 8 },
  { platform: 'REDDIT', displayName: 'Reddit Ads', accountCount: 2, campaignsPerAccount: 7 },
];

const minimalPlatformConfigs: PlatformSeedConfig[] = [
  { platform: 'META', displayName: 'Facebook Ads', accountCount: 4, campaignsPerAccount: 3 },
];

const campaignObjectives = [
  'Prospecting',
  'Retargeting',
  'Lookalike',
  'Launch',
  'Creator Collab',
  'Lead Magnet',
  'Webinar',
  'Community Growth',
  'Evergreen',
  'Trial Push',
  'Holiday Promo',
  'Referral Boost',
];

const largeDestinations: CampaignDestination[] = ['website', 'instagram', 'telegram', 'discord', 'facebook_page'];
const minimalDestinations: CampaignDestination[] = ['website', 'instagram'];
const paymentProviderSlugByDb: Record<PaymentProviderDb, string> = {
  STRIPE: 'stripe',
  PADDLE: 'paddle',
  APPLE_IAP: 'apple_iap',
  GOOGLE_PLAY: 'google_play',
};

function deterministicUuid(input: string): string {
  const chars = createHash('sha256').update(input).digest('hex').slice(0, 32).split('');
  chars[12] = '4';
  chars[16] = ((Number.parseInt(chars[16], 16) & 0x3) | 0x8).toString(16);
  const hex = chars.join('');

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function round(value: number, precision = 2): number {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function dateKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function toUtcDate(value: string, endOfDay = false): Date {
  return new Date(`${value}${endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z'}`);
}

function atUtcTime(value: string, hour: number, minute: number): Date {
  return new Date(`${value}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`);
}

function addDays(value: Date, days: number): Date {
  const next = new Date(value);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function listRecentDateKeys(days: number): string[] {
  const today = new Date();
  const reference = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const dates: string[] = [];

  for (let offset = days; offset >= 1; offset -= 1) {
    dates.push(dateKey(addDays(reference, -offset)));
  }

  return dates;
}

function dateDaysAgo(dates: string[], daysAgo: number): string {
  const index = Math.max(0, Math.min(dates.length - 1, dates.length - 1 - daysAgo));
  return dates[index];
}

function toJson(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

async function createManyInChunks(delegate: CreateManyDelegate, data: unknown[], chunkSize = 1000): Promise<number> {
  let total = 0;
  for (let index = 0; index < data.length; index += chunkSize) {
    const chunk = data.slice(index, index + chunkSize);
    if (chunk.length === 0) {
      continue;
    }

    const result = await delegate.createMany({ data: chunk, skipDuplicates: true }) as { count?: number };
    total += result.count || chunk.length;
  }

  return total;
}

function buildCampaignSeeds(input: {
  scenario: ScenarioName;
  platform: AdPlatformDb;
  accountExternalId: string;
  accountName: string;
  accountIndex: number;
  campaignCount: number;
}): CampaignSeed[] {
  const platformSlug = platformDbToSlug[input.platform];
  const destinations = input.scenario === 'minimal' ? minimalDestinations : largeDestinations;

  return Array.from({ length: input.campaignCount }, (_, campaignIndex) => {
    const objective = campaignObjectives[campaignIndex % campaignObjectives.length];
    const destination = destinations[(input.accountIndex + campaignIndex) % destinations.length];
    const destinationLabel = destination.replace('_', ' ');
    const campaignId = `${platformSlug}_${input.accountIndex + 1}_${campaignIndex + 1}_${destination}`;
    // Together with PAYMENT_SCALE this keeps attributed ROAS near 1.5.
    const adScale = 0.4;
    const spendScale = input.scenario === 'large' ? 1 : 0.65;
    const base = 42 + input.accountIndex * 11 + campaignIndex * 7;
    const instagramRelated = platformSlug === 'meta' && (destination === 'instagram' || campaignIndex % 5 === 0);

    return {
      platform: input.platform,
      platformSlug,
      accountExternalId: input.accountExternalId,
      accountName: input.accountName,
      campaignId,
      campaignName: `${input.accountName} ${objective} to ${destinationLabel}`,
      destination,
      status: campaignIndex % 11 === 0 ? 'PAUSED' : 'ACTIVE',
      spendBase: round((base + 60) * spendScale * adScale),
      impressionBase: Math.round((base * 170 + 6200) * (spendScale + 0.45) * adScale),
      clickBase: Math.round((base * 3.8 + 120) * (spendScale + 0.3) * adScale),
      conversionBase: round((campaignIndex % 4) + 2 + input.accountIndex * 0.4, 1),
      revenueMultiplier: 38 + (campaignIndex % 6) * 11 + input.accountIndex * 3,
      instagramFollowsBase: instagramRelated ? 8 + (campaignIndex % 6) * 2 : null,
      instagramProfileVisitsBase: instagramRelated ? 38 + (campaignIndex % 8) * 5 : null,
    };
  });
}

function buildAudienceConnectionSeeds(scenario: ScenarioName): AudienceConnectionSeed[] {
  const instagramCount = scenario === 'large' ? 8 : 2;
  const facebookCount = scenario === 'large' ? 6 : 1;
  const discordCount = scenario === 'large' ? 5 : 0;
  const rows: AudienceConnectionSeed[] = [];

  for (let index = 0; index < instagramCount; index += 1) {
    rows.push({
      provider: 'INSTAGRAM',
      authProvider: 'meta',
      externalAccountId: `mock_ig_${index + 1}`,
      name: `${scenario === 'large' ? largeCompanies[index % largeCompanies.length] : minimalCompanies[index % minimalCompanies.length]} Instagram`,
      sourceType: 'social_profile',
      baseAudience: scenario === 'large' ? 12_000 + index * 1850 : 1600 + index * 420,
      dailyGrowthBase: scenario === 'large' ? 35 + index * 4 : 5 + index,
    });
  }

  for (let index = 0; index < facebookCount; index += 1) {
    rows.push({
      provider: 'FACEBOOK_PAGE',
      authProvider: 'meta',
      externalAccountId: `mock_fb_page_${index + 1}`,
      name: `${scenario === 'large' ? largeCompanies[(index + 3) % largeCompanies.length] : minimalCompanies[(index + 2) % minimalCompanies.length]} Facebook Page`,
      sourceType: 'social_page',
      baseAudience: scenario === 'large' ? 18_000 + index * 2300 : 2400,
      dailyGrowthBase: scenario === 'large' ? 22 + index * 3 : 4,
    });
  }

  for (let index = 0; index < discordCount; index += 1) {
    rows.push({
      provider: 'DISCORD',
      authProvider: 'discord',
      externalAccountId: `mock_discord_${index + 1}`,
      name: `${largeCompanies[(index + 7) % largeCompanies.length]} Discord`,
      sourceType: 'community_server',
      baseAudience: 3600 + index * 750,
      dailyGrowthBase: 16 + index * 2,
    });
  }

  return rows;
}

function buildTelegramSeeds(scenario: ScenarioName): TelegramSeed[] {
  if (scenario === 'minimal') {
    return [];
  }

  return Array.from({ length: 6 }, (_, index) => ({
    telegramChatId: `-100900000${index + 1}`,
    username: `mock_channel_${index + 1}`,
    title: `${largeCompanies[(index + 4) % largeCompanies.length]} Telegram`,
    baseAudience: 5200 + index * 920,
    dailyGrowthBase: 24 + index * 3,
  }));
}

function pickCampaign(
  accounts: AccountSeed[],
  usedCampaignIds: Set<string>,
  predicate: (campaign: CampaignSeed, account: AccountSeed) => boolean,
): CampaignSeed {
  const campaigns = accounts.flatMap((account) => account.campaigns.map((campaign) => ({ campaign, account })));
  const preferred = campaigns.find(({ campaign, account }) => !usedCampaignIds.has(campaign.campaignId) && predicate(campaign, account));
  const fallback = preferred || campaigns.find(({ campaign }) => !usedCampaignIds.has(campaign.campaignId)) || campaigns[0];

  if (!fallback) {
    throw new Error('Cannot seed change markers without campaigns.');
  }

  usedCampaignIds.add(fallback.campaign.campaignId);
  return fallback.campaign;
}

function findAccount(accounts: AccountSeed[], platform: AdPlatformDb): AccountSeed {
  const account = accounts.find((candidate) => candidate.platform === platform) || accounts[0];
  if (!account) {
    throw new Error('Cannot seed account-scoped change markers without ad accounts.');
  }

  return account;
}

function createChangeMarkerSeed(input: {
  user: UserSeedTarget;
  scenario: ScenarioName;
  key: string;
  campaign?: CampaignSeed;
  account?: AccountSeed;
  date: string;
  type: ChangeMarkerType;
  note: string;
  durationDays?: number;
  multipliers: ChangeEffectMultipliers;
  statusAfter?: 'ACTIVE' | 'PAUSED';
}): ChangeMarkerSeed {
  const platform = input.campaign?.platform || input.account?.platform || null;
  const accountId = input.campaign
    ? normalizePlatformAccountId(input.campaign.platform, input.campaign.accountExternalId)
    : input.account?.normalizedAccountId || globalChangeMarkerAccountId;

  return {
    id: deterministicUuid(`${input.user.id}:${input.scenario}:change:${input.key}`),
    accountId,
    platform,
    campaignId: input.campaign?.campaignId || null,
    subcampaignId: null,
    date: input.date,
    type: input.type,
    note: `${MOCK_CHANGE_NOTE_PREFIX} ${input.note}`.slice(0, 160),
    durationDays: input.durationDays ?? 21,
    multipliers: input.multipliers,
    statusAfter: input.statusAfter,
  };
}

function buildChangeMarkerSeeds(user: UserSeedTarget, scenario: ScenarioName, accounts: AccountSeed[], dates: string[]): ChangeMarkerSeed[] {
  const usedCampaignIds = new Set<string>();

  if (scenario === 'minimal') {
    const landingCampaign = pickCampaign(accounts, usedCampaignIds, (campaign) => campaign.platform === 'META' && campaign.destination === 'website');
    const creativeCampaign = pickCampaign(accounts, usedCampaignIds, (campaign) => campaign.platform === 'META' && campaign.destination === 'instagram');
    const budgetCampaign = pickCampaign(accounts, usedCampaignIds, (campaign) => campaign.platform === 'META' && campaign.status === 'ACTIVE');
    const offerCampaign = pickCampaign(accounts, usedCampaignIds, (campaign) => campaign.platform === 'META');

    return [
      createChangeMarkerSeed({
        user,
        scenario,
        key: 'landing-page-cleanup',
        campaign: landingCampaign,
        date: dateDaysAgo(dates, 58),
        type: 'CHANGED_LANDING_PAGE',
        note: 'simplified the offer page headline and checkout CTA.',
        multipliers: { clicks: 1.06, conversions: 1.36, revenue: 1.42 },
      }),
      createChangeMarkerSeed({
        user,
        scenario,
        key: 'creative-refresh',
        campaign: creativeCampaign,
        date: dateDaysAgo(dates, 34),
        type: 'UPDATED_CREATIVE',
        note: 'replaced static Facebook creative with creator testimonial ads.',
        multipliers: { impressions: 1.05, clicks: 1.42, conversions: 1.12, revenue: 1.1, instagramFollows: 1.28, instagramProfileVisits: 1.32 },
      }),
      createChangeMarkerSeed({
        user,
        scenario,
        key: 'budget-trim',
        campaign: budgetCampaign,
        date: dateDaysAgo(dates, 20),
        type: 'DECREASED_BUDGET',
        note: 'trimmed budget after weekday CPA drifted above target.',
        multipliers: { spend: 0.72, impressions: 0.78, clicks: 0.82, conversions: 0.92, revenue: 0.98 },
      }),
      createChangeMarkerSeed({
        user,
        scenario,
        key: 'recent-offer-test',
        campaign: offerCampaign,
        date: dateDaysAgo(dates, 2),
        type: 'CHANGED_OFFER',
        note: 'started a limited-time bonus offer; still too recent to judge.',
        durationDays: 14,
        multipliers: { clicks: 1.04, conversions: 1.18, revenue: 1.22 },
      }),
    ];
  }

  const metaLandingCampaign = pickCampaign(accounts, usedCampaignIds, (campaign) => campaign.platform === 'META' && campaign.destination === 'website');
  const tiktokCreativeCampaign = pickCampaign(accounts, usedCampaignIds, (campaign) => campaign.platform === 'TIKTOK' && campaign.status === 'ACTIVE');
  const linkedinBudgetCampaign = pickCampaign(accounts, usedCampaignIds, (campaign) => campaign.platform === 'LINKEDIN' && campaign.status === 'ACTIVE');
  const redditPausedCampaign = pickCampaign(accounts, usedCampaignIds, (campaign) => campaign.platform === 'REDDIT' && campaign.status === 'ACTIVE');
  const offerCampaign = pickCampaign(accounts, usedCampaignIds, (campaign) => (campaign.platform === 'META' || campaign.platform === 'GOOGLE') && campaign.status === 'ACTIVE');
  const budgetDecreaseCampaign = pickCampaign(accounts, usedCampaignIds, (campaign) => campaign.platform === 'GOOGLE' && campaign.status === 'ACTIVE');
  const recentBiddingCampaign = pickCampaign(accounts, usedCampaignIds, (campaign) => campaign.platform === 'GOOGLE' && campaign.status === 'ACTIVE');
  const googleAccount = findAccount(accounts, 'GOOGLE');

  return [
    createChangeMarkerSeed({
      user,
      scenario,
      key: 'landing-page-redesign',
      campaign: metaLandingCampaign,
      date: dateDaysAgo(dates, 63),
      type: 'CHANGED_LANDING_PAGE',
      note: 'launched a shorter landing page with proof blocks above the fold.',
      multipliers: { clicks: 1.08, conversions: 1.42, revenue: 1.4, instagramProfileVisits: 1.08 },
    }),
    createChangeMarkerSeed({
      user,
      scenario,
      key: 'tiktok-creative-refresh',
      campaign: tiktokCreativeCampaign,
      date: dateDaysAgo(dates, 49),
      type: 'UPDATED_CREATIVE',
      note: 'rotated in new UGC hooks after creative fatigue showed up.',
      multipliers: { impressions: 1.1, clicks: 1.48, conversions: 1.16, revenue: 1.12 },
    }),
    createChangeMarkerSeed({
      user,
      scenario,
      key: 'google-targeting-tightened',
      account: googleAccount,
      date: dateDaysAgo(dates, 39),
      type: 'CHANGED_TARGETING',
      note: 'excluded low-intent geo clusters and tightened remarketing audiences.',
      multipliers: { spend: 0.94, impressions: 0.84, clicks: 1.05, conversions: 1.28, revenue: 1.24 },
    }),
    createChangeMarkerSeed({
      user,
      scenario,
      key: 'linkedin-budget-scale',
      campaign: linkedinBudgetCampaign,
      date: dateDaysAgo(dates, 30),
      type: 'INCREASED_BUDGET',
      note: 'scaled the winning LinkedIn account-based campaign by 55%.',
      multipliers: { spend: 1.55, impressions: 1.56, clicks: 1.62, conversions: 1.84, revenue: 1.94 },
    }),
    createChangeMarkerSeed({
      user,
      scenario,
      key: 'reddit-pause',
      campaign: redditPausedCampaign,
      date: dateDaysAgo(dates, 22),
      type: 'PAUSED_CAMPAIGN',
      note: 'paused a Reddit test after comment quality dropped.',
      multipliers: { spend: 0.12, impressions: 0.12, clicks: 0.12, conversions: 0.08, revenue: 0.08 },
      statusAfter: 'PAUSED',
    }),
    createChangeMarkerSeed({
      user,
      scenario,
      key: 'offer-bundle',
      campaign: offerCampaign,
      date: dateDaysAgo(dates, 16),
      type: 'CHANGED_OFFER',
      note: 'bundled onboarding support with annual plans.',
      multipliers: { spend: 1.02, clicks: 1.08, conversions: 1.54, revenue: 1.82 },
    }),
    createChangeMarkerSeed({
      user,
      scenario,
      key: 'budget-decrease',
      campaign: budgetDecreaseCampaign,
      date: dateDaysAgo(dates, 73),
      type: 'DECREASED_BUDGET',
      note: 'cut budget on a stable Google campaign to protect blended ROAS.',
      multipliers: { spend: 0.72, impressions: 0.78, clicks: 0.82, conversions: 0.96, revenue: 1.02 },
    }),
    createChangeMarkerSeed({
      user,
      scenario,
      key: 'recent-bidding-change',
      campaign: recentBiddingCampaign,
      date: dateDaysAgo(dates, 2),
      type: 'CHANGED_BIDDING',
      note: 'moved a Google campaign to value-based bidding; still too recent to judge.',
      durationDays: 14,
      multipliers: { spend: 1.12, clicks: 1.18, conversions: 1.16, revenue: 1.18 },
    }),
  ];
}

function buildLeadAttributionSeed(index: number, source: AudienceSourceReference | undefined, campaigns: CampaignSeed[]): LeadAttributionSeed {
  const campaign = campaigns.length > 0 ? campaigns[(index * 5) % campaigns.length] : null;
  const isAttributed = Boolean(source && campaign && index % 4 !== 0);
  if (!isAttributed || !campaign) {
    return {
      isAttributed: false,
      campaign: null,
      source: null,
      medium: null,
      campaignName: null,
      content: null,
      adId: null,
    };
  }

  return {
    isAttributed: true,
    campaign,
    source: campaign.platformSlug,
    medium: 'paid_social',
    campaignName: campaign.campaignName,
    content: source?.provider || campaign.destination,
    adId: `${campaign.campaignId}_lead_ad_${index % 6}`,
  };
}

function audienceSourceFromCampaign(campaign: CampaignSeed, paymentIndex: number): string {
  if (campaign.destination === 'telegram' || campaign.destination === 'discord' || campaign.destination === 'instagram') {
    return campaign.destination;
  }

  if (campaign.destination === 'facebook_page') {
    return 'facebook_page';
  }

  return paymentIndex % 2 === 0 ? 'instagram' : 'telegram';
}

function buildPaymentAttributionSeed(paymentIndex: number, campaign: CampaignSeed): PaymentAttributionSeed {
  const bucket = paymentIndex % 10;

  if (bucket < 6) {
    return {
      kind: 'paid_ad',
      source: campaign.platformSlug,
      medium: 'paid',
      sourceType: campaign.destination,
      sourceLabel: campaign.campaignName,
      campaignId: campaign.campaignId,
      campaignName: campaign.campaignName,
    };
  }

  if (bucket < 8) {
    const source = audienceSourceFromCampaign(campaign, paymentIndex);
    return {
      kind: 'audience',
      source,
      medium: 'community',
      sourceType: source,
      sourceLabel: `${source.replace('_', ' ')} community attribution`,
      campaignId: null,
      campaignName: `${source.replace('_', ' ')} community growth`,
    };
  }

  if (bucket === 8) {
    return {
      kind: 'direct',
      source: 'direct',
      medium: null,
      sourceType: 'direct',
      sourceLabel: 'Direct / unattributed checkout',
      campaignId: null,
      campaignName: null,
    };
  }

  return {
    kind: 'unattributed',
    source: 'unattributed',
    medium: null,
    sourceType: 'unattributed',
    sourceLabel: 'Unattributed checkout',
    campaignId: null,
    campaignName: null,
  };
}

/** Some buyers saw two ads, some joined a community in between, and some came straight to the checkout. */
function buildJourney(input: {
  kind: PaymentAttributionKind; paymentIndex: number; campaign: CampaignSeed; otherCampaign: CampaignSeed; touchOccurredAt: Date; occurredAt: Date;
}): JourneyStep[] {
  const { kind, paymentIndex, campaign, otherCampaign, touchOccurredAt, occurredAt } = input;
  const earlier = addDays(touchOccurredAt, -(1 + (paymentIndex % 5)));
  const between = new Date((touchOccurredAt.getTime() + occurredAt.getTime()) / 2);

  if (kind === 'paid_ad') {
    return [
      ...(paymentIndex % 3 === 0 ? [{ kind: 'ad_click' as const, occurredAt: earlier, campaign: otherCampaign }] : []),
      // Joined before the last ad, so "last touch" and "community aware" credit different steps.
      ...(paymentIndex % 6 === 0 ? [{ kind: 'community_join' as const, occurredAt: new Date((earlier.getTime() + touchOccurredAt.getTime()) / 2), campaign: otherCampaign }] : []),
      { kind: 'ad_click', occurredAt: touchOccurredAt, campaign },
      ...(paymentIndex % 3 === 1 ? [{ kind: 'community_join' as const, occurredAt: between, campaign }] : []),
    ];
  }
  if (kind === 'audience') {
    return [
      ...(paymentIndex % 2 === 0 ? [{ kind: 'ad_click' as const, occurredAt: earlier, campaign }] : []),
      { kind: 'community_join', occurredAt: touchOccurredAt, campaign },
    ];
  }
  return [];
}

function buildJourneyTouch(input: {
  id: string; step: JourneyStep; paymentIndex: number; profileId: string;
  scenario: ScenarioName; user: UserSeedTarget; workspaceId: string;
}) {
  const { id, step, paymentIndex, profileId, scenario, user, workspaceId } = input;
  const { campaign } = step;
  const isAdClick = step.kind === 'ad_click';
  const community = audienceSourceFromCampaign(campaign, paymentIndex);
  const source = isAdClick ? campaign.platformSlug : community;
  const medium = isAdClick ? 'paid' : 'community';
  const path = isAdClick ? (campaign.destination === 'website' ? 'offer' : campaign.destination) : community;
  const accountId = isAdClick ? normalizePlatformAccountId(campaign.platform, campaign.accountExternalId) : null;
  const campaignId = isAdClick ? campaign.campaignId : null;

  return {
    id,
    profileId,
    workspaceId,
    userId: user.id,
    tenantId: user.id,
    sourceApp: 'seed_mock_data',
    sourceType: isAdClick ? 'ad_click' : 'audience_community_event',
    sourcePlatform: source,
    externalSourceId: accountId || community,
    fingerprint: `${SEED_SOURCE}:${scenario}:touch:${id}`,
    occurredAt: step.occurredAt,
    source,
    medium,
    campaign: isAdClick ? campaign.campaignName : `${community.replace('_', ' ')} community growth`,
    content: isAdClick ? campaign.destination : community,
    landingPath: `/${path}`,
    landingUrl: `https://example.test/${path}`,
    adId: isAdClick ? `${campaign.campaignId}_ad_${paymentIndex % 5}` : null,
    externalCampaignId: campaignId,
    rawParams: toJson({ utm_source: source, utm_medium: medium, utm_campaign: campaignId }),
    metadata: toJson({ source: SEED_SOURCE, scenario, accountId }),
  };
}

/** The event store writes one event for every touch, and the attribution engine reads the events. */
function buildJourneyEvent(touch: ReturnType<typeof buildJourneyTouch>, kind: JourneyStep['kind'], scenario: ScenarioName) {
  const isAdClick = kind === 'ad_click';
  return {
    id: deterministicUuid(`${touch.id}:event`),
    profileId: touch.profileId,
    workspaceId: touch.workspaceId,
    userId: touch.userId,
    tenantId: touch.tenantId,
    type: isAdClick ? 'attribution_touch' : 'joined_community',
    domain: isAdClick ? 'acquisition' : 'community',
    sourceApp: touch.sourceApp,
    sourcePlatform: touch.sourcePlatform,
    externalSourceId: touch.externalSourceId,
    occurredAt: touch.occurredAt,
    dedupeKey: touch.fingerprint,
    metadata: toJson({ source: SEED_SOURCE, scenario }),
    rawPayload: toJson({ source: SEED_SOURCE }),
    attributionTouchId: touch.id,
  };
}

async function cleanupSeededUserData(user: UserSeedTarget, scenario: ScenarioName, dates: string[]): Promise<void> {
  const workspaceId = await getSeedWorkspaceId(user);
  const externalIdPrefix = `${SEED_SOURCE}_${scenario}_`;
  const firstDate = dates[0];
  const lastDate = dates[dates.length - 1];
  const seededEvents = await prisma.adPulseEvent.findMany({
    where: {
      tenantId: user.id,
      workspaceId,
      sourceApp: 'seed_mock_data',
    },
    select: {
      id: true,
      profileId: true,
      purchaseId: true,
      attributionTouchId: true,
    },
  });
  const seededTouches = await prisma.adPulseAttributionTouch.findMany({
    where: {
      tenantId: user.id,
      workspaceId,
      sourceApp: 'seed_mock_data',
    },
    select: {
      id: true,
      profileId: true,
    },
  });
  const seededPurchases = await prisma.adPulsePurchase.findMany({
    where: {
      tenantId: user.id,
      workspaceId,
      externalId: { startsWith: externalIdPrefix },
    },
    select: {
      id: true,
      profileId: true,
      attributedTouchId: true,
    },
  });
  const telegramChats = await prisma.telegramChatConnection.findMany({
    where: {
      userId: user.id,
      workspaceId,
      telegramChatId: { startsWith: '-100900000' },
    },
    select: { id: true },
  });
  const eventIds = seededEvents.map((event) => event.id);
  const purchaseIds = Array.from(new Set([
    ...seededEvents.flatMap((event) => event.purchaseId ? [event.purchaseId] : []),
    ...seededPurchases.map((purchase) => purchase.id),
  ]));
  const touchIds = Array.from(new Set([
    ...seededEvents.flatMap((event) => event.attributionTouchId ? [event.attributionTouchId] : []),
    ...seededTouches.map((touch) => touch.id),
    ...seededPurchases.flatMap((purchase) => purchase.attributedTouchId ? [purchase.attributedTouchId] : []),
  ]));
  const profileIds = Array.from(new Set([
    ...seededEvents.flatMap((event) => event.profileId ? [event.profileId] : []),
    ...seededTouches.map((touch) => touch.profileId),
    ...seededPurchases.map((purchase) => purchase.profileId),
  ]));

  await prisma.paymentRefund.deleteMany({
      where: {
        userId: user.id,
        workspaceId,
        externalRefundId: { startsWith: externalIdPrefix },
    },
  });
  await prisma.paymentRecord.deleteMany({
      where: {
        userId: user.id,
        workspaceId,
        externalPaymentId: { startsWith: externalIdPrefix },
    },
  });
  await prisma.person.deleteMany({
      where: {
        projectId: user.id,
        workspaceId,
        normalizedEmail: { endsWith: `${user.id.slice(0, 6)}@example.test` },
    },
  });
  await prisma.changeMarker.deleteMany({
      where: {
        userId: user.id,
        workspaceId,
        note: { startsWith: MOCK_CHANGE_NOTE_PREFIX },
    },
  });
  await prisma.socialAudienceDailyMetric.deleteMany({
      where: {
        userId: user.id,
        workspaceId,
        externalAccountId: { startsWith: 'mock_' },
      date: firstDate && lastDate ? {
        gte: toUtcDate(firstDate),
        lte: toUtcDate(lastDate),
      } : undefined,
    },
  });
  if (telegramChats.length > 0) {
    await prisma.telegramDailyAggregate.deleteMany({
      where: {
        userId: user.id,
        workspaceId,
        telegramChatConnectionId: { in: telegramChats.map((chat) => chat.id) },
        date: firstDate && lastDate ? {
          gte: toUtcDate(firstDate),
          lte: toUtcDate(lastDate),
        } : undefined,
      },
    });
  }
  if (eventIds.length > 0) {
    await prisma.attributedConversion.deleteMany({
      where: {
        projectId: user.id,
        workspaceId,
        conversionEventId: { in: eventIds },
      },
    });
  }
  if (purchaseIds.length > 0 || touchIds.length > 0 || eventIds.length > 0 || profileIds.length > 0) {
    await prisma.adPulsePurchaseJourneyStep.deleteMany({
      where: {
        workspaceId,
        OR: [
          purchaseIds.length > 0 ? { purchaseId: { in: purchaseIds } } : null,
          touchIds.length > 0 ? { touchId: { in: touchIds } } : null,
          eventIds.length > 0 ? { eventId: { in: eventIds } } : null,
          profileIds.length > 0 ? { profileId: { in: profileIds } } : null,
        ].filter((value): value is NonNullable<typeof value> => Boolean(value)),
      },
    });
  }
  if (purchaseIds.length > 0 || touchIds.length > 0) {
    await prisma.adPulsePurchaseAttributionCredit.deleteMany({
      where: {
        workspaceId,
        OR: [
          purchaseIds.length > 0 ? { purchaseId: { in: purchaseIds } } : null,
          touchIds.length > 0 ? { touchId: { in: touchIds } } : null,
        ].filter((value): value is NonNullable<typeof value> => Boolean(value)),
      },
    });
  }
  if (eventIds.length > 0) {
    await prisma.adPulseEvent.deleteMany({ where: { workspaceId, id: { in: eventIds } } });
  }
  if (purchaseIds.length > 0) {
    await prisma.adPulsePurchase.deleteMany({ where: { workspaceId, id: { in: purchaseIds } } });
  }
  if (touchIds.length > 0) {
    await prisma.adPulseAttributionTouch.deleteMany({ where: { workspaceId, id: { in: touchIds } } });
  }
  if (profileIds.length > 0) {
    await prisma.adPulseIdentityProfile.deleteMany({
      where: {
        id: { in: profileIds },
        workspaceId,
        userId: null,
      },
    });
  }
}

async function activateUser(user: UserSeedTarget): Promise<void> {
  await workspaceService.ensureDefaultWorkspace(user);
  await prisma.user.update({
    where: { id: user.id },
    data: {
      status: 'ACTIVE',
      isActive: true,
      preferredCurrency: 'USD',
    },
  });
}

async function seedAdAccounts(user: UserSeedTarget, scenario: ScenarioName): Promise<AccountSeed[]> {
  const workspaceId = await getSeedWorkspaceId(user);
  const configs = scenario === 'large' ? largePlatformConfigs : minimalPlatformConfigs;
  const companies = scenario === 'large' ? largeCompanies : minimalCompanies;
  const accountSeeds: AccountSeed[] = [];

  for (const config of configs) {
    const connection = await prisma.platformConnection.upsert({
      where: {
        workspaceId_platform: {
          workspaceId,
          platform: config.platform,
        },
      },
      update: {
        status: 'CONNECTED',
        lastSyncedAt: new Date(),
        reconnectRequiredAt: null,
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        metadata: toJson({ source: SEEDED_CONNECTION_SOURCE, seedSource: SEED_SOURCE, scenario }),
      },
      create: {
        userId: user.id,
        workspaceId,
        platform: config.platform,
        externalUserId: `${SEED_SOURCE}_${scenario}_${config.platform.toLowerCase()}`,
        status: 'CONNECTED',
        lastSyncedAt: new Date(),
        metadata: toJson({ source: SEEDED_CONNECTION_SOURCE, seedSource: SEED_SOURCE, scenario }),
      },
    });

    for (let accountIndex = 0; accountIndex < config.accountCount; accountIndex += 1) {
      const company = companies[(accountSeeds.length + accountIndex) % companies.length];
      const platformSlug = platformDbToSlug[config.platform];
      const externalAccountId = config.platform === 'META'
        ? `act_${scenario === 'large' ? 880000 : 440000}${accountSeeds.length + accountIndex + 1}`
        : `${platformSlug}_${scenario}_${accountIndex + 1}_${accountSeeds.length + 1}`;
      const accountName = `${company} ${config.displayName}`;
      const campaigns = buildCampaignSeeds({
        scenario,
        platform: config.platform,
        accountExternalId: externalAccountId,
        accountName,
        accountIndex: accountSeeds.length,
        campaignCount: config.campaignsPerAccount,
      });
      const account = await prisma.adAccount.upsert({
        where: {
          platformConnectionId_externalAccountId: {
            platformConnectionId: connection.id,
            externalAccountId,
          },
        },
        update: {
          name: accountName,
          currency: 'USD',
          timezone: 'UTC',
          isSelected: true,
          status: 'ACTIVE',
          metadata: toJson({
            source: SEED_SOURCE,
            scenario,
            seededMock: {
              campaigns: campaigns.map((campaign) => ({
                id: campaign.campaignId,
                name: campaign.campaignName,
                status: campaign.status,
                spendBase: campaign.spendBase,
                impressionBase: campaign.impressionBase,
                clickBase: campaign.clickBase,
                conversionBase: campaign.conversionBase,
                revenueMultiplier: campaign.revenueMultiplier,
                instagramFollowsBase: campaign.instagramFollowsBase,
                instagramProfileVisitsBase: campaign.instagramProfileVisitsBase,
              })),
            },
          }),
        },
        create: {
          userId: user.id,
          workspaceId,
          platformConnectionId: connection.id,
          externalAccountId,
          name: accountName,
          currency: 'USD',
          timezone: 'UTC',
          isSelected: true,
          status: 'ACTIVE',
          metadata: toJson({
            source: SEED_SOURCE,
            scenario,
            seededMock: {
              campaigns: campaigns.map((campaign) => ({
                id: campaign.campaignId,
                name: campaign.campaignName,
                status: campaign.status,
                spendBase: campaign.spendBase,
                impressionBase: campaign.impressionBase,
                clickBase: campaign.clickBase,
                conversionBase: campaign.conversionBase,
                revenueMultiplier: campaign.revenueMultiplier,
                instagramFollowsBase: campaign.instagramFollowsBase,
                instagramProfileVisitsBase: campaign.instagramProfileVisitsBase,
              })),
            },
          }),
        },
      });

      accountSeeds.push({
        id: account.id,
        platform: config.platform,
        platformSlug,
        externalAccountId,
        normalizedAccountId: normalizePlatformAccountId(config.platform, externalAccountId),
        name: accountName,
        campaigns,
      });
    }
  }

  await prisma.reportConfig.upsert({
    where: { workspaceId },
    update: {
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'DAILY',
      reportPeriod: 'LAST_7_DAYS',
      comparisonMode: 'PREVIOUS_PERIOD',
      funnelType: scenario === 'large' ? 'audienceGrowth' : 'directResponse',
      primaryKpi: 'purchase',
      includedPlatforms: toJson(Array.from(new Set(accountSeeds.map((account) => account.platform)))),
      includedAccountIds: toJson(accountSeeds.map((account) => account.id)),
      deliveryChannels: toJson(resolveDefaultReportDeliveryChannels(user.email)),
      isEnabled: resolveDefaultReportDeliveryChannels(user.email).length > 0,
    },
    create: {
      userId: user.id,
      workspaceId,
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'DAILY',
      reportPeriod: 'LAST_7_DAYS',
      comparisonMode: 'PREVIOUS_PERIOD',
      funnelType: scenario === 'large' ? 'audienceGrowth' : 'directResponse',
      primaryKpi: 'purchase',
      includedPlatforms: toJson(Array.from(new Set(accountSeeds.map((account) => account.platform)))),
      includedAccountIds: toJson(accountSeeds.map((account) => account.id)),
      deliveryChannels: toJson(resolveDefaultReportDeliveryChannels(user.email)),
      isEnabled: resolveDefaultReportDeliveryChannels(user.email).length > 0,
    },
  });

  return accountSeeds;
}

async function seedChangeMarkers(user: UserSeedTarget, changeMarkers: ChangeMarkerSeed[]): Promise<number> {
  const workspaceId = await getSeedWorkspaceId(user);
  for (const marker of changeMarkers) {
    await prisma.changeMarker.upsert({
      where: { id: marker.id },
      update: {
        accountId: marker.accountId,
        platform: marker.platform,
        campaignId: marker.campaignId,
        subcampaignId: marker.subcampaignId,
        date: toUtcDate(marker.date),
        type: marker.type,
        note: marker.note,
      },
      create: {
        id: marker.id,
        userId: user.id,
        workspaceId,
        accountId: marker.accountId,
        platform: marker.platform,
        campaignId: marker.campaignId,
        subcampaignId: marker.subcampaignId,
        date: toUtcDate(marker.date),
        type: marker.type,
        note: marker.note,
      },
    });
  }

  return changeMarkers.length;
}

/** The mock provider reads these, so live demo reports show the same changes as the saved ones. */
async function storeChangeEffects(accounts: AccountSeed[], changeMarkers: ChangeMarkerSeed[]) {
  for (const account of accounts) {
    const changeEffects = changeMarkers
      .filter((marker) => (!marker.platform || marker.platform === account.platform)
        && (marker.accountId === globalChangeMarkerAccountId || marker.accountId === account.normalizedAccountId))
      .map(({ id, campaignId, date, durationDays, multipliers, statusAfter }) => ({ id, campaignId, date, durationDays, multipliers, statusAfter }));
    const stored = await prisma.adAccount.findUniqueOrThrow({ where: { id: account.id }, select: { metadata: true } });
    const metadata = stored.metadata as { seededMock: Record<string, unknown> };
    await prisma.adAccount.update({
      where: { id: account.id },
      data: { metadata: toJson({ ...metadata, seededMock: { ...metadata.seededMock, changeEffects } }) },
    });
  }
}

/** Saved days come from the real report path, so attribution, totals and provenance match what the app would store itself. */
async function seedDailySnapshots(user: UserSeedTarget, dates: string[]): Promise<void> {
  const scope = { userId: user.id, workspaceId: await getSeedWorkspaceId(user) };
  await prisma.reportRun.deleteMany({ where: { ...scope, message: { startsWith: MOCK_REPORT_MESSAGE_PREFIX } } });
  const reportingService = new ReportingService();
  for (const date of dates) {
    await reportingService.generateReport(scope, false, { startDate: date, endDate: date, disableComparison: true, purpose: 'daily_snapshot' });
  }
}

async function seedSocialAudience(user: UserSeedTarget, scenario: ScenarioName, dates: string[]): Promise<AudienceSourceReference[]> {
  const workspaceId = await getSeedWorkspaceId(user);
  const sourceReferences: AudienceSourceReference[] = [];
  const authIds = new Map<string, string>();
  const connectionSeeds = buildAudienceConnectionSeeds(scenario);

  for (const authProvider of Array.from(new Set(connectionSeeds.map((seed) => seed.authProvider)))) {
    const auth = await prisma.socialAudienceAuthConnection.upsert({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: authProvider,
        },
      },
      update: {
        status: 'CONNECTED',
        lastSyncedAt: new Date(),
        reconnectRequiredAt: null,
        metadata: toJson({ source: SEEDED_CONNECTION_SOURCE, seedSource: SEED_SOURCE, scenario }),
      },
      create: {
        userId: user.id,
        workspaceId,
        provider: authProvider,
        externalUserId: `${SEED_SOURCE}_${scenario}_${authProvider}`,
        status: 'CONNECTED',
        lastSyncedAt: new Date(),
        metadata: toJson({ source: SEEDED_CONNECTION_SOURCE, seedSource: SEED_SOURCE, scenario }),
      },
    });
    authIds.set(authProvider, auth.id);
  }

  const metricRows: unknown[] = [];
  for (const seed of connectionSeeds) {
    const authConnectionId = authIds.get(seed.authProvider);
    if (!authConnectionId) {
      continue;
    }

    const connection = await prisma.socialAudienceConnection.upsert({
      where: {
        workspaceId_provider_externalAccountId: {
          workspaceId,
          provider: seed.provider,
          externalAccountId: seed.externalAccountId,
        },
      },
      update: {
        authConnectionId,
        externalAccountName: seed.name,
        isSelected: true,
        status: 'CONNECTED',
        lastSyncedAt: new Date(),
        reconnectRequiredAt: null,
        metadata: toJson({ source: SEEDED_CONNECTION_SOURCE, seedSource: SEED_SOURCE, scenario, sourceType: seed.sourceType }),
      },
      create: {
        userId: user.id,
        workspaceId,
        authConnectionId,
        provider: seed.provider,
        externalAccountId: seed.externalAccountId,
        externalAccountName: seed.name,
        isSelected: true,
        status: 'CONNECTED',
        lastSyncedAt: new Date(),
        metadata: toJson({ source: SEEDED_CONNECTION_SOURCE, seedSource: SEED_SOURCE, scenario, sourceType: seed.sourceType }),
      },
    });

    const audienceSource = await prisma.audienceSource.upsert({
      where: {
        workspaceId_provider_externalSourceId: {
          workspaceId,
          provider: seed.provider.toLowerCase(),
          externalSourceId: seed.externalAccountId,
        },
      },
      update: {
        sourceType: seed.sourceType,
        name: seed.name,
        status: 'active',
        metadata: toJson({ source: SEED_SOURCE, scenario }),
      },
      create: {
        projectId: user.id,
        workspaceId,
        provider: seed.provider.toLowerCase(),
        sourceType: seed.sourceType,
        name: seed.name,
        externalSourceId: seed.externalAccountId,
        status: 'active',
        metadata: toJson({ source: SEED_SOURCE, scenario }),
      },
    });
    sourceReferences.push({ id: audienceSource.id, provider: audienceSource.provider, externalSourceId: seed.externalAccountId, name: seed.name });

    let runningAudience = seed.baseAudience;
    dates.forEach((currentDate, dateIndex) => {
      const dailyGrowth = Math.max(0, Math.round(seed.dailyGrowthBase + Math.sin((dateIndex + seed.baseAudience) / 7) * seed.dailyGrowthBase * 0.45 + (dateIndex % 5)));
      runningAudience += dailyGrowth;
      metricRows.push({
        userId: user.id,
        workspaceId,
        socialAudienceConnectionId: connection.id,
        provider: seed.provider,
        externalAccountId: seed.externalAccountId,
        date: toUtcDate(currentDate),
        audienceCountEndOfDay: runningAudience,
        netNewAudience: dailyGrowth,
        rawPayload: toJson({ source: SEED_SOURCE, dailyGrowth }),
      });
    });
  }

  await createManyInChunks(prisma.socialAudienceDailyMetric as unknown as CreateManyDelegate, metricRows);
  return sourceReferences;
}

async function seedTelegramAudience(user: UserSeedTarget, scenario: ScenarioName, dates: string[]): Promise<AudienceSourceReference[]> {
  const workspaceId = await getSeedWorkspaceId(user);
  const seeds = buildTelegramSeeds(scenario);
  if (seeds.length === 0) {
    return [];
  }

  const integration = await prisma.telegramIntegration.upsert({
    where: { workspaceId },
    update: {
      mode: 'SHARED_BOT',
      botUsername: 'adpulse_mock_bot',
      webhookStatus: 'CONFIGURED',
      connectedAt: new Date(),
      metadata: toJson({ source: SEED_SOURCE, scenario }),
    },
    create: {
      userId: user.id,
      workspaceId,
      mode: 'SHARED_BOT',
      botUsername: 'adpulse_mock_bot',
      webhookStatus: 'CONFIGURED',
      webhookKey: deterministicUuid(`${user.id}:${scenario}:telegram:webhook`),
      connectedAt: new Date(),
      metadata: toJson({ source: SEED_SOURCE, scenario }),
    },
  });

  const aggregateRows: unknown[] = [];
  const sourceReferences: AudienceSourceReference[] = [];
  for (const seed of seeds) {
    const chat = await prisma.telegramChatConnection.upsert({
      where: {
        workspaceId_telegramChatId: {
          workspaceId,
          telegramChatId: seed.telegramChatId,
        },
      },
      update: {
        telegramIntegrationId: integration.id,
        telegramChatUsername: seed.username,
        telegramChatTitle: seed.title,
        chatType: 'CHANNEL',
        isActive: true,
        connectionMethod: 'USERNAME',
        metadata: toJson({ source: SEED_SOURCE, scenario }),
      },
      create: {
        userId: user.id,
        workspaceId,
        telegramIntegrationId: integration.id,
        telegramChatId: seed.telegramChatId,
        telegramChatUsername: seed.username,
        telegramChatTitle: seed.title,
        chatType: 'CHANNEL',
        isActive: true,
        connectionMethod: 'USERNAME',
        metadata: toJson({ source: SEED_SOURCE, scenario }),
      },
    });

    const audienceSource = await prisma.audienceSource.upsert({
      where: {
        workspaceId_provider_externalSourceId: {
          workspaceId,
          provider: 'telegram',
          externalSourceId: seed.telegramChatId,
        },
      },
      update: {
        sourceType: 'telegram_channel',
        name: seed.title,
        status: 'active',
        metadata: toJson({ source: SEED_SOURCE, scenario }),
      },
      create: {
        projectId: user.id,
        workspaceId,
        provider: 'telegram',
        sourceType: 'telegram_channel',
        name: seed.title,
        externalSourceId: seed.telegramChatId,
        status: 'active',
        metadata: toJson({ source: SEED_SOURCE, scenario }),
      },
    });
    sourceReferences.push({ id: audienceSource.id, provider: 'telegram', externalSourceId: seed.telegramChatId, name: seed.title });

    let runningAudience = seed.baseAudience;
    dates.forEach((currentDate, dateIndex) => {
      const acquired = Math.max(0, Math.round(seed.dailyGrowthBase + Math.sin((dateIndex + seed.baseAudience) / 6) * seed.dailyGrowthBase * 0.4 + (dateIndex % 6)));
      const botStarts = Math.max(0, Math.round(acquired * 1.35));
      runningAudience += acquired;
      const dimensionKey = `chat:${chat.id}`;
      aggregateRows.push(
        {
          userId: user.id,
          workspaceId,
          telegramIntegrationId: integration.id,
          telegramChatConnectionId: chat.id,
          date: toUtcDate(currentDate),
          metricKey: 'MEMBER_COUNT_TOTAL',
          metricValue: runningAudience,
          dimensionKey,
          dimensions: toJson({ telegramChatId: seed.telegramChatId }),
        },
        {
          userId: user.id,
          workspaceId,
          telegramIntegrationId: integration.id,
          telegramChatConnectionId: chat.id,
          date: toUtcDate(currentDate),
          metricKey: 'MEMBER_COUNT_DELTA',
          metricValue: acquired,
          dimensionKey,
          dimensions: toJson({ telegramChatId: seed.telegramChatId }),
        },
        {
          userId: user.id,
          workspaceId,
          telegramIntegrationId: integration.id,
          telegramChatConnectionId: chat.id,
          date: toUtcDate(currentDate),
          metricKey: 'ACQUIRED_USERS',
          metricValue: acquired,
          dimensionKey,
          dimensions: toJson({ telegramChatId: seed.telegramChatId }),
        },
        {
          userId: user.id,
          workspaceId,
          telegramIntegrationId: integration.id,
          telegramChatConnectionId: chat.id,
          date: toUtcDate(currentDate),
          metricKey: 'BOT_STARTS',
          metricValue: botStarts,
          dimensionKey,
          dimensions: toJson({ telegramChatId: seed.telegramChatId }),
        },
      );
    });

    await prisma.telegramTrackedLink.upsert({
      where: { id: deterministicUuid(`${user.id}:${scenario}:telegram:link:${seed.telegramChatId}`) },
      update: {
        telegramIntegrationId: integration.id,
        telegramChatConnectionId: chat.id,
        telegramChatId: seed.telegramChatId,
        inviteLinkHash: `mock_${seed.username}`,
        inviteLinkUrl: `https://t.me/${seed.username}?start=mock`,
        source: 'meta',
        medium: 'paid_social',
        campaign: `${seed.username}_community_growth`,
        destinationType: 'CHANNEL',
        isActive: true,
      },
      create: {
        id: deterministicUuid(`${user.id}:${scenario}:telegram:link:${seed.telegramChatId}`),
        userId: user.id,
        workspaceId,
        telegramIntegrationId: integration.id,
        telegramChatConnectionId: chat.id,
        telegramChatId: seed.telegramChatId,
        inviteLinkHash: `mock_${seed.username}`,
        inviteLinkUrl: `https://t.me/${seed.username}?start=mock`,
        source: 'meta',
        medium: 'paid_social',
        campaign: `${seed.username}_community_growth`,
        destinationType: 'CHANNEL',
        isActive: true,
      },
    });
  }

  await createManyInChunks(prisma.telegramDailyAggregate as unknown as CreateManyDelegate, aggregateRows);
  return sourceReferences;
}

function buildPersonReferences(user: UserSeedTarget, scenario: ScenarioName, count: number, dates: string[], sources: AudienceSourceReference[]): PersonSeedReference[] {
  return Array.from({ length: count }, (_, index) => {
    const firstName = ['Mia', 'Noah', 'Ava', 'Leo', 'Ivy', 'Eli', 'Nora', 'Theo', 'Lena', 'Kai'][index % 10];
    const lastName = ['Stone', 'Rivera', 'Chen', 'Patel', 'Morgan', 'Wright', 'Kim', 'Baker', 'Ross', 'Gray'][Math.floor(index / 10) % 10];
    const prefix = scenario === 'large' ? 'large' : 'small';

    return {
      id: deterministicUuid(`${user.id}:${scenario}:person:${index}`),
      email: `${prefix}.${index + 1}.${user.id.slice(0, 6)}@example.test`,
      displayName: `${firstName} ${lastName}`,
      firstSeenAt: atUtcTime(dates[index % dates.length], 9 + (index % 9), (index * 7) % 60),
      audienceSourceId: sources[index % Math.max(1, sources.length)]?.id || null,
    };
  });
}

async function seedAudiencePeople(user: UserSeedTarget, scenario: ScenarioName, dates: string[], sources: AudienceSourceReference[], accounts: AccountSeed[]): Promise<PersonSeedReference[]> {
  const workspaceId = await getSeedWorkspaceId(user);
  const peopleCount = scenario === 'large' ? 520 : 90;
  const people = buildPersonReferences(user, scenario, peopleCount, dates, sources);
  const campaigns = accounts.flatMap((account) => account.campaigns);
  const personRows: Prisma.PersonCreateManyInput[] = [];
  const identityRows: Prisma.PersonIdentityCreateManyInput[] = [];
  const membershipRows: Prisma.AudienceMembershipCreateManyInput[] = [];
  const eventRows: Prisma.PersonEventCreateManyInput[] = [];
  const leadProfileRows: Prisma.AdPulseIdentityProfileCreateManyInput[] = [];
  const leadTouchRows: Prisma.AdPulseAttributionTouchCreateManyInput[] = [];
  const adPulseEventRows: Prisma.AdPulseEventCreateManyInput[] = [];

  people.forEach((person, index) => {
    const { firstSeenAt } = person;
    const source = sources[index % Math.max(1, sources.length)];

    personRows.push({
      id: person.id,
      projectId: user.id,
      workspaceId,
      displayName: person.displayName,
      firstName: person.displayName.split(' ')[0],
      lastName: person.displayName.split(' ')[1],
      email: person.email,
      normalizedEmail: person.email.toLowerCase(),
      firstSeenAt,
      lastSeenAt: firstSeenAt,
      metadata: toJson({ source: SEED_SOURCE, scenario }),
    });

    if (source) {
      const attribution = buildLeadAttributionSeed(index, source, campaigns);
      const leadProfileId = deterministicUuid(`${person.id}:lead-profile`);
      const leadTouchId = deterministicUuid(`${person.id}:lead-touch:${source.id}`);
      const leadEventId = deterministicUuid(`${person.id}:adpulse-event:joined:${source.id}`);
      const attributionStatus = attribution.isAttributed ? 'paid_attributed' : 'unattributed';

      leadProfileRows.push({ id: leadProfileId, workspaceId });

      if (attribution.isAttributed && attribution.campaign) {
        leadTouchRows.push({
          id: leadTouchId,
          profileId: leadProfileId,
          userId: user.id,
          tenantId: user.id,
          workspaceId,
          sourceApp: 'seed_mock_data',
          sourceType: 'audience_community_event',
          sourcePlatform: attribution.source,
          externalSourceId: normalizePlatformAccountId(attribution.campaign.platform, attribution.campaign.accountExternalId),
          fingerprint: `${SEED_SOURCE}:${scenario}:lead-touch:${person.id}:${source.id}`,
          occurredAt: firstSeenAt,
          source: attribution.source,
          medium: attribution.medium,
          campaign: attribution.campaignName,
          content: attribution.content,
          landingPath: `/${source.provider}`,
          landingUrl: `https://example.test/${source.provider}`,
          adId: attribution.adId,
          externalCampaignId: attribution.campaign.campaignId,
          rawParams: toJson({
            utm_source: attribution.source,
            utm_medium: attribution.medium,
            utm_campaign: attribution.campaign.campaignId,
            utm_content: attribution.content,
          }),
          metadata: toJson({
            source: SEED_SOURCE,
            scenario,
            attributionStatus,
            audienceSourceId: source.id,
            accountId: normalizePlatformAccountId(attribution.campaign.platform, attribution.campaign.accountExternalId),
          }),
        });
      }

      adPulseEventRows.push({
        id: leadEventId,
        profileId: leadProfileId,
        userId: user.id,
        tenantId: user.id,
        workspaceId,
        type: 'joined_community',
        domain: 'community',
        sourceApp: 'seed_mock_data',
        sourcePlatform: attribution.source || source.provider,
        externalSourceId: source.externalSourceId,
        occurredAt: firstSeenAt,
        dedupeKey: `${SEED_SOURCE}:${scenario}:community:${person.id}:${source.id}`,
        metadata: toJson({
          source: SEED_SOURCE,
          scenario,
          attributionStatus,
          personId: person.id,
          audienceSourceId: source.id,
          sourceName: source.name,
          utmSource: attribution.source,
          utmMedium: attribution.medium,
          utmCampaign: attribution.campaign?.campaignId || null,
          utmContent: attribution.content,
        }),
        rawPayload: toJson({ source: SEED_SOURCE, attributionStatus }),
        attributionTouchId: attribution.isAttributed ? leadTouchId : null,
      });

      identityRows.push({
        id: deterministicUuid(`${person.id}:identity:${source.provider}`),
        personId: person.id,
        projectId: user.id,
        workspaceId,
        provider: source.provider,
        providerAccountId: source.externalSourceId,
        providerUserId: `${source.provider}_${index + 1}`,
        externalId: `${source.provider}_${source.externalSourceId}_${index + 1}`,
        username: `${person.displayName.toLowerCase().replace(/\s+/g, '_')}_${index + 1}`,
        email: index % 3 === 0 ? person.email : null,
        normalizedEmail: index % 3 === 0 ? person.email.toLowerCase() : null,
        displayName: person.displayName,
        identityConfidence: index % 3 === 0 ? 'strong' : 'weak',
        rawPayload: toJson({ source: SEED_SOURCE }),
        firstSeenAt,
        lastSeenAt: firstSeenAt,
      });

      membershipRows.push({
        id: deterministicUuid(`${person.id}:membership:${source.id}`),
        projectId: user.id,
        workspaceId,
        personId: person.id,
        audienceSourceId: source.id,
        provider: source.provider,
        providerUserId: `${source.provider}_${index + 1}`,
        joinedAt: firstSeenAt,
        status: 'active',
        rawPayload: toJson({ source: SEED_SOURCE, attributionStatus }),
        adPulseEventId: leadEventId,
      });

      eventRows.push({
        id: deterministicUuid(`${person.id}:event:joined:${source.id}`),
        projectId: user.id,
        workspaceId,
        personId: person.id,
        eventType: 'joined_community',
        provider: source.provider,
        audienceSourceId: source.id,
        occurredAt: firstSeenAt,
        externalEventId: `${SEED_SOURCE}:join:${person.id}:${source.id}`,
        utmSource: attribution.source,
        utmMedium: attribution.medium,
        utmCampaign: attribution.campaign?.campaignId || null,
        utmContent: attribution.content,
        properties: toJson({ source: SEED_SOURCE, scenario, attributionStatus }),
        rawPayload: toJson({ source: SEED_SOURCE, attributionStatus }),
        adPulseEventId: leadEventId,
      });
    }
  });

  await createManyInChunks(prisma.person as unknown as CreateManyDelegate, personRows);
  await createManyInChunks(prisma.personIdentity as unknown as CreateManyDelegate, identityRows);
  await createManyInChunks(prisma.adPulseIdentityProfile as unknown as CreateManyDelegate, leadProfileRows);
  await createManyInChunks(prisma.adPulseAttributionTouch as unknown as CreateManyDelegate, leadTouchRows);
  await createManyInChunks(prisma.adPulseEvent as unknown as CreateManyDelegate, adPulseEventRows);
  await createManyInChunks(prisma.audienceMembership as unknown as CreateManyDelegate, membershipRows);
  await createManyInChunks(prisma.personEvent as unknown as CreateManyDelegate, eventRows);

  return people;
}

async function seedPaymentsAndAttribution(user: UserSeedTarget, scenario: ScenarioName, dates: string[], accounts: AccountSeed[], people: PersonSeedReference[]): Promise<void> {
  const workspaceId = await getSeedWorkspaceId(user);
  const providers: PaymentProviderDb[] = scenario === 'large'
    ? ['STRIPE', 'PADDLE', 'APPLE_IAP', 'GOOGLE_PLAY']
    : ['STRIPE', 'PADDLE'];
  const integrations = new Map<PaymentProviderDb, string>();
  const externalIdPrefix = `${SEED_SOURCE}_${scenario}_`;

  await prisma.paymentRefund.deleteMany({
    where: {
      userId: user.id,
      workspaceId,
      externalRefundId: { startsWith: externalIdPrefix },
    },
  });
  await prisma.paymentRecord.deleteMany({
    where: {
      userId: user.id,
      workspaceId,
      externalPaymentId: { startsWith: externalIdPrefix },
    },
  });

  for (const provider of providers) {
    const integration = await prisma.paymentIntegration.upsert({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider,
        },
      },
      update: {
        status: 'CONNECTED',
        externalAccountId: `${SEED_SOURCE}_${scenario}_${provider.toLowerCase()}`,
        accountName: `${provider.replace('_', ' ')} mock account`,
        connectedAt: new Date(),
        lastSyncedAt: new Date(),
        reconnectRequiredAt: null,
        metadata: toJson({ source: SEEDED_CONNECTION_SOURCE, seedSource: SEED_SOURCE, scenario }),
      },
      create: {
        userId: user.id,
        workspaceId,
        provider,
        status: 'CONNECTED',
        externalAccountId: `${SEED_SOURCE}_${scenario}_${provider.toLowerCase()}`,
        accountName: `${provider.replace('_', ' ')} mock account`,
        connectedAt: new Date(),
        lastSyncedAt: new Date(),
        metadata: toJson({ source: SEEDED_CONNECTION_SOURCE, seedSource: SEED_SOURCE, scenario }),
      },
    });
    integrations.set(provider, integration.id);
  }

  const campaigns = accounts.flatMap((account) => account.campaigns);
  const recordsPerDay = scenario === 'large' ? 18 : 3;
  const products = scenario === 'large'
    ? ['Creator Pro', 'Growth Blueprint', 'Annual Membership', 'Mobile Premium', 'Community Pass', 'Analytics Add-on']
    : ['Starter Pack', 'Website Audit', 'Instagram Mini Course'];
  const paymentRecords: Prisma.PaymentRecordCreateManyInput[] = [];
  const refundRows: Prisma.PaymentRefundCreateManyInput[] = [];
  const profiles: Prisma.AdPulseIdentityProfileCreateManyInput[] = [];
  const touches: Prisma.AdPulseAttributionTouchCreateManyInput[] = [];
  const purchases: Prisma.AdPulsePurchaseCreateManyInput[] = [];
  const events: Prisma.AdPulseEventCreateManyInput[] = [];
  const credits: Prisma.AdPulsePurchaseAttributionCreditCreateManyInput[] = [];
  const personEvents: Prisma.PersonEventCreateManyInput[] = [];
  let paymentIndex = 0;

  dates.forEach((currentDate, dateIndex) => {
    for (let rowIndex = 0; rowIndex < recordsPerDay; rowIndex += 1) {
      const provider = providers[(dateIndex + rowIndex) % providers.length];
      const integrationId = integrations.get(provider);
      const campaign = campaigns[(paymentIndex * 7 + dateIndex) % campaigns.length];
      const occurredAt = atUtcTime(currentDate, 9 + (rowIndex % 11), (paymentIndex * 7) % 60);
      // Every second person buys, and nobody buys before the day they were first seen.
      const buyers = people.filter((candidate, index) => index % 2 === 0 && candidate.firstSeenAt <= occurredAt);
      const person = buyers[(paymentIndex * 7) % Math.max(1, buyers.length)] || people[0];
      if (!integrationId || !person || !campaign) {
        continue;
      }

      const providerSlug = paymentProviderSlugByDb[provider];
      const touchOccurredAt = addDays(occurredAt, -Math.min(21, 1 + (paymentIndex % 14)));
      const amount = round((24 + (paymentIndex % 11) * 9 + (campaign.revenueMultiplier * 0.7)) * PAYMENT_SCALE[scenario]);
      const externalPaymentId = `${SEED_SOURCE}_${scenario}_${providerSlug}_${currentDate}_${rowIndex}`;
      const productName = products[paymentIndex % products.length];
      const profileId = deterministicUuid(`${user.id}:${scenario}:profile:${paymentIndex}`);
      const purchaseId = deterministicUuid(`${user.id}:${scenario}:purchase:${paymentIndex}`);
      const eventId = deterministicUuid(`${user.id}:${scenario}:payment-event:${paymentIndex}`);
      const attribution = buildPaymentAttributionSeed(paymentIndex, campaign);
      const otherCampaign = campaigns[(paymentIndex * 11 + 3) % campaigns.length] || campaign;
      const journey = buildJourney({ kind: attribution.kind, paymentIndex, campaign, otherCampaign, touchOccurredAt, occurredAt });
      const paymentTouches = journey.map((step, stepIndex) => buildJourneyTouch({
        step, paymentIndex, profileId, scenario, user, workspaceId,
        id: deterministicUuid(`${user.id}:${scenario}:touch:${paymentIndex}:${stepIndex}`),
      }));
      const paymentTouchEvents = paymentTouches.map((touch, stepIndex) => buildJourneyEvent(touch, journey[stepIndex]!.kind, scenario));
      const purchaseAttribution = calculatePurchaseAttributionModels({
        purchaseOccurredAt: occurredAt,
        amount,
        touches: paymentTouches,
        communityEvents: paymentTouchEvents.filter(({ domain }) => domain === 'community'),
      });

      paymentRecords.push({
        userId: user.id,
        workspaceId,
        personId: person.id,
        paymentIntegrationId: integrationId,
        provider: providerSlug,
        paymentKind: provider === 'PADDLE' ? 'subscription' : 'one_time',
        externalPaymentId,
        amount,
        currency: 'USD',
        occurredAt,
        externalCustomerId: `${providerSlug}_customer_${paymentIndex % Math.max(1, people.length)}`,
        customerEmail: person.email,
        customerName: person.displayName,
        sourceType: attribution.sourceType,
        sourceLabel: attribution.sourceLabel,
        productId: `prod_${productName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        productName,
        priceId: `price_${providerSlug}_${paymentIndex % 5}`,
        priceName: provider === 'PADDLE' ? 'Monthly' : 'Standard',
        metadata: toJson({
          source: SEED_SOURCE,
          scenario,
          attributionKind: attribution.kind,
          campaignId: attribution.campaignId,
        }),
        rawPayload: toJson({ source: SEED_SOURCE, externalPaymentId, attributionKind: attribution.kind }),
      });

      if (paymentIndex % 37 === 0) {
        const refundDelayDays = Math.max(0, Math.min(3, dates.length - 1 - dateIndex));
        refundRows.push({
          userId: user.id,
          workspaceId,
          personId: person.id,
          paymentIntegrationId: integrationId,
          provider: providerSlug,
          externalRefundId: `${externalPaymentId}_refund`,
          externalPaymentId,
          amount: round(amount * 0.45),
          currency: 'USD',
          occurredAt: addDays(occurredAt, refundDelayDays),
          state: 'SETTLED',
          reason: 'requested_by_customer',
          metadata: toJson({ source: SEED_SOURCE, scenario }),
          rawPayload: toJson({ source: SEED_SOURCE, externalPaymentId }),
        });
      }

      profiles.push({ id: profileId, workspaceId });
      touches.push(...paymentTouches);
      events.push(...paymentTouchEvents);
      purchases.push({
        id: purchaseId,
        profileId,
        workspaceId,
        personId: person.id,
        userId: user.id,
        tenantId: user.id,
        provider: providerSlug,
        purchaseKind: provider === 'PADDLE' ? 'subscription' : 'one_time',
        externalId: externalPaymentId,
        amount,
        currency: 'USD',
        occurredAt,
        email: person.email,
        productId: `prod_${productName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        attributedTouchId: purchaseAttribution.primary.touchId,
        attributionMethod: purchaseAttribution.primary.method,
        attributionConfidence: purchaseAttribution.primary.confidence,
        attributedAt: purchaseAttribution.primary.touchId ? occurredAt : null,
        attributionCreditsBackfilledAt: occurredAt,
        metadata: toJson({ source: SEED_SOURCE, scenario, attributionKind: attribution.kind, campaignId: attribution.campaignId }),
        rawPayload: toJson({ source: SEED_SOURCE, externalPaymentId, attributionKind: attribution.kind }),
      });
      events.push({
        id: eventId,
        profileId,
        workspaceId,
        userId: user.id,
        tenantId: user.id,
        type: 'purchase_completed',
        domain: 'payment',
        sourceApp: 'seed_mock_data',
        sourcePlatform: providerSlug,
        externalSourceId: externalPaymentId,
        occurredAt,
        dedupeKey: `${SEED_SOURCE}:${scenario}:purchase:${paymentIndex}`,
        metadata: toJson({ source: SEED_SOURCE, scenario, amount, currency: 'USD', attributionKind: attribution.kind, campaignId: attribution.campaignId }),
        rawPayload: toJson({ source: SEED_SOURCE, externalPaymentId, attributionKind: attribution.kind }),
        purchaseId,
      });
      credits.push(...purchaseAttribution.credits.map((credit) => ({ ...credit, workspaceId, purchaseId })));
      personEvents.push({
        id: deterministicUuid(`${purchaseId}:person-event`),
        projectId: user.id,
        workspaceId,
        personId: person.id,
        eventType: 'purchased',
        provider: providerSlug,
        audienceSourceId: person.audienceSourceId,
        occurredAt,
        externalEventId: `${externalPaymentId}_purchase`,
        amount,
        currency: 'USD',
        properties: toJson({ source: SEED_SOURCE, scenario }),
        rawPayload: toJson({ source: SEED_SOURCE, externalPaymentId }),
        adPulseEventId: eventId,
      });

      paymentIndex += 1;
    }
  });

  await createManyInChunks(prisma.paymentRecord as unknown as CreateManyDelegate, paymentRecords);
  await createManyInChunks(prisma.paymentRefund as unknown as CreateManyDelegate, refundRows);
  await createManyInChunks(prisma.adPulseIdentityProfile as unknown as CreateManyDelegate, profiles);
  await createManyInChunks(prisma.adPulseAttributionTouch as unknown as CreateManyDelegate, touches);
  await createManyInChunks(prisma.adPulsePurchase as unknown as CreateManyDelegate, purchases);
  await createManyInChunks(prisma.adPulseEvent as unknown as CreateManyDelegate, events);
  await createManyInChunks(prisma.adPulsePurchaseAttributionCredit as unknown as CreateManyDelegate, credits);
  await createManyInChunks(prisma.personEvent as unknown as CreateManyDelegate, personEvents);

  // The seed writes a USD-only ledger. Materialize its customer totals in one statement.
  await prisma.$executeRaw`
    WITH purchases AS (
      SELECT "personId", count(*)::int AS count, sum("amount") AS gross, max("occurredAt") AS latest
      FROM "AdPulsePurchase" WHERE "workspaceId" = ${workspaceId} AND "personId" IS NOT NULL
        AND "metadata"->>'source' = ${SEED_SOURCE} GROUP BY "personId"
    ), refunds AS (
      SELECT "personId", sum("amount") AS refunded
      FROM "PaymentRefund" WHERE "workspaceId" = ${workspaceId} AND "userId" = ${user.id}
        AND "state" = 'SETTLED' AND "personId" IS NOT NULL
        AND "metadata"->>'source' = ${SEED_SOURCE} GROUP BY "personId"
    )
    UPDATE "Person" person SET "purchaseCount" = purchases.count, "lastPurchaseAt" = purchases.latest,
      "lastSeenAt" = greatest(person."firstSeenAt", purchases.latest),
      "ltvCurrency" = 'USD', "ltvAmount" = purchases.gross - coalesce(refunds.refunded, 0), "updatedAt" = now()
    FROM purchases LEFT JOIN refunds USING ("personId")
    WHERE person."workspaceId" = ${workspaceId} AND person."projectId" = ${user.id} AND person."id" = purchases."personId"
  `;
  await recomputeAttribution({ workspaceId, fromDate: toUtcDate(dates[0]!), toDate: addDays(toUtcDate(dates.at(-1)!), 1) });
}

async function seedUserDataset(user: UserSeedTarget, scenario: ScenarioName, dates: string[]): Promise<void> {
  await cleanupSeededUserData(user, scenario, dates);
  await activateUser(user);
  const accounts = await seedAdAccounts(user, scenario);
  const changeMarkers = buildChangeMarkerSeeds(user, scenario, accounts, dates);
  const changeMarkerCount = await seedChangeMarkers(user, changeMarkers);
  await storeChangeEffects(accounts, changeMarkers);
  const socialSources = await seedSocialAudience(user, scenario, dates);
  const telegramSources = await seedTelegramAudience(user, scenario, dates);
  const people = await seedAudiencePeople(user, scenario, dates, [...socialSources, ...telegramSources], accounts);
  await seedPaymentsAndAttribution(user, scenario, dates, accounts, people);
  await seedDailySnapshots(user, dates);

  logger.info('seed_mock_dataset_completed', { accountCount: accounts.length, changeMarkerCount });
}

export async function seedMockData(days = DAYS_TO_SEED): Promise<void> {
  if (process.env.NODE_ENV === PRODUCTION_ENV) {
    throw new Error('Refusing to seed local mock data when NODE_ENV=production.');
  }

  const users = await prisma.user.findMany({
    where: { isDeleted: false },
    orderBy: { createdAt: 'asc' },
    take: 2,
    select: { id: true, email: true, name: true },
  });

  if (users.length < 2) {
    throw new Error('Need at least two users in the database before seeding mock data.');
  }

  // Synthetic accounts report only with this flag. The app needs it too.
  process.env.ADPULSE_SYNTHETIC_DEMO = 'true';
  const dates = listRecentDateKeys(days);
  await seedUserDataset(users[0], 'large', dates);
  await seedUserDataset(users[1], 'minimal', dates);
}

export async function main(): Promise<void> {
  try {
    await seedMockData();
    logger.info('seed_mock_data_mock_data_seeding_completed_successfully');
    await prisma.$disconnect();
    process.exit(0);
  } catch (error) {
    logger.error('seed_mock_data_error_during_mock_data_seeding', { error: error });
    await prisma.$disconnect();
    process.exit(1);
  }
}

if (require.main === module) {
  exitOnDeploymentProblem();
  void main();
}
