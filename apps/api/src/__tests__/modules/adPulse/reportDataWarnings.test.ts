import {
  buildIncompleteProviderDataWarnings,
  buildMissingFxRateWarnings,
  buildPartialLiveDataWarnings,
  mergeReportDataWarnings,
} from '../../../modules/adPulse/reportContract/reportDataWarnings';
import type { ReportDataWarning } from '../../../modules/adPulse/types';

describe('reportDataWarnings', () => {
  it('returns no warnings for empty partial-live-data and FX inputs', () => {
    expect(buildPartialLiveDataWarnings([])).toEqual([]);
    expect(buildMissingFxRateWarnings([])).toEqual([]);
  });

  it('builds a singular partial-live-data warning for one reconnecting account', () => {
    expect(buildPartialLiveDataWarnings([
      {
        accountId: 'acct-1',
        accountName: 'Main Search',
        platform: 'google',
      },
    ])).toEqual([
      {
        code: 'partial_live_data',
        message: 'Live analytics excluded Main Search (Google Ads) because it needs to be reconnected.',
        affectedAccounts: [
          {
            accountId: 'acct-1',
            accountName: 'Main Search',
            platform: 'google',
            reason: 'reconnect_required',
          },
        ],
      },
    ]);
  });

  it('dedupes and sorts partial-live-data accounts before building user-facing copy', () => {
    expect(buildPartialLiveDataWarnings([
      {
        accountId: 'meta-2',
        accountName: 'Zulu Social',
        platform: 'meta',
      },
      {
        accountId: 'google-1',
        accountName: 'Alpha Search',
        platform: 'google',
      },
      {
        accountId: 'meta-2',
        accountName: 'Zulu Social',
        platform: 'meta',
      },
      {
        accountId: 'linkedin-1',
        accountName: 'Middle B2B',
        platform: 'linkedin',
      },
    ])).toEqual([
      {
        code: 'partial_live_data',
        message: 'Live analytics excluded 3 accounts that need reconnection: Alpha Search (Google Ads), Middle B2B (LinkedIn Ads), Zulu Social (Meta Ads).',
        affectedAccounts: [
          {
            accountId: 'google-1',
            accountName: 'Alpha Search',
            platform: 'google',
            reason: 'reconnect_required',
          },
          {
            accountId: 'linkedin-1',
            accountName: 'Middle B2B',
            platform: 'linkedin',
            reason: 'reconnect_required',
          },
          {
            accountId: 'meta-2',
            accountName: 'Zulu Social',
            platform: 'meta',
            reason: 'reconnect_required',
          },
        ],
      },
    ]);
  });

  it('dedupes, sorts, and truncates missing FX-rate entries in the warning message', () => {
    expect(buildMissingFxRateWarnings([
      { date: '2026-04-04', sourceCurrency: 'CAD', targetCurrency: 'USD' },
      { date: '2026-04-02', sourceCurrency: 'GBP', targetCurrency: 'USD' },
      { date: '2026-04-01', sourceCurrency: 'EUR', targetCurrency: 'USD' },
      { date: '2026-04-02', sourceCurrency: 'GBP', targetCurrency: 'USD' },
      { date: '2026-04-03', sourceCurrency: 'JPY', targetCurrency: 'USD' },
    ])).toEqual([
      {
        code: 'missing_fx_rate',
        message: 'Some rows were excluded because exchange rates were unavailable for EUR/USD on 2026-04-01, GBP/USD on 2026-04-02, JPY/USD on 2026-04-03, plus 1 more.',
        affectedAccounts: [],
      },
    ]);
  });

  it('builds incomplete provider data warnings from data-quality flags', () => {
    expect(buildIncompleteProviderDataWarnings([
      {
        accountId: 'acct-2',
        accountName: 'Beta Social',
        platform: 'meta',
        dataQualityFlags: ['missing_currency', 'unknown_provider_status', 'unknown_flag'],
      },
      {
        accountId: 'acct-1',
        accountName: 'Alpha Search',
        platform: 'google',
        dataQualityFlags: ['missing_currency'],
      },
    ])).toEqual([
      expect.objectContaining({
        code: 'incomplete_provider_data',
        affectedAccounts: [
          expect.objectContaining({ accountId: 'acct-1', reason: 'missing_currency' }),
          expect.objectContaining({ accountId: 'acct-2', reason: 'missing_currency' }),
        ],
      }),
      expect.objectContaining({
        code: 'incomplete_provider_data',
        affectedAccounts: [
          expect.objectContaining({ accountId: 'acct-2', reason: 'unknown_provider_status' }),
        ],
      }),
    ]);
  });

  it('merges partial-live-data accounts and preserves distinct non-partial warnings', () => {
    const firstFxWarning: ReportDataWarning = {
      code: 'missing_fx_rate',
      message: 'Missing EUR/USD on 2026-04-01.',
      affectedAccounts: [],
    };
    const duplicateFxWarning: ReportDataWarning = {
      ...firstFxWarning,
    };
    const secondFxWarning: ReportDataWarning = {
      code: 'missing_fx_rate',
      message: 'Missing GBP/USD on 2026-04-02.',
      affectedAccounts: [],
    };

    expect(mergeReportDataWarnings(
      buildPartialLiveDataWarnings([
        { accountId: 'acct-2', accountName: 'Beta Social', platform: 'meta' },
      ]),
      [firstFxWarning],
      buildPartialLiveDataWarnings([
        { accountId: 'acct-1', accountName: 'Alpha Search', platform: 'google' },
        { accountId: 'acct-2', accountName: 'Beta Social', platform: 'meta' },
      ]),
      [duplicateFxWarning, secondFxWarning],
    )).toEqual([
      {
        code: 'partial_live_data',
        message: 'Live analytics excluded 2 accounts that need reconnection: Alpha Search (Google Ads), Beta Social (Meta Ads).',
        affectedAccounts: [
          {
            accountId: 'acct-1',
            accountName: 'Alpha Search',
            platform: 'google',
            reason: 'reconnect_required',
          },
          {
            accountId: 'acct-2',
            accountName: 'Beta Social',
            platform: 'meta',
            reason: 'reconnect_required',
          },
        ],
      },
      firstFxWarning,
      secondFxWarning,
    ]);
  });
});
