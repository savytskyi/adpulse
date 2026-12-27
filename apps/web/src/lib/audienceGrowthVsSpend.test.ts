import { describe, expect, it } from 'vitest';
import { buildAudienceSpendCampaignSelectionId } from './audienceGrowthVsSpend';

describe('audienceGrowthVsSpend helpers', () => {
  it('builds stable campaign selection ids when campaign ids contain colons', () => {
    expect(
      buildAudienceSpendCampaignSelectionId(
        '11111111-1111-4111-8111-111111111111',
        'urn:li:sponsoredCampaign:456',
      ),
    ).toBe('11111111-1111-4111-8111-111111111111:urn%3Ali%3AsponsoredCampaign%3A456');
  });
});
