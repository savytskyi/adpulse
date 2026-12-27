import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptyBlock,
  createEmptyCta,
  createEmptyVariant,
  duplicateBlock,
  ensureSmartPageSessionId,
  ensureSmartPageVisitorId,
  getStoredVariantId,
  removeCtaReferences,
  setStoredVariantId,
} from './smartPages';
import type { SmartLinkPageBlock } from './types';

const visitorStorageKey = 'ad-pulse-smart-page-visitor-id';
const sessionStorageKey = 'ad-pulse-smart-page-session-id';
const visitorCookieName = 'adpulse_smart_page_visitor';
const randomUUIDMock = vi.fn();

function clearVisitorCookie() {
  document.cookie = `${visitorCookieName}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

describe('smart page helpers', () => {
  beforeEach(() => {
    let counter = 0;
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-12T10:00:00.000Z'));
    randomUUIDMock.mockReset();
    randomUUIDMock.mockImplementation(() => `uuid-${++counter}`);
    vi.stubGlobal('crypto', { randomUUID: randomUUIDMock });
    window.localStorage.clear();
    window.sessionStorage.clear();
    clearVisitorCookie();
  });

  afterEach(() => {
    clearVisitorCookie();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('persists the Smart Link visitor id and can recover it from the visitor cookie', () => {
    expect(ensureSmartPageVisitorId()).toBe('uuid-1');
    expect(window.localStorage.getItem(visitorStorageKey)).toBe('uuid-1');
    expect(document.cookie).toContain(`${visitorCookieName}=uuid-1`);

    expect(ensureSmartPageVisitorId()).toBe('uuid-1');
    expect(randomUUIDMock).toHaveBeenCalledTimes(1);

    window.localStorage.clear();
    document.cookie = `${visitorCookieName}=cookie-visitor; path=/`;

    expect(ensureSmartPageVisitorId()).toBe('cookie-visitor');
    expect(window.localStorage.getItem(visitorStorageKey)).toBe('cookie-visitor');
  });

  it('keeps the session id stable for the current browser session', () => {
    expect(ensureSmartPageSessionId()).toBe('uuid-1');
    expect(window.sessionStorage.getItem(sessionStorageKey)).toBe('uuid-1');
    expect(ensureSmartPageSessionId()).toBe('uuid-1');
    expect(randomUUIDMock).toHaveBeenCalledTimes(1);
  });

  it('stores manual variant assignments per page slug', () => {
    expect(getStoredVariantId('launch-page')).toBeNull();

    setStoredVariantId('launch-page', 'variant-a');
    setStoredVariantId('pricing-page', 'variant-b');

    expect(getStoredVariantId('launch-page')).toBe('variant-a');
    expect(getStoredVariantId('pricing-page')).toBe('variant-b');
  });

  it('creates CTA defaults that match the destination type', () => {
    const externalCta = createEmptyCta();
    const telegramCta = createEmptyCta('telegram_bot');

    expect(externalCta).toEqual({
      id: 'uuid-1',
      label: 'Continue',
      type: 'external_url',
      destinationUrl: 'https://example.com',
      trackingEnabled: true,
      appendUtmParams: true,
      openInNewTab: true,
      createdAt: '2026-04-12T10:00:00.000Z',
      updatedAt: '2026-04-12T10:00:00.000Z',
    });
    expect(telegramCta).toEqual(expect.objectContaining({
      id: 'uuid-2',
      label: 'Start bot',
      type: 'telegram_bot',
      destinationUrl: 'https://t.me/your_bot',
      trackingEnabled: true,
      appendUtmParams: false,
      openInNewTab: true,
    }));
  });

  it('creates useful defaults for each editable block type', () => {
    expect(createEmptyBlock('hero')).toEqual(expect.objectContaining({
      id: 'uuid-1',
      type: 'hero',
      title: '',
    }));
    expect(createEmptyBlock('text')).toEqual(expect.objectContaining({
      id: 'uuid-2',
      type: 'text',
      content: '',
    }));
    expect(createEmptyBlock('image')).toEqual(expect.objectContaining({
      id: 'uuid-3',
      type: 'image',
    }));
    expect(createEmptyBlock('buttonGroup')).toEqual({ id: 'uuid-4', type: 'buttonGroup', ctaIds: [] });
    expect(createEmptyBlock('socialProof')).toEqual({
      id: 'uuid-5',
      type: 'socialProof',
      items: [{ text: '' }],
    });
    expect(createEmptyBlock('spacer')).toEqual({ id: 'uuid-6', type: 'spacer', size: 'md' });
  });

  it('duplicates blocks without sharing ids or nested mutable content', () => {
    const original: SmartLinkPageBlock = {
      id: 'proof-1',
      type: 'socialProof',
      items: [{ text: 'Original proof', author: 'Customer' }],
    };

    const duplicated = duplicateBlock(original);

    expect(duplicated).toEqual({
      id: 'uuid-1',
      type: 'socialProof',
      items: [{ text: 'Original proof', author: 'Customer' }],
    });

    if (duplicated.type === 'socialProof') {
      duplicated.items[0].text = 'Edited duplicate';
    }

    expect(original.items[0].text).toBe('Original proof');
  });

  it('removes deleted CTA references from hero and button-group blocks only', () => {
    const unchangedTextBlock: SmartLinkPageBlock = { id: 'text-1', type: 'text', content: 'Keep me' };
    const result = removeCtaReferences([
      {
        id: 'hero-1',
        type: 'hero',
        title: 'Hero',
        primaryCtaId: 'delete-me',
        secondaryCtaId: 'keep-me',
      },
      {
        id: 'buttons-1',
        type: 'buttonGroup',
        ctaIds: ['keep-me', 'delete-me', 'also-keep-me'],
      },
      unchangedTextBlock,
    ], 'delete-me');

    expect(result).toEqual([
      {
        id: 'hero-1',
        type: 'hero',
        title: 'Hero',
        primaryCtaId: undefined,
        secondaryCtaId: 'keep-me',
      },
      {
        id: 'buttons-1',
        type: 'buttonGroup',
        ctaIds: ['keep-me', 'also-keep-me'],
      },
      unchangedTextBlock,
    ]);
    expect(result[2]).toBe(unchangedTextBlock);
  });

  it('creates a variant with a hero wired to its initial CTA', () => {
    const variant = createEmptyVariant('Landing test', 'active');

    expect(variant).toEqual(expect.objectContaining({
      id: 'uuid-2',
      name: 'Landing test',
      status: 'active',
      trafficWeight: 100,
      createdAt: '2026-04-12T10:00:00.000Z',
      updatedAt: '2026-04-12T10:00:00.000Z',
    }));
    expect(variant.ctas).toHaveLength(1);
    expect(variant.ctas[0]).toEqual(expect.objectContaining({ id: 'uuid-1', label: 'Continue' }));
    expect(variant.content).toEqual([
      expect.objectContaining({
        id: 'uuid-3',
        type: 'hero',
        primaryCtaId: 'uuid-1',
      }),
    ]);
  });
});
