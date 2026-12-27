import type {
  SmartLinkPageBlock,
  SmartLinkPageCta,
  SmartLinkPageCtaType,
  SmartLinkPageVariant,
  SmartLinkPageVariantStatus,
} from './types';

const VISITOR_STORAGE_KEY = 'ad-pulse-smart-page-visitor-id';
const SESSION_STORAGE_KEY = 'ad-pulse-smart-page-session-id';
const VARIANT_STORAGE_PREFIX = 'ad-pulse-smart-page-variant:';
const VISITOR_COOKIE_NAME = 'adpulse_smart_page_visitor';

export function createClientUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  return `sp-${Math.random().toString(16).slice(2)}-${Date.now().toString(16)}`;
}

function readCookie(name: string) {
  const prefix = `${name}=`;
  return document.cookie
    .split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith(prefix))
    ?.slice(prefix.length)
    || null;
}

function writeCookie(name: string, value: string, maxAgeDays: number) {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeDays * 24 * 60 * 60}; SameSite=Lax`;
}

export function ensureSmartPageVisitorId() {
  const fromStorage = window.localStorage.getItem(VISITOR_STORAGE_KEY);
  const fromCookie = readCookie(VISITOR_COOKIE_NAME);
  const nextValue = fromStorage || fromCookie || createClientUuid();

  window.localStorage.setItem(VISITOR_STORAGE_KEY, nextValue);
  writeCookie(VISITOR_COOKIE_NAME, nextValue, 365);
  return nextValue;
}

export function ensureSmartPageSessionId() {
  const current = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
  if (current) {
    return current;
  }

  const nextValue = createClientUuid();
  window.sessionStorage.setItem(SESSION_STORAGE_KEY, nextValue);
  return nextValue;
}

export function getStoredVariantId(pageSlug: string) {
  return window.localStorage.getItem(`${VARIANT_STORAGE_PREFIX}${pageSlug}`);
}

export function setStoredVariantId(pageSlug: string, variantId: string) {
  window.localStorage.setItem(`${VARIANT_STORAGE_PREFIX}${pageSlug}`, variantId);
}

export function createEmptyCta(type: SmartLinkPageCtaType = 'external_url'): SmartLinkPageCta {
  const destinationDefaults: Record<SmartLinkPageCtaType, string> = {
    telegram_bot: 'https://t.me/your_bot',
    external_url: 'https://example.com',
    discord_invite: 'https://discord.gg/example',
    whatsapp: 'https://wa.me/15551234567',
    slack: 'https://join.slack.com/t/example/shared_invite/example',
    app_store: 'https://apps.apple.com/app/example/id123456789',
    google_play: 'https://play.google.com/store/apps/details?id=com.example.app',
    email: 'hello@example.com',
    phone: '+15551234567',
    custom_redirect: 'https://example.com',
  };

  return {
    id: createClientUuid(),
    label: type === 'telegram_bot' ? 'Start bot' : type === 'whatsapp' ? 'Open WhatsApp' : 'Continue',
    type,
    destinationUrl: destinationDefaults[type],
    trackingEnabled: true,
    appendUtmParams: !['telegram_bot', 'email', 'phone'].includes(type),
    openInNewTab: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function createEmptyBlock(type: SmartLinkPageBlock['type']): SmartLinkPageBlock {
  const id = createClientUuid();

  if (type === 'hero') {
    return {
      id,
      type: 'hero',
      title: '',
    };
  }

  if (type === 'text') {
    return {
      id,
      type: 'text',
      content: '',
    };
  }

  if (type === 'image') {
    return {
      id,
      type: 'image',
      url: '',
    };
  }

  if (type === 'buttonGroup') {
    return {
      id,
      type: 'buttonGroup',
      ctaIds: [],
    };
  }

  if (type === 'socialProof') {
    return {
      id,
      type: 'socialProof',
      items: [
        { text: '' },
      ],
    };
  }

  return {
    id,
    type: 'spacer',
    size: 'md',
  };
}

export function duplicateBlock(block: SmartLinkPageBlock): SmartLinkPageBlock {
  const duplicated = JSON.parse(JSON.stringify(block)) as SmartLinkPageBlock;
  duplicated.id = createClientUuid();
  return duplicated;
}

export function removeCtaReferences(blocks: SmartLinkPageBlock[], ctaId: string) {
  return blocks.map((block) => {
    if (block.type === 'hero') {
      return {
        ...block,
        primaryCtaId: block.primaryCtaId === ctaId ? undefined : block.primaryCtaId,
        secondaryCtaId: block.secondaryCtaId === ctaId ? undefined : block.secondaryCtaId,
      };
    }

    if (block.type === 'buttonGroup') {
      return {
        ...block,
        ctaIds: block.ctaIds.filter((item) => item !== ctaId),
      };
    }

    return block;
  });
}

export function createEmptyVariant(name = 'New variant', status: SmartLinkPageVariantStatus = 'draft'): SmartLinkPageVariant {
  const cta = createEmptyCta();
  return {
    id: createClientUuid(),
    name,
    status,
    trafficWeight: 100,
    ctas: [cta],
    content: [
      {
        id: createClientUuid(),
        type: 'hero',
        title: '',
        primaryCtaId: cta.id,
      },
    ],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}
