import { buildPaybackSignal, type PaybackSignalDailyInput } from './paybackSignal';

function buildRows(length: number, buildRow: (index: number) => Partial<PaybackSignalDailyInput> = () => ({})) {
  return Array.from({ length }, (_, index): PaybackSignalDailyInput => ({
    date: `2026-04-${String(index + 1).padStart(2, '0')}`,
    adSpend: 20,
    profileVisits: 10,
    newAudience: 0,
    audienceLoss: 0,
    paymentsCount: 0,
    grossRevenue: 0,
    refunds: 0,
    netRevenue: 0,
    ...buildRow(index),
  }));
}

function collectPaybackCopy(signal: ReturnType<typeof buildPaybackSignal>) {
  return [
    signal.explanation,
    ...signal.supportingSignals,
    ...signal.caveats,
    ...signal.missingData,
  ].join(' ');
}

describe('buildPaybackSignal', () => {
  it('returns no confidence when a funnel layer is missing', () => {
    const signal = buildPaybackSignal({
      dateRange: { start: '2026-04-01', end: '2026-04-03' },
      currency: 'EUR',
      attributionQuality: 'weak',
      daily: buildRows(3, () => ({ paymentsCount: null, netRevenue: null })),
      hasPaymentData: false,
    });

    expect(signal).toEqual(expect.objectContaining({
      paybackStatus: 'not_enough_data',
      confidence: 'none',
      directionalOnly: true,
      explanation: 'Not enough spend, audience, and payment data to read audience payback yet.',
    }));
    expect(signal.missingData).toContain('Payment data is missing for this range.');
    expect(signal.metrics).toEqual(expect.objectContaining({
      costPerNewAudienceMember: null,
      directionalRevenuePerAudienceMember: null,
      delayedPaymentSignal: null,
    }));
    expect(signal.caveats).toContain('Payback signal is directional because campaign-level attribution is weak.');
  });

  it('does not show payback when audience grows but later payments do not improve', () => {
    const signal = buildPaybackSignal({
      dateRange: { start: '2026-04-01', end: '2026-04-10' },
      currency: 'EUR',
      attributionQuality: 'partial',
      daily: buildRows(10, (index) => ({
        newAudience: index < 3 ? 8 : 0,
        netAudienceChange: index < 3 ? 8 : 0,
        paymentsCount: index === 0 ? 2 : 0,
        grossRevenue: index === 0 ? 100 : 0,
        netRevenue: index === 0 ? 100 : 0,
      })),
    });

    expect(signal.paybackStatus).toBe('not_visible_yet');
    expect(signal.confidence).toBe('weak');
    expect(signal.explanation).toBe('Payments did not increase after the days when the audience grew.');
    expect(signal.metrics.delayedPaymentSignal).toBeNull();
    expect(signal.supportingSignals).toEqual(expect.arrayContaining([
      'Cost per profile visit: €2.00.',
      'Net audience change: +24.',
    ]));
  });

  it('returns a stable moderate directional signal when payments improve 7 days after audience growth', () => {
    const daily = buildRows(16, (index) => ({
      newAudience: index <= 3 ? 10 : 0,
      netAudienceChange: index <= 3 ? 10 : 0,
      paymentsCount: index >= 7 && index <= 10 ? 3 : 0,
      grossRevenue: index >= 7 && index <= 10 ? 90 : 0,
      netRevenue: index >= 7 && index <= 10 ? 90 : 0,
    }));
    const signal = buildPaybackSignal({
      dateRange: { start: '2026-04-01', end: '2026-04-16' },
      currency: 'EUR',
      attributionQuality: 'partial',
      daily,
    });
    const repeatedSignal = buildPaybackSignal({
      dateRange: { start: '2026-04-01', end: '2026-04-16' },
      currency: 'EUR',
      attributionQuality: 'partial',
      daily: [...daily].reverse(),
    });

    expect(repeatedSignal).toEqual(signal);
    expect(signal.paybackStatus).toBe('visible_after_growth');
    expect(signal.confidence).toBe('moderate');
    expect(signal.directionalOnly).toBe(true);
    expect(signal.explanation).toBe('Audience growth was followed by stronger payment activity 7 days later.');
    expect(signal.metrics.delayedPaymentSignal).toEqual(expect.objectContaining({
      lagDays: 7,
      targetMetric: 'netRevenue',
      afterGrowthAverage: 90,
      baselineAverage: 0,
      growthDayCount: 4,
      targetActiveDays: 4,
    }));
    expect(signal.caveats).toContain('Payback signal is still directional because campaign-level attribution is partial.');
    expect(signal.caveats).toContain('This is not campaign-level ROAS and should not be treated as exact attribution.');
  });

  it('detects delayed payment activity after audience growth without claiming exact attribution', () => {
    const signal = buildPaybackSignal({
      dateRange: { start: '2026-04-01', end: '2026-04-16' },
      currency: 'EUR',
      attributionQuality: 'weak',
      daily: buildRows(16, (index) => ({
        newAudience: index <= 3 ? 10 : 0,
        netAudienceChange: index <= 3 ? 10 : 0,
        paymentsCount: index >= 7 && index <= 10 ? 3 : 0,
        grossRevenue: index >= 7 && index <= 10 ? 90 : 0,
        netRevenue: index >= 7 && index <= 10 ? 90 : 0,
      })),
    });

    expect(signal.paybackStatus).toBe('visible_after_growth');
    expect(signal.confidence).toBe('directional');
    expect(signal.directionalOnly).toBe(true);
    expect(signal.explanation).toBe('Audience growth was followed by stronger payment activity 7 days later.');
    expect(signal.supportingSignals).toContain('Payment activity averaged €90.00 7 days after growth days.');
    expect(signal.metrics).toEqual(expect.objectContaining({
      costPerNewAudienceMember: 8,
      directionalRevenuePerAudienceMember: 9,
      paybackRatio: 1.125,
      delayedPaymentSignal: expect.objectContaining({
        lagDays: 7,
        targetMetric: 'netRevenue',
        afterGrowthAverage: 90,
      }),
    }));
    expect(signal.caveats).toContain('This is not campaign-level ROAS and should not be treated as exact attribution.');
  });

  it('keeps weak messy funnel attribution directional and avoids exact ROAS language', () => {
    const signal = buildPaybackSignal({
      dateRange: { start: '2026-04-01', end: '2026-04-16' },
      currency: 'EUR',
      attributionQuality: 'weak',
      daily: buildRows(16, (index) => ({
        adSpend: index % 2 === 0 ? 30 : 10,
        profileVisits: index % 3 === 0 ? 12 : 4,
        newAudience: index <= 3 ? [6, 1, 9, 2][index] : 0,
        netAudienceChange: index <= 3 ? [6, 1, 9, 2][index] : 0,
        paymentsCount: index >= 7 && index <= 10 ? 2 : index === 5 || index === 12 ? 1 : 0,
        grossRevenue: index >= 7 && index <= 10 ? [80, 50, 90, 60][index - 7] : index === 5 ? 10 : index === 12 ? 15 : 0,
        netRevenue: index >= 7 && index <= 10 ? [80, 50, 90, 60][index - 7] : index === 5 ? 10 : index === 12 ? 15 : 0,
      })),
    });
    const copy = collectPaybackCopy(signal);

    expect(signal.paybackStatus).toBe('visible_after_growth');
    expect(signal.confidence).toBe('directional');
    expect(signal.directionalOnly).toBe(true);
    expect(signal.metrics.delayedPaymentSignal).toEqual(expect.objectContaining({
      lagDays: 7,
      targetMetric: 'netRevenue',
    }));
    expect(signal.caveats).toContain('Payback signal is directional because campaign-level attribution is weak.');
    expect(signal.caveats).toContain('This is not campaign-level ROAS and should not be treated as exact attribution.');
    expect(copy).not.toMatch(/\b(?:exact|campaign-level)\s+ROAS\s*[:=]\s*\d/i);
    expect(signal.confidence).not.toBe('strong');
  });

  it('does not infer paid audience payback when spend is zero', () => {
    const signal = buildPaybackSignal({
      dateRange: { start: '2026-04-01', end: '2026-04-10' },
      currency: 'EUR',
      attributionQuality: 'strong',
      daily: buildRows(10, (index) => ({
        adSpend: 0,
        profileVisits: 12,
        newAudience: index < 4 ? 8 : 0,
        netAudienceChange: index < 4 ? 8 : 0,
        paymentsCount: index >= 5 ? 2 : 0,
        grossRevenue: index >= 5 ? 80 : 0,
        netRevenue: index >= 5 ? 80 : 0,
      })),
    });

    expect(signal.paybackStatus).toBe('not_enough_data');
    expect(signal.confidence).toBe('none');
    expect(signal.explanation).toBe('Not enough spend, audience, and payment data to read audience payback yet.');
  });

  it('requires baseline non-growth days before saying payments became stronger after growth', () => {
    const signal = buildPaybackSignal({
      dateRange: { start: '2026-04-01', end: '2026-04-16' },
      currency: 'EUR',
      attributionQuality: 'partial',
      daily: buildRows(16, (index) => ({
        newAudience: 4,
        netAudienceChange: 4,
        paymentsCount: index >= 7 && index <= 10 ? 3 : 0,
        grossRevenue: index >= 7 && index <= 10 ? 90 : 0,
        netRevenue: index >= 7 && index <= 10 ? 90 : 0,
      })),
    });

    expect(signal.paybackStatus).toBe('not_enough_data');
    expect(signal.confidence).toBe('none');
    expect(signal.explanation).toBe('This range cannot show whether audience growth brings later payments, because it has too few days without growth to compare with.');
    expect(signal.metrics.delayedPaymentSignal).toBeNull();
  });

  it('downgrades visible payment movement when audience leakage offsets growth', () => {
    const signal = buildPaybackSignal({
      dateRange: { start: '2026-04-01', end: '2026-04-10' },
      currency: 'EUR',
      attributionQuality: 'strong',
      daily: buildRows(10, (index) => ({
        newAudience: index < 3 ? 5 : 0,
        audienceLoss: index < 3 ? 7 : 0,
        netAudienceChange: index < 3 ? -2 : 0,
        paymentsCount: index >= 4 ? 2 : 0,
        grossRevenue: index >= 4 ? 80 : 0,
        netRevenue: index >= 4 ? 80 : 0,
      })),
    });

    expect(signal.paybackStatus).toBe('leakage_risk');
    expect(signal.confidence).toBe('weak');
    expect(signal.directionalOnly).toBe(false);
    expect(signal.explanation).toBe('Audience growth is being offset by churn, so revenue payback is not reliable yet.');
    expect(signal.supportingSignals).toContain('Audience leakage: 140% (losses divided by acquisitions).');
    expect(signal.metrics.audienceLeakageRate).toBe(1.4);
  });

  it('allows strong confidence only when attribution and delayed payment evidence are strong', () => {
    const signal = buildPaybackSignal({
      dateRange: { start: '2026-04-01', end: '2026-04-21' },
      currency: 'EUR',
      attributionQuality: 'strong',
      daily: buildRows(21, (index) => ({
        newAudience: index <= 4 ? 12 : 0,
        netAudienceChange: index <= 4 ? 12 : 0,
        paymentsCount: index >= 7 && index <= 11 ? 4 : 0,
        grossRevenue: index >= 7 && index <= 11 ? 120 : 0,
        netRevenue: index >= 7 && index <= 11 ? 120 : 0,
      })),
    });

    expect(signal.paybackStatus).toBe('visible_after_growth');
    expect(signal.confidence).toBe('strong');
    expect(signal.directionalOnly).toBe(false);
  });
});
