import type { ReactNode } from 'react';
import { PlatformIcon } from '../../PlatformIcon';
import { getFlowPlatformKey } from './flowSources';

export const flowMetricIcons: Record<'arppu' | 'cac' | 'conversion' | 'path', ReactNode> = {
  conversion: (
    <svg aria-hidden="true" fill="none" focusable="false" viewBox="0 0 24 24">
      <path d="M4 18h3.7l2.3-6 3.4 4.1L19.5 6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
      <path d="M4 6.5h5.5" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
    </svg>
  ),
  cac: (
    <svg aria-hidden="true" fill="none" focusable="false" viewBox="0 0 24 24">
      <path d="M8.2 11.2a3.6 3.6 0 1 0 0-7.2 3.6 3.6 0 0 0 0 7.2Z" stroke="currentColor" strokeWidth="2" />
      <path d="M2.8 20c.7-3.3 2.9-5.2 5.4-5.2 1.6 0 3 .7 4 1.9" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
      <path d="M17.6 13.2v6.2M20 15.1c-.4-.8-1.2-1.2-2.2-1.2-1.2 0-2 .6-2 1.5 0 2 4.3 1 4.3 3.1 0 .9-.8 1.5-2.1 1.5-1.1 0-2-.4-2.6-1.2" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
    </svg>
  ),
  path: (
    <svg aria-hidden="true" fill="none" focusable="false" viewBox="0 0 24 24">
      <path d="M5 6h5.5a4 4 0 0 1 4 4v4" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
      <path d="M5 18h5.5a4 4 0 0 0 4-4v-4" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
      <path d="m17 11 3-3-3-3M17 19l3-3-3-3" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
    </svg>
  ),
  arppu: (
    <svg aria-hidden="true" fill="none" focusable="false" viewBox="0 0 24 24">
      <path d="M8.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" stroke="currentColor" strokeWidth="2" />
      <path d="M3.2 20c.6-3.2 2.7-5.1 5.3-5.1 1.4 0 2.6.5 3.6 1.5" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
      <path d="M17 12.5v7M19.5 14.5c-.4-.9-1.2-1.4-2.3-1.4-1.3 0-2.2.7-2.2 1.7 0 2.2 4.8 1.1 4.8 3.4 0 1-.9 1.7-2.4 1.7-1.2 0-2.2-.5-2.8-1.4" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
    </svg>
  ),
};

export function getFlowIcon(label: string) {
  const platform = getFlowPlatformKey(label);

  if (platform) {
    return <PlatformIcon platform={platform} size={17} />;
  }

  const lower = label.toLowerCase();
  if (lower.includes('stripe')) return 'S';
  if (lower.includes('telegram')) return 'TG';
  if (lower.includes('iap') || lower.includes('app store')) return 'AP';
  if (lower.includes('google play')) return 'GP';
  if (lower.includes('paddle')) return 'P';
  if (lower.includes('shopify')) return 'SH';
  if (lower.includes('wayforpay')) return 'W';

  return label.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase() || 'A';
}
