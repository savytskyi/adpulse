import { describe, expect, it } from 'vitest';
import { getPageTitle } from './pageTitle';

describe('getPageTitle', () => {
  it.each([
    ['/app/reports/ads', 'Reports · AdPulse'],
    ['/app/settings', 'Settings · AdPulse'],
    ['/login', 'Sign in · AdPulse'],
    ['/app/pagesomething', 'AdPulse'],
    ['/', 'AdPulse'],
  ])('names %s', (path, title) => {
    expect(getPageTitle(path)).toBe(title);
  });
});
