import type { OrganicSocialMetricRow, OrganicSocialProviderSlug } from '../../modules/adPulse/organicSocial/organicSocialTypes';
import {
  buildDateList,
  collectMissingDailyRows,
  collectMissingProviderSourceFailures,
} from '../../scripts/smokeOrganicSocialEndToEnd';

function metricRow(provider: OrganicSocialProviderSlug, externalAccountId: string, date: string): OrganicSocialMetricRow {
  return {
    date,
    provider,
    providerLabel: provider,
    externalAccountId,
    sourceName: null,
    sourceUsername: null,
    timezone: null,
    postsPublished: 0,
    repliesSent: null,
    repliesReceived: null,
    followerCount: null,
    followerDelta: null,
    impressions: null,
    views: null,
    profileViews: null,
    reach: null,
    engagements: null,
    rawMetrics: null,
    rawPayload: null,
  };
}

describe('organic social live smoke verifier helpers', () => {
  it('treats explicitly requested providers as requiring a source', () => {
    expect(collectMissingProviderSourceFailures({
      connections: [{ provider: 'reddit' }],
      providers: ['x'],
      requireProviders: [],
    })).toEqual([
      'x: requested provider has no non-disconnected source.',
    ]);
  });

  it('keeps require-providers failures distinct from requested-provider failures', () => {
    expect(collectMissingProviderSourceFailures({
      connections: [{ provider: 'x' }],
      providers: ['x', 'threads'],
      requireProviders: ['threads', 'instagram'],
    })).toEqual([
      'threads: required provider has no non-disconnected source.',
      'instagram: required provider has no non-disconnected source.',
    ]);
  });

  it('builds an inclusive checked date list', () => {
    expect(buildDateList('2026-06-11', '2026-06-13', (date, days) => {
      const parsed = new Date(`${date}T00:00:00.000Z`);
      parsed.setUTCDate(parsed.getUTCDate() + days);
      return parsed.toISOString().slice(0, 10);
    })).toEqual(['2026-06-11', '2026-06-12', '2026-06-13']);
  });

  it('reports missing daily rows by provider-qualified source', () => {
    const missingRows = collectMissingDailyRows(
      [
        metricRow('x', 'shared-id', '2026-06-11'),
        metricRow('reddit', 'shared-id', '2026-06-11'),
        metricRow('reddit', 'shared-id', '2026-06-12'),
      ],
      [
        { provider: 'x', externalAccountId: 'shared-id' },
        { provider: 'reddit', externalAccountId: 'shared-id' },
      ],
      ['2026-06-11', '2026-06-12'],
    );

    expect(missingRows).toEqual([
      {
        connection: { provider: 'x', externalAccountId: 'shared-id' },
        missingDates: ['2026-06-12'],
      },
    ]);
  });
});
