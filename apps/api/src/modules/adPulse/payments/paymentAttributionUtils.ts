type MetadataRecord = Record<string, unknown> | null | undefined;

export type PaymentAttributionTouch = {
  sourceType: string;
  sourcePlatform?: string | null;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  content?: string | null;
  term?: string | null;
  referrer?: string | null;
  landingPath?: string | null;
  landingUrl?: string | null;
  gclid?: string | null;
  fbclid?: string | null;
  ttclid?: string | null;
  msclkid?: string | null;
  adId?: string | null;
  adSetId?: string | null;
  externalCampaignId?: string | null;
  rawParams?: Record<string, string> | null;
  metadata?: Record<string, unknown> | null;
};

type ParsedLandingUrl = {
  landingPath: string | null;
  params: URLSearchParams;
  url: URL;
};

const FIELD_ALIASES = {
  source: ['utm_source', 'utmSource', 'latest_utm_source', 'latestUtmSource'],
  medium: ['utm_medium', 'utmMedium', 'latest_utm_medium', 'latestUtmMedium'],
  campaign: ['utm_campaign', 'utmCampaign', 'latest_utm_campaign', 'latestUtmCampaign'],
  content: ['utm_content', 'utmContent', 'latest_utm_content', 'latestUtmContent'],
  term: ['utm_term', 'utmTerm', 'latest_utm_term', 'latestUtmTerm'],
  referrer: ['landing_referrer', 'landingReferrer', 'latest_landing_referrer', 'latestLandingReferrer', 'referrer', 'referring_site', 'referringSite'],
  landingPath: ['landing_path', 'landingPath', 'latest_landing_path', 'latestLandingPath'],
  landingUrl: ['landing_url', 'landingUrl', 'landing_site', 'landingSite'],
  gclid: ['gclid', 'latest_gclid', 'latestGclid'],
  fbclid: ['fbclid', 'latest_fbclid', 'latestFbclid'],
  ttclid: ['ttclid', 'latest_ttclid', 'latestTtclid'],
  msclkid: ['msclkid', 'latest_msclkid', 'latestMsclkid'],
  adId: ['ad_id', 'adId', 'adid', 'fb_ad_id', 'fbAdId', 'latest_ad_id', 'latestAdId'],
  adSetId: ['adset_id', 'ad_set_id', 'adSetId', 'adsetId', 'fb_adset_id', 'fbAdsetId', 'latest_adset_id', 'latestAdSetId'],
  externalCampaignId: ['campaign_id', 'campaignId', 'utm_id', 'utmId', 'fb_campaign_id', 'fbCampaignId', 'external_campaign_id', 'externalCampaignId', 'latest_campaign_id', 'latestExternalCampaignId'],
  clickId: ['clickId', 'click_id', 'adpulse_click_id'],
} as const;

const RAW_PARAM_KEYS = new Set([
  ...Object.values(FIELD_ALIASES).flat(),
  'analytics_anonymous_id',
  'analyticsAnonymousId',
  'analytics_session_id',
  'analyticsSessionId',
  'li_fat_id',
]);

function clean(value: unknown, maxLength = 500) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }

  const normalized = String(value).trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function readText(records: MetadataRecord[], keys: readonly string[], maxLength = 500) {
  for (const record of records) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      continue;
    }

    for (const key of keys) {
      const normalized = clean(record[key], maxLength);
      if (normalized) {
        return normalized;
      }
    }
  }

  return null;
}

function readParam(params: URLSearchParams | null | undefined, keys: readonly string[], maxLength = 500) {
  if (!params) {
    return null;
  }

  for (const key of keys) {
    const normalized = clean(params.get(key), maxLength);
    if (normalized) {
      return normalized;
    }
  }

  return null;
}

function parseLandingUrl(value: string | null | undefined): ParsedLandingUrl | null {
  const normalized = clean(value, 2000);
  if (!normalized) {
    return null;
  }

  const candidates = [normalized];
  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(normalized);
  if (!hasScheme && !/\s/.test(normalized)) {
    candidates.push(normalized.startsWith('/') ? `https://payment.local${normalized}` : `https://payment.local/${normalized}`);
  }

  for (const candidate of candidates) {
    try {
      const url = new URL(candidate);
      return {
        landingPath: clean(url.pathname, 1000),
        params: url.searchParams,
        url,
      };
    } catch {
      // Try the next normalization candidate.
    }
  }

  return null;
}

function collectRawParams(records: MetadataRecord[], landingUrl: ParsedLandingUrl | null) {
  const rawParams: Record<string, string> = {};

  if (landingUrl) {
    landingUrl.params.forEach((value, key) => {
      if (!RAW_PARAM_KEYS.has(key)) {
        return;
      }

      const normalized = clean(value);
      if (normalized) {
        rawParams[key] = normalized;
      }
    });
  }

  records.forEach((record) => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      return;
    }

    RAW_PARAM_KEYS.forEach((key) => {
      if (rawParams[key]) {
        return;
      }

      const normalized = clean(record[key]);
      if (normalized) {
        rawParams[key] = normalized;
      }
    });
  });

  const clickId = rawParams.clickId || rawParams.click_id || rawParams.adpulse_click_id;
  if (clickId) {
    rawParams.clickId = clickId;
  }

  return Object.keys(rawParams).length > 0 ? rawParams : null;
}

function inferSource(input: {
  source: string | null;
  gclid: string | null;
  fbclid: string | null;
  ttclid: string | null;
  msclkid: string | null;
  referrer: string | null;
}) {
  if (input.source) {
    return input.source;
  }

  if (input.gclid) {
    return 'google';
  }
  if (input.fbclid) {
    return 'facebook';
  }
  if (input.ttclid) {
    return 'tiktok';
  }
  if (input.msclkid) {
    return 'microsoft';
  }

  const normalizedReferrer = input.referrer?.toLowerCase() || '';
  if (normalizedReferrer.includes('instagram')) {
    return 'instagram';
  }
  if (normalizedReferrer.includes('facebook')) {
    return 'facebook';
  }
  if (normalizedReferrer.includes('google')) {
    return 'google';
  }
  if (normalizedReferrer.includes('tiktok')) {
    return 'tiktok';
  }
  if (normalizedReferrer.includes('bing')) {
    return 'microsoft';
  }

  return null;
}

function hasMeaningfulLandingValue(value: string | null | undefined) {
  const normalized = clean(value, 2000);
  if (!normalized) {
    return false;
  }

  const parsed = parseLandingUrl(normalized);
  if (!parsed) {
    return normalized !== '/';
  }

  return parsed.url.pathname !== '/' || Array.from(parsed.url.searchParams.keys()).some((key) => RAW_PARAM_KEYS.has(key));
}

function hasMeaningfulAttribution(touch: PaymentAttributionTouch) {
  return Boolean(
    touch.source
    || touch.medium
    || touch.campaign
    || touch.content
    || touch.term
    || touch.referrer
    || touch.gclid
    || touch.fbclid
    || touch.ttclid
    || touch.msclkid
    || touch.adId
    || touch.adSetId
    || touch.externalCampaignId
    || touch.rawParams?.clickId
    || touch.rawParams?.click_id
    || touch.rawParams?.adpulse_click_id
    || touch.rawParams?.li_fat_id
    || hasMeaningfulLandingValue(touch.landingUrl)
    || hasMeaningfulLandingValue(touch.landingPath),
  );
}

export function buildPaymentAttributionTouch(input: {
  sourceType: string;
  sourcePlatform?: string | null;
  metadataRecords?: MetadataRecord[];
  landingUrl?: string | null;
  referrer?: string | null;
  metadata?: Record<string, unknown> | null;
}): PaymentAttributionTouch | null {
  const records = input.metadataRecords || [];
  const landingUrl = readText(records, FIELD_ALIASES.landingUrl, 2000) || clean(input.landingUrl, 2000);
  const parsedLandingUrl = parseLandingUrl(landingUrl);
  const referrer = readText(records, FIELD_ALIASES.referrer, 1000) || clean(input.referrer, 1000);
  const gclid = readText(records, FIELD_ALIASES.gclid) || readParam(parsedLandingUrl?.params, FIELD_ALIASES.gclid);
  const fbclid = readText(records, FIELD_ALIASES.fbclid) || readParam(parsedLandingUrl?.params, FIELD_ALIASES.fbclid);
  const ttclid = readText(records, FIELD_ALIASES.ttclid) || readParam(parsedLandingUrl?.params, FIELD_ALIASES.ttclid);
  const msclkid = readText(records, FIELD_ALIASES.msclkid) || readParam(parsedLandingUrl?.params, FIELD_ALIASES.msclkid);
  const source = inferSource({
    source: readText(records, FIELD_ALIASES.source) || readParam(parsedLandingUrl?.params, FIELD_ALIASES.source),
    gclid,
    fbclid,
    ttclid,
    msclkid,
    referrer,
  });
  const touch = {
    sourceType: input.sourceType,
    sourcePlatform: input.sourcePlatform || null,
    source,
    medium: readText(records, FIELD_ALIASES.medium) || readParam(parsedLandingUrl?.params, FIELD_ALIASES.medium),
    campaign: readText(records, FIELD_ALIASES.campaign) || readParam(parsedLandingUrl?.params, FIELD_ALIASES.campaign),
    content: readText(records, FIELD_ALIASES.content) || readParam(parsedLandingUrl?.params, FIELD_ALIASES.content),
    term: readText(records, FIELD_ALIASES.term) || readParam(parsedLandingUrl?.params, FIELD_ALIASES.term),
    referrer,
    landingPath: readText(records, FIELD_ALIASES.landingPath, 1000) || parsedLandingUrl?.landingPath || null,
    landingUrl,
    gclid,
    fbclid,
    ttclid,
    msclkid,
    adId: readText(records, FIELD_ALIASES.adId) || readParam(parsedLandingUrl?.params, FIELD_ALIASES.adId),
    adSetId: readText(records, FIELD_ALIASES.adSetId) || readParam(parsedLandingUrl?.params, FIELD_ALIASES.adSetId),
    externalCampaignId: readText(records, FIELD_ALIASES.externalCampaignId) || readParam(parsedLandingUrl?.params, FIELD_ALIASES.externalCampaignId),
    rawParams: collectRawParams(records, parsedLandingUrl),
    metadata: input.metadata || null,
  } satisfies PaymentAttributionTouch;

  return hasMeaningfulAttribution(touch) ? touch : null;
}
