const campaignLandingPaths = new Set(['/', '/login', '/register', '/pricing', '/signup']);

export const campaignQueryKeys = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id',
  'gclid', 'fbclid', 'ttclid', 'msclkid', 'li_fat_id',
  'ad_id', 'adid', 'fb_ad_id', 'adset_id', 'fb_adset_id', 'campaign_id', 'fb_campaign_id', 'ad_account_id',
  'analytics_anonymous_id', 'analytics_session_id',
]);

export function attributionText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text && text.length <= 500 && /^[\p{L}\p{N} _.,+()-]+$/u.test(text) ? text : null;
}

function parseWebUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 4096 || !value.trim()) return null;
  try {
    const url = new URL(value, 'https://adpulse.invalid');
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function campaignLandingPath(value: unknown) {
  const url = parseWebUrl(value);
  if (!url) return null;
  const path = url.pathname.replace(/\/+$/, '').toLowerCase() || '/';
  return campaignLandingPaths.has(path) ? path : null;
}

export function attributionReferrer(value: unknown): string | null {
  const url = parseWebUrl(value);
  return url && url.hostname !== 'adpulse.invalid' ? url.origin : null;
}

export function attributionParams(value: unknown, keys: ReadonlySet<string>) {
  if (!value || typeof value !== 'object') return null;
  const values = value instanceof URLSearchParams ? value : null;
  const result: Record<string, string> = {};
  for (const key of keys) {
    const text = attributionText(values ? values.get(key) : (value as Record<string, unknown>)[key]);
    if (text) result[key] = text;
  }
  return Object.keys(result).length ? result : null;
}

export function reportingLandingPath(value: unknown): string | null {
  const campaignPath = campaignLandingPath(value);
  if (campaignPath) return campaignPath;
  const path = parseWebUrl(value)?.pathname;
  if (!path) return null;

  if (path === '/checkout') return path;
  for (const prefix of ['/p/', '/s/', '/products/', '/pages/']) {
    if (path.startsWith(prefix)) return `${prefix}:slug`;
  }
  return null;
}
