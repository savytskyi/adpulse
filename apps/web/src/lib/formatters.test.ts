import { describe, expect, it } from 'vitest';
import { endSentence, formatAxisDate, formatAxisMoney, formatCount, formatLifetimeValue, formatMoney, formatNumber, formatRelativeDate, humanizeStatus } from './formatters';

describe('formatters', () => {
  it('formats money values', () => {
    expect(formatMoney(320)).toContain('320');
    expect(formatMoney(null)).toBe('n/a');
    expect(formatMoney(Number.NaN)).toBe('n/a');
    expect(formatMoney(342505.9, 'USD')).toBe('US$342,505.90');
    expect(formatMoney(100.5)).toBe('€100.50');
    expect(formatMoney(1200)).toBe('€1,200');
    expect(formatMoney(9.055, 'KWD')).toContain('9.055');
    expect(formatMoney(9.055, 'JPY')).not.toContain('.');
  });

  it('keeps legacy currency amounts visible in profiles and on both axis scales', () => {
    const exact = '9007199254740993.25';
    expect(formatLifetimeValue({ exact, amount: null, currency: 'USDT' }, 'USD')).toBe(`USDT ${exact}`);
    expect(formatAxisMoney(1.25, 'USDT')).toBe('USDT 1.25');
    expect(formatAxisMoney(-12500, 'USDT')).toBe('-USDT 12.5K');
  });

  it('keeps exact decimal strings and separates currency and axis precision', () => {
    expect(formatLifetimeValue({ exact: '9007199254740993.25', amount: null, currency: null }, 'USD'))
      .toBe('US$9,007,199,254,740,993.25');
    expect(formatAxisMoney(12.5, 'USD')).toBe('US$13');
    expect(formatMoney(12.5, 'USD')).toBe('US$12.50');
    expect(formatMoney(12.5, 'EUR')).toBe('€12.50');
  });

  it('formats numbers and dates', () => {
    expect(formatNumber(2.845, 2)).toBe('2.85');
    expect(formatCount(2.5)).toBe('2.5');
    expect(formatCount(3)).toBe('3');
    expect(formatRelativeDate('2026-04-11T08:00:00.000Z')).toContain('2026');
  });

  it('humanizes status values', () => {
    expect(humanizeStatus('RECONNECT_REQUIRED')).toBe('reconnect required');
  });

  it('writes chart axes like the rest of the interface', () => {
    expect(formatAxisDate('2026-12-11')).toBe('11 Dec');
    expect([0, 0.5, 64.32, 999.6, 13_000, -2_500_000].map((value) => formatAxisMoney(value, 'USD'))).toEqual(['US$0', 'US$0.50', 'US$64', 'US$1,000', 'US$13K', '-US$2.5M']);
  });

  it('ends a sentence once', () => {
    expect(['Failed', 'Failed.', 'Failed. ', 'Why?'].map(endSentence)).toEqual(['Failed.', 'Failed.', 'Failed.', 'Why?']);
  });
});
