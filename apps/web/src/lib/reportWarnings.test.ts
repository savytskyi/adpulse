import { describe, expect, it } from 'vitest';
import { collectReportWarningMessages } from './reportWarnings';

describe('collectReportWarningMessages', () => {
  it('deduplicates warning messages across all sources', () => {
    expect(collectReportWarningMessages([
      {
        warnings: [
          { code: 'partial_live_data', message: 'Meta data is incomplete', affectedAccounts: [] },
          { code: 'partial_live_data', message: 'Google data is delayed', affectedAccounts: [] },
        ],
      },
      {
        warnings: [
          { code: 'partial_live_data', message: 'Meta data is incomplete', affectedAccounts: [] },
        ],
      },
    ])).toEqual(['Meta data is incomplete', 'Google data is delayed']);
  });

  it('ignores empty warning carriers', () => {
    expect(collectReportWarningMessages([null, undefined, {}, { warnings: [] }])).toEqual([]);
  });
});
