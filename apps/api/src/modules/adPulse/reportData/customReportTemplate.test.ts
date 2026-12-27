import {
  buildCustomReportTemplateData,
  renderCustomReportTemplate,
  validateCustomReportTemplate,
  CUSTOM_REPORT_OUTPUT_MAX_LENGTH,
} from './customReportTemplate';

function buildTemplateData() {
  return buildCustomReportTemplateData({
    audienceRows: [
      { follows: 3, name: 'Facebook Page', net: 2, provider: 'Facebook Pages', total: 800, unfollows: 1 },
      { follows: 14, name: 'Instagram', net: 12, provider: 'Instagram', total: 2200, unfollows: 2 },
    ],
    currency: 'USD',
    deliverySource: {
      insights: [
        { action: 'Move budget toward Prospecting.', platform: 'meta', type: 'opportunity', whatHappened: 'Prospecting beat the account average.' },
      ],
      paymentsError: null,
      paymentsReport: {
        comparison: null,
        currency: 'USD',
        insights: [],
        providerBreakdown: [
          { grossReceived: 900, label: 'Stripe', netReceived: 840, paymentCount: 12, refundCount: 1, refunds: 60, sourceType: 'provider', uniquePayerCount: 10 },
        ],
        summary: { grossReceived: 900, netReceived: 840, paymentCount: 12, refundCount: 1, refunds: 60, uniquePayerCount: 10 },
      },
    },
    periodLabel: 'Yesterday',
    range: { start: '2026-05-27', end: '2026-05-27' },
    rows: [
      {
        accountId: 'acct-1',
        accountName: 'Growth Account',
        campaignId: 'cmp-2',
        campaignName: 'Retargeting',
        clicks: 40,
        conversions: 2,
        costPerInstagramFollow: null,
        cpa: 40,
        cpc: 2,
        cpm: 16,
        ctr: 1.4,
        deltas: {},
        impressions: 2900,
        instagramFollows: 3,
        platform: 'meta',
        revenue: 120,
        roas: 1.5,
        spend: 80,
        status: 'ACTIVE',
      },
      {
        accountId: 'acct-1',
        accountName: 'Growth Account',
        campaignId: 'cmp-1',
        campaignName: 'Prospecting',
        clicks: 120,
        conversions: 8,
        costPerInstagramFollow: null,
        cpa: 25,
        cpc: 1.67,
        cpm: 12,
        ctr: 2.1,
        deltas: {},
        impressions: 5700,
        instagramFollows: 14,
        platform: 'meta',
        revenue: 700,
        roas: 3.5,
        spend: 200,
        status: 'ACTIVE',
      },
    ],
    summary: {
      clicks: 120,
      conversions: 8,
      conversionRate: null,
      costPerInstagramFollow: null,
      cpa: 25,
      cpc: 1.67,
      cpm: 12,
      ctr: 2.1,
      impressions: 5700,
      instagramFollows: 14,
      revenue: 700,
      roas: 3.5,
      spend: 200,
    },
  });
}

describe('custom report templates', () => {
  it('renders placeholders and approved loops without executing code', () => {
    const message = renderCustomReportTemplate(`Report: {period.label}
Spend: {summary.spend}

Ads:
{for ad in ads:}
- {ad.name}: {ad.spend} / {ad.revenue}
{endfor}

Audience:
{for a in audience:}
- {a.name}: +{a.follows} / -{a.unfollows}
{endfor}

Revenue:
{for r in revenue:}
- {r.name}: {r.net}
{endfor}

Insight: {insights.length}`, buildTemplateData());

    expect(message).toContain('Report: Yesterday');
    expect(message).toContain('Spend: US$200');
    expect(message).toContain('- Prospecting: US$200 / US$700');
    expect(message).toContain('- Instagram: +14 / -2');
    expect(message).toContain('- Stripe: US$840');
    expect(message).toContain('Insight: 1');
  });

  it('sorts campaign and audience loops by spend and new followers', () => {
    const message = renderCustomReportTemplate(`Ads:
{for ad in ads:}
- {ad.name}
{endfor}

Audience:
{for a in audience:}
- {a.name}: +{a.follows} / -{a.unfollows}
{endfor}`, buildTemplateData());
    const prospectingIndex = message.indexOf('- Prospecting');
    const retargetingIndex = message.indexOf('- Retargeting');
    const instagramIndex = message.indexOf('- Instagram: +14 / -2');
    const facebookIndex = message.indexOf('- Facebook Page: +3 / -1');

    expect(prospectingIndex).toBeGreaterThan(-1);
    expect(retargetingIndex).toBeGreaterThan(-1);
    expect(instagramIndex).toBeGreaterThan(-1);
    expect(facebookIndex).toBeGreaterThan(-1);
    expect(prospectingIndex).toBeLessThan(retargetingIndex);
    expect(instagramIndex).toBeLessThan(facebookIndex);
  });

  it('rejects templates with unclosed loops', () => {
    expect(() => validateCustomReportTemplate('{for ad in ads:}\n{ad.name}')).toThrow('Missing {endfor}');
  });

  it('rejects nested loops to keep report rendering bounded', () => {
    expect(() => validateCustomReportTemplate(`{for ad in ads:}
{for a in audience:}
{ad.name} / {a.name}
{endfor}
{endfor}`)).toThrow('Nested custom report loops are not supported');
  });

  it('truncates oversized rendered output instead of producing unbounded delivery messages', () => {
    const message = renderCustomReportTemplate('x'.repeat(CUSTOM_REPORT_OUTPUT_MAX_LENGTH + 100), buildTemplateData());

    expect(message).toContain('[Report truncated: custom report output exceeded 30000 characters.]');
    expect(message.length).toBeLessThan(CUSTOM_REPORT_OUTPUT_MAX_LENGTH + 100);
  });
});
