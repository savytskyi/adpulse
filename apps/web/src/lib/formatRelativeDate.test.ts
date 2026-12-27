import { describe, expect, it } from 'vitest';
import { formatRelativeDate } from './formatters';

describe('formatRelativeDate', () => {
  it('formats the time in the given timezone', () => {
    expect(formatRelativeDate('2026-12-22T18:00:00.000Z', 'UTC')).toContain('18:00');
    expect(formatRelativeDate('2026-12-22T18:00:00.000Z', 'Asia/Tokyo')).toContain('03:00');
  });
});
