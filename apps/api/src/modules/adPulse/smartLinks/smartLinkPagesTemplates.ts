import { randomUUID } from 'node:crypto';
import type {
  SmartLinkPageBlock,
  SmartLinkPageCtaTypeSlug,
  SmartLinkPageTemplateResponse,
  SmartLinkPageVariantStatusSlug,
} from './smartLinkPagesTypes';

type TemplateCtaDraft = {
  id: string;
  label: string;
  type: SmartLinkPageCtaTypeSlug;
  destinationUrl: string;
  trackingEnabled: boolean;
  appendUtmParams: boolean;
  openInNewTab: boolean;
};

type TemplateVariantDraft = {
  name: string;
  status: SmartLinkPageVariantStatusSlug;
  trafficWeight: number;
  content: SmartLinkPageBlock[];
  ctas: TemplateCtaDraft[];
};

type TemplatePageDraft = {
  name: string;
  variants: TemplateVariantDraft[];
};

const templateCatalog: SmartLinkPageTemplateResponse[] = [
  {
    id: 'creator_course_funnel',
    name: 'Creator / course funnel',
    description: 'Short-form landing page that points traffic toward a lead magnet, checkout page, or bot onboarding flow.',
    ctaHint: 'Use this when you want ad traffic to click into a warmer funnel step.',
  },
  {
    id: 'community_waitlist',
    name: 'Community waitlist',
    description: 'Community-first page with waitlist messaging for Telegram, Discord, or launch notifications.',
    ctaHint: 'Use this when the primary conversion is joining a channel, bot, or waitlist.',
  },
  {
    id: 'product_launch',
    name: 'Product launch',
    description: 'Focused launch page for a new product drop, pricing page, or launch announcement flow.',
    ctaHint: 'Use this when you need quick launch variants and clean CTA attribution.',
  },
];

function createCta(input: Omit<TemplateCtaDraft, 'id'>): TemplateCtaDraft {
  return {
    id: randomUUID(),
    ...input,
  };
}

function createSpacer(size: 'sm' | 'md' | 'lg'): SmartLinkPageBlock {
  return {
    id: randomUUID(),
    type: 'spacer',
    size,
  };
}

export function listSmartLinkPageTemplates() {
  return templateCatalog;
}

export function buildSmartLinkPageTemplate(templateId: string): TemplatePageDraft {
  if (templateId === 'creator_course_funnel') {
    const primaryCta = createCta({
      label: 'Get the guide',
      type: 'external_url',
      destinationUrl: 'https://example.com/offer',
      trackingEnabled: true,
      appendUtmParams: true,
      openInNewTab: true,
    });
    const secondaryCta = createCta({
      label: 'Start the bot',
      type: 'telegram_bot',
      destinationUrl: 'https://t.me/your_bot',
      trackingEnabled: true,
      appendUtmParams: false,
      openInNewTab: true,
    });

    return {
      name: 'Creator funnel',
      variants: [
        {
          name: 'Main pitch',
          status: 'active',
          trafficWeight: 100,
          ctas: [primaryCta, secondaryCta],
          content: [
            {
              id: randomUUID(),
              type: 'hero',
              eyebrow: 'Free guide',
              title: '',
              primaryCtaId: primaryCta.id,
              secondaryCtaId: secondaryCta.id,
            },
            createSpacer('md'),
            {
              id: randomUUID(),
              type: 'buttonGroup',
              ctaIds: [primaryCta.id, secondaryCta.id],
            },
          ],
        },
      ],
    };
  }

  if (templateId === 'community_waitlist') {
    const primaryCta = createCta({
      label: 'Join Telegram',
      type: 'telegram_bot',
      destinationUrl: 'https://t.me/your_bot',
      trackingEnabled: true,
      appendUtmParams: false,
      openInNewTab: true,
    });
    const secondaryCta = createCta({
      label: 'Join Discord',
      type: 'discord_invite',
      destinationUrl: 'https://discord.gg/your-invite',
      trackingEnabled: true,
      appendUtmParams: true,
      openInNewTab: true,
    });

    return {
      name: 'Community waitlist',
      variants: [
        {
          name: 'Waitlist promise',
          status: 'active',
          trafficWeight: 100,
          ctas: [primaryCta, secondaryCta],
          content: [
            {
              id: randomUUID(),
              type: 'hero',
              eyebrow: 'Founding member access',
              title: '',
              primaryCtaId: primaryCta.id,
              secondaryCtaId: secondaryCta.id,
            },
            {
              id: randomUUID(),
              type: 'buttonGroup',
              ctaIds: [primaryCta.id, secondaryCta.id],
            },
          ],
        },
      ],
    };
  }

  if (templateId === 'product_launch') {
    const primaryCta = createCta({
      label: 'See launch offer',
      type: 'external_url',
      destinationUrl: 'https://example.com/launch',
      trackingEnabled: true,
      appendUtmParams: true,
      openInNewTab: true,
    });
    const secondaryCta = createCta({
      label: 'Launch updates',
      type: 'custom_redirect',
      destinationUrl: 'https://example.com/waitlist',
      trackingEnabled: true,
      appendUtmParams: true,
      openInNewTab: true,
    });

    return {
      name: 'Product launch',
      variants: [
        {
          name: 'Launch headline',
          status: 'active',
          trafficWeight: 100,
          ctas: [primaryCta, secondaryCta],
          content: [
            {
              id: randomUUID(),
              type: 'hero',
              eyebrow: 'Launch window',
              title: '',
              primaryCtaId: primaryCta.id,
              secondaryCtaId: secondaryCta.id,
            },
            {
              id: randomUUID(),
              type: 'buttonGroup',
              ctaIds: [primaryCta.id, secondaryCta.id],
            },
          ],
        },
      ],
    };
  }

  throw new Error('Unknown Smart Link Page template');
}

// The links that templates and new buttons start with. A visitor must never be sent to one of them.
const placeholderHosts = /(^|\.)example\.(com|net|org)$/;
const placeholderLinks = new Set([
  't.me/your_bot',
  'discord.gg/your-invite',
  'discord.gg/example',
  'wa.me/15551234567',
  'join.slack.com/t/example/shared_invite/example',
  'apps.apple.com/app/example/id123456789',
]);

export function isPlaceholderDestination(destinationUrl: string) {
  if (/^(mailto:)?[^@\s]+@example\.(com|net|org)$/i.test(destinationUrl) || /^(tel:)?\+?15551234567$/.test(destinationUrl)) return true;
  if (!URL.canParse(destinationUrl)) return false;

  const { hostname, pathname, searchParams } = new URL(destinationUrl);
  return placeholderHosts.test(hostname)
    || placeholderLinks.has(`${hostname}${pathname.replace(/\/$/, '')}`)
    || (hostname === 'play.google.com' && searchParams.get('id') === 'com.example.app');
}

// Earlier versions saved these editor prompts as public block content. Only check
// unchanged fields in stored blocks, so new user-authored text can use any wording.
const legacyPrompts = {
  title: new Set([
    'Say in one sentence what people get.',
    'Name your product and the problem it solves.',
    'Headline goes here',
    'Update this headline',
  ]),
  subtitle: new Set([
    'Add who it is for and what happens after the click.',
    'Say who the community is for and when it opens.',
    'Add the launch offer and the date it ends.',
    'Short supporting copy.',
    'Use the sidebar to edit blocks and CTA settings.',
  ]),
  content: new Set([
    'Describe what is inside and why it helps.',
    'Describe what members talk about and what they get by joining early.',
    'Describe what is included and who it is for.',
    'Add a short explanation, promise, or transition here.',
  ]),
};

export function hasUnchangedEditorPrompt(block: SmartLinkPageBlock, stored?: SmartLinkPageBlock) {
  if (block.type === 'hero' && stored?.type === 'hero') {
    return (block.title === stored.title && legacyPrompts.title.has(block.title))
      || (block.subtitle !== undefined && block.subtitle === stored.subtitle && legacyPrompts.subtitle.has(block.subtitle));
  }
  if (block.type === 'text' && stored?.type === 'text') {
    return block.content === stored.content && legacyPrompts.content.has(block.content);
  }
  if (block.type === 'image' && stored?.type === 'image') {
    return block.alt === 'Add image alt text' && block.alt === stored.alt;
  }
  if (block.type === 'socialProof' && stored?.type === 'socialProof') {
    const prompt = 'Add a proof point or testimonial.';
    return block.items.some((item) => item.text === prompt) && stored.items.some((item) => item.text === prompt);
  }
  return false;
}
