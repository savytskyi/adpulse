/**
 * Answers the reporting requests of all five ad platforms in their own formats, from one synthetic account.
 * It honours the requested range, daily breakdown and page size, so request counts are realistic.
 */
type AxiosConfig = { params?: Record<string, any>; signal?: AbortSignal };
export type SyntheticAccount = { campaigns: number; adGroupsPerCampaign: number };

const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

function daysBetween(start: string, end: string) {
  const days: string[] = [];
  for (let day = start; day <= end; day = nextDay(day)) days.push(day);
  return days;
}

const linkedInDate = (value: string) => {
  const [year, month, day] = value.split('-').map(Number);
  return { year, month, day };
};

export const syntheticCredentials = {
  AD_PULSE_META_APP_ID: 'fixture', AD_PULSE_META_APP_SECRET: 'fixture',
  AD_PULSE_GOOGLE_ADS_CLIENT_ID: 'fixture', AD_PULSE_GOOGLE_ADS_CLIENT_SECRET: 'fixture', AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN: 'fixture',
  AD_PULSE_LINKEDIN_CLIENT_ID: 'fixture', AD_PULSE_LINKEDIN_CLIENT_SECRET: 'fixture',
  AD_PULSE_TIKTOK_APP_ID: 'fixture', AD_PULSE_TIKTOK_APP_SECRET: 'fixture',
  AD_PULSE_REDDIT_CLIENT_ID: 'fixture', AD_PULSE_REDDIT_CLIENT_SECRET: 'fixture',
};

export function createSyntheticAdProviders(account: SyntheticAccount) {
  const campaigns = Array.from({ length: account.campaigns }, (_, index) => String(index + 1));
  const groups = campaigns.flatMap((campaign) => Array.from({ length: account.adGroupsPerCampaign }, (_, index) => ({
    campaign, id: `${campaign}0${index + 1}`, seed: Number(campaign) * 7 + index,
  })));
  const metaPages = new Map<string, unknown[]>();

  /** One row per ad group and day. Every fifth day is quiet, and each value depends on the day. */
  const activity = (start: string, end: string, daily: boolean) => {
    const days = daysBetween(start, end).filter((day) => Number(day.slice(8)) % 5 !== 0);
    const value = (seed: number, day: string) => seed + Number(day.slice(8));
    return groups.flatMap((group) => (daily ? days.map((day) => [day]) : days.length ? [days] : []).map((span) => {
      const units = span.reduce((sum, day) => sum + value(group.seed, day), 0);
      return { ...group, day: span[0]!, spend: units, impressions: units * 100, clicks: units * 2, conversions: units % 4 };
    }));
  };

  const metaPage = (rows: unknown[], limit: number) => {
    const rest = rows.slice(limit);
    if (!rest.length) return { data: rows };
    const next = `https://graph.facebook.com/v25.0/next?after=${metaPages.size}`;
    metaPages.set(next, rest);
    return { data: rows.slice(0, limit), paging: { next } };
  };

  function meta(url: string, params: Record<string, any>) {
    const following = metaPages.get(url);
    if (following) return metaPage(following, 500);
    if (params.ids) return Object.fromEntries(String(params.ids).split(',').map((id) => [id, { id, status: 'ACTIVE', effective_status: 'ACTIVE' }]));
    const { since, until } = JSON.parse(params.time_range);
    const rows = activity(since, until, params.time_increment === 1);
    const describe = (row: typeof rows[number]) => ({
      date_start: row.day, campaign_id: row.campaign, campaign_name: `Campaign ${row.campaign}`,
      spend: String(row.spend), impressions: String(row.impressions), clicks: String(row.clicks),
      actions: [{ action_type: 'purchase', value: String(row.conversions) }],
    });
    if (params.level === 'campaign') {
      const totals = new Map<string, typeof rows[number]>();
      for (const row of rows) {
        const key = `${row.campaign}/${row.day}`;
        const total = totals.get(key);
        totals.set(key, total ? { ...total, spend: total.spend + row.spend, impressions: total.impressions + row.impressions, clicks: total.clicks + row.clicks, conversions: total.conversions + row.conversions } : row);
      }
      return metaPage([...totals.values()].map(describe), params.limit);
    }
    return metaPage(rows.map((row) => ({
      ...describe(row), adset_id: row.id, adset_name: `Set ${row.id}`,
      ...(params.level === 'ad' ? { ad_id: `9${row.id}`, ad_name: `Ad ${row.id}` } : {}),
    })), params.limit);
  }

  function google(query: string) {
    const [, start, end] = /BETWEEN '([\d-]+)' AND '([\d-]+)'/.exec(query)!;
    const daily = /SELECT[^]*segments\.date[^]*FROM/.test(query);
    return [{ results: activity(start!, end!, daily).map((row) => ({
      campaign: { id: row.campaign, name: `Campaign ${row.campaign}`, status: 'ENABLED' },
      adGroup: { id: row.id, name: `Group ${row.id}` },
      ...(daily ? { segments: { date: row.day } } : {}),
      metrics: { impressions: String(row.impressions), clicks: String(row.clicks), costMicros: String(row.spend * 1e6), conversions: row.conversions, conversionsValue: row.conversions * 10 },
    })) }];
  }

  function linkedIn(url: string, params: Record<string, any>) {
    if (url.endsWith('/adCampaigns')) return { elements: campaigns.map((id) => ({ id, name: `Campaign ${id}`, status: 'ACTIVE' })) };
    if (url.endsWith('/creatives')) return { results: {} };
    const [start, end] = [...String(params.dateRange).matchAll(/year:(\d+),month:(\d+),day:(\d+)/g)]
      .map(([, year, month, day]) => `${year}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')}`);
    if (params.pivot === 'ACCOUNT') {
      return { elements: [{ pivotValues: [String(params.accounts).slice(5, -1)], impressions: 1 }] };
    }
    return { elements: activity(start!, end!, params.timeGranularity === 'DAILY').map((row) => ({
      pivotValues: [`urn:li:sponsoredCampaign:${row.campaign}`, `urn:li:sponsoredCreative:${row.id}`],
      dateRange: { start: linkedInDate(row.day), end: linkedInDate(row.day) },
      impressions: row.impressions, clicks: row.clicks, costInLocalCurrency: String(row.spend), externalWebsiteConversions: row.conversions, conversionValueInLocalCurrency: '10',
    })) };
  }

  const tikTokPage = (rows: unknown[], page: number, size: number) => ({ code: 0, message: 'OK', data: {
    list: rows.slice((page - 1) * size, page * size),
    page_info: { page, page_size: size, total_number: rows.length, total_page: Math.max(1, Math.ceil(rows.length / size)) },
  } });

  function tikTok(url: string, input: Record<string, any>) {
    if (url.includes('/campaign/get/')) return tikTokPage(campaigns.map((id) => ({ campaign_id: id, campaign_name: `Campaign ${id}`, operation_status: 'ENABLE' })), 1, 1000);
    if (url.includes('/adgroup/get/')) return tikTokPage(groups.map((group) => ({ adgroup_id: group.id, campaign_id: group.campaign, adgroup_name: `Group ${group.id}`, operation_status: 'ENABLE' })), 1, 1000);
    // TikTok reads both lists as JSON from the query, and takes one ID dimension.
    const dimensions = JSON.parse(input.dimensions) as string[];
    if (dimensions.filter((name) => name.endsWith('_id')).length !== 1) return { code: 40002, message: 'One ID dimension is allowed' };
    const daily = dimensions.includes('stat_time_day');
    return tikTokPage(activity(input.start_date, input.end_date, daily).map((row) => ({
      dimensions: { adgroup_id: row.id, ...(daily ? { stat_time_day: `${row.day} 00:00:00` } : {}) },
      metrics: Object.fromEntries((JSON.parse(input.metrics) as string[]).map((metric) => [metric, String({ spend: row.spend, impressions: row.impressions, clicks: row.clicks }[metric] ?? row.conversions)])),
    })), input.page, input.page_size);
  }

  function reddit(url: string, body?: { data: Record<string, any> }) {
    if (url.includes('/campaigns')) return { data: campaigns.map((id) => ({ id, name: `Campaign ${id}`, effective_status: 'ACTIVE' })), pagination: {} };
    if (url.includes('/ad_groups')) return { data: groups.map((group) => ({ id: group.id, campaign_id: group.campaign, name: `Group ${group.id}`, effective_status: 'ACTIVE' })), pagination: {} };
    const { starts_at: start, ends_at: end, breakdowns } = body!.data;
    const daily = breakdowns.includes('DATE');
    const rows = activity(start.slice(0, 10), end.slice(0, 10), daily).map((row) => ({
      campaign_id: row.campaign, ad_group_id: row.id, ...(daily ? { date: row.day } : {}),
      impressions: row.impressions, clicks: row.clicks, spend: row.spend * 1e6,
    }));
    const page = Number(new URL(url).searchParams.get('page.token') || 0);
    const hasNext = rows.length > (page + 1) * 100;
    return {
      data: { metrics: rows.slice(page * 100, (page + 1) * 100) },
      pagination: hasNext ? { next_url: `${url.split('?')[0]}?page.token=${page + 1}` } : {},
    };
  }

  return {
    get: (url: string, config: AxiosConfig = {}) => {
      const params = config.params || {};
      if (url.includes('graph.facebook.com')) return meta(url, params);
      if (url.includes('api.linkedin.com')) return linkedIn(url, params);
      if (url.includes('tiktok.com')) return tikTok(url, params);
      if (url.includes('reddit.com')) return reddit(url);
      throw new Error(`Unexpected synthetic GET ${url}`);
    },
    post: (url: string, body: any) => {
      if (url.includes('googleads.googleapis.com')) return google(body.query);
      if (url.includes('reddit.com')) return reddit(url, body);
      throw new Error(`Unexpected synthetic POST ${url}`);
    },
  };
}
