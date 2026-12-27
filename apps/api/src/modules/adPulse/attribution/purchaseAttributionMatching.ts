import type { Prisma } from '../../../generated/prisma/client';
import { equalsIgnoringCase } from '../../../lib/ignoringCase';

type AttributionHintTouch = {
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  content?: string | null;
  term?: string | null;
  gclid?: string | null;
  fbclid?: string | null;
  ttclid?: string | null;
  msclkid?: string | null;
  adId?: string | null;
  adSetId?: string | null;
  externalCampaignId?: string | null;
  rawParams?: unknown;
};

export type PurchaseAttributionHintInput = {
  attributionTouch?: AttributionHintTouch | null;
  metadata?: unknown;
  rawPayload?: unknown;
};

export type WeakAttributionTouchCandidate = {
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  gclid?: string | null;
  fbclid?: string | null;
  ttclid?: string | null;
  msclkid?: string | null;
  adId?: string | null;
  adSetId?: string | null;
  externalCampaignId?: string | null;
  rawParams?: Prisma.JsonValue | null;
};

const FIELD_ALIASES = {
  source: ['utmSource', 'utm_source', 'latestUtmSource', 'latest_utm_source', 'source'],
  medium: ['utmMedium', 'utm_medium', 'latestUtmMedium', 'latest_utm_medium', 'medium'],
  campaign: ['utmCampaign', 'utm_campaign', 'latestUtmCampaign', 'latest_utm_campaign', 'campaign'],
  content: ['utmContent', 'utm_content', 'latestUtmContent', 'latest_utm_content', 'content'],
  term: ['utmTerm', 'utm_term', 'latestUtmTerm', 'latest_utm_term', 'term'],
  gclid: ['gclid', 'latestGclid', 'latest_gclid'],
  fbclid: ['fbclid', 'latestFbclid', 'latest_fbclid'],
  ttclid: ['ttclid', 'latestTtclid', 'latest_ttclid'],
  msclkid: ['msclkid', 'latestMsclkid', 'latest_msclkid'],
  clickId: ['clickId', 'click_id', 'adpulse_click_id', 'li_fat_id'],
  adId: ['adId', 'ad_id', 'adid', 'fbAdId', 'fb_ad_id', 'latestAdId', 'latest_ad_id'],
  adSetId: ['adSetId', 'adsetId', 'ad_set_id', 'adset_id', 'fbAdsetId', 'fb_adset_id', 'latestAdSetId', 'latest_adset_id'],
  externalCampaignId: ['externalCampaignId', 'campaignId', 'campaign_id', 'utmId', 'utm_id', 'fbCampaignId', 'fb_campaign_id', 'latestExternalCampaignId', 'latest_campaign_id'],
  landingUrl: ['landingUrl', 'landing_url', 'landingSite', 'landing_site'],
} as const;

type AttributionHints = {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  gclid: string | null;
  fbclid: string | null;
  ttclid: string | null;
  msclkid: string | null;
  clickId: string | null;
  adId: string | null;
  adSetId: string | null;
  externalCampaignId: string | null;
};

function normalizeOptionalText(value: unknown, maxLength = 500) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }

  const normalized = String(value).trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function normalizeComparableText(value: unknown) {
  return normalizeOptionalText(value)?.toLowerCase() || null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function readText(record: unknown, keys: readonly string[]) {
  const normalizedRecord = asRecord(record);
  if (!normalizedRecord) {
    return null;
  }

  for (const key of keys) {
    const value = normalizeOptionalText(normalizedRecord[key]);
    if (value) {
      return value;
    }
  }

  return null;
}

function readTextFromRecords(records: unknown[], keys: readonly string[]) {
  for (const record of records) {
    const value = readText(record, keys);
    if (value) {
      return value;
    }
  }

  return null;
}

function parseLandingUrl(value: string | null) {
  if (!value) {
    return null;
  }

  const candidates = [value];
  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(value);
  if (!hasScheme && !/\s/.test(value)) {
    candidates.push(value.startsWith('/') ? `https://payment.local${value}` : `https://payment.local/${value}`);
  }

  for (const candidate of candidates) {
    try {
      return new URL(candidate).searchParams;
    } catch {
      // Try the next normalization candidate.
    }
  }

  return null;
}

function readParam(params: URLSearchParams | null, keys: readonly string[]) {
  if (!params) {
    return null;
  }

  for (const key of keys) {
    const value = normalizeOptionalText(params.get(key));
    if (value) {
      return value;
    }
  }

  return null;
}

function readNoteAttributesRecord(rawPayload: unknown) {
  const attributes = asRecord(rawPayload)?.note_attributes;
  if (!Array.isArray(attributes)) {
    return null;
  }

  const entries = attributes
    .map((attribute) => {
      const record = asRecord(attribute);
      const key = normalizeOptionalText(record?.name, 120);
      const value = normalizeOptionalText(record?.value);
      return key && value ? [key, value] as const : null;
    })
    .filter((entry): entry is readonly [string, string] => Boolean(entry));

  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

function buildHintRecords(input: PurchaseAttributionHintInput) {
  const rawPayload = asRecord(input.rawPayload);
  const metadataRecord = asRecord(input.metadata);
  const rawPayloadMetadata = asRecord(rawPayload?.metadata);
  const paymentIntentMetadata = asRecord(asRecord(rawPayload?.payment_intent)?.metadata);
  const invoiceMetadata = asRecord(asRecord(rawPayload?.invoice)?.metadata);
  const attributionRawParams = asRecord(input.attributionTouch?.rawParams);
  const noteAttributes = readNoteAttributesRecord(rawPayload);

  return [
    input.attributionTouch || null,
    attributionRawParams,
    metadataRecord,
    rawPayloadMetadata,
    paymentIntentMetadata,
    invoiceMetadata,
    noteAttributes,
    rawPayload,
  ].filter((record): record is Record<string, unknown> => Boolean(record));
}

export function resolvePurchaseAttributionHints(input: PurchaseAttributionHintInput): AttributionHints {
  const records = buildHintRecords(input);
  const landingUrl = readTextFromRecords(records, FIELD_ALIASES.landingUrl);
  const landingParams = parseLandingUrl(landingUrl);

  return {
    source: readTextFromRecords(records, FIELD_ALIASES.source) || readParam(landingParams, FIELD_ALIASES.source),
    medium: readTextFromRecords(records, FIELD_ALIASES.medium) || readParam(landingParams, FIELD_ALIASES.medium),
    campaign: readTextFromRecords(records, FIELD_ALIASES.campaign) || readParam(landingParams, FIELD_ALIASES.campaign),
    content: readTextFromRecords(records, FIELD_ALIASES.content) || readParam(landingParams, FIELD_ALIASES.content),
    term: readTextFromRecords(records, FIELD_ALIASES.term) || readParam(landingParams, FIELD_ALIASES.term),
    gclid: readTextFromRecords(records, FIELD_ALIASES.gclid) || readParam(landingParams, FIELD_ALIASES.gclid),
    fbclid: readTextFromRecords(records, FIELD_ALIASES.fbclid) || readParam(landingParams, FIELD_ALIASES.fbclid),
    ttclid: readTextFromRecords(records, FIELD_ALIASES.ttclid) || readParam(landingParams, FIELD_ALIASES.ttclid),
    msclkid: readTextFromRecords(records, FIELD_ALIASES.msclkid) || readParam(landingParams, FIELD_ALIASES.msclkid),
    clickId: readTextFromRecords(records, FIELD_ALIASES.clickId) || readParam(landingParams, FIELD_ALIASES.clickId),
    adId: readTextFromRecords(records, FIELD_ALIASES.adId) || readParam(landingParams, FIELD_ALIASES.adId),
    adSetId: readTextFromRecords(records, FIELD_ALIASES.adSetId) || readParam(landingParams, FIELD_ALIASES.adSetId),
    externalCampaignId: readTextFromRecords(records, FIELD_ALIASES.externalCampaignId) || readParam(landingParams, FIELD_ALIASES.externalCampaignId),
  };
}

function rawParamsText(value: Prisma.JsonValue | null | undefined, keys: readonly string[]) {
  const record = asRecord(value);
  if (!record) {
    return null;
  }

  return readText(record, keys);
}

export function buildWeakPurchaseAttributionTouchConditions(input: PurchaseAttributionHintInput) {
  const hints = resolvePurchaseAttributionHints(input);
  const conditions: Prisma.AdPulseAttributionTouchWhereInput[] = [];

  (['gclid', 'fbclid', 'ttclid', 'msclkid'] as const).forEach((key) => {
    if (hints[key]) {
      conditions.push({ [key]: hints[key] });
    }
    if (hints.clickId) {
      conditions.push({ [key]: hints.clickId });
    }
  });

  FIELD_ALIASES.clickId.forEach((key) => {
    if (hints.clickId) {
      conditions.push({ rawParams: { path: [key], equals: hints.clickId } });
    }
  });

  if (hints.adId) {
    conditions.push({ adId: hints.adId });
  }
  if (hints.adSetId) {
    conditions.push({ adSetId: hints.adSetId });
  }
  if (hints.externalCampaignId) {
    conditions.push({ externalCampaignId: hints.externalCampaignId });
  }
  if (hints.source && hints.campaign) {
    conditions.push({ source: equalsIgnoringCase(hints.source), campaign: equalsIgnoringCase(hints.campaign) });
  }
  if (hints.medium && hints.campaign) {
    conditions.push({ medium: equalsIgnoringCase(hints.medium), campaign: equalsIgnoringCase(hints.campaign) });
  }
  if (hints.source && hints.medium && !hints.campaign) {
    conditions.push({ source: equalsIgnoringCase(hints.source), medium: equalsIgnoringCase(hints.medium) });
  }
  if (hints.campaign) {
    conditions.push({ campaign: equalsIgnoringCase(hints.campaign) });
  }

  return conditions;
}

export function scoreWeakPurchaseAttributionTouch(touch: WeakAttributionTouchCandidate, input: PurchaseAttributionHintInput) {
  const hints = resolvePurchaseAttributionHints(input);
  const clickIds = [hints.gclid, hints.fbclid, hints.ttclid, hints.msclkid, hints.clickId].filter(Boolean);

  if (
    (touch.gclid && clickIds.includes(touch.gclid))
    || (touch.fbclid && clickIds.includes(touch.fbclid))
    || (touch.ttclid && clickIds.includes(touch.ttclid))
    || (touch.msclkid && clickIds.includes(touch.msclkid))
    || (hints.clickId && rawParamsText(touch.rawParams, FIELD_ALIASES.clickId) === hints.clickId)
  ) {
    return 0.72;
  }

  if (
    (touch.adId && touch.adId === hints.adId)
    || (touch.adSetId && touch.adSetId === hints.adSetId)
    || (touch.externalCampaignId && touch.externalCampaignId === hints.externalCampaignId)
  ) {
    return 0.58;
  }

  const touchSource = normalizeComparableText(touch.source);
  const touchMedium = normalizeComparableText(touch.medium);
  const touchCampaign = normalizeComparableText(touch.campaign);
  const source = normalizeComparableText(hints.source);
  const medium = normalizeComparableText(hints.medium);
  const campaign = normalizeComparableText(hints.campaign);

  if (campaign && touchCampaign === campaign && (touchSource === source || touchMedium === medium)) {
    return 0.42;
  }

  if (campaign && touchCampaign === campaign) {
    return 0.32;
  }

  return 0.25;
}
