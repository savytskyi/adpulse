import {
  buildSmartLinkPageTemplate,
  isPlaceholderDestination,
  listSmartLinkPageTemplates,
} from '../../../modules/adPulse/smartLinks/smartLinkPagesTemplates';
import {
  smartLinkPageBlockTypeValues,
  smartLinkPageCtaTypeValues,
  smartLinkSpacerSizeValues,
} from '../../../modules/adPulse/smartLinks/smartLinkPagesTypes';

function collectReferencedCtaIds(content: ReturnType<typeof buildSmartLinkPageTemplate>['variants'][number]['content']) {
  const ids: string[] = [];

  for (const block of content) {
    if (block.type === 'hero') {
      if (block.primaryCtaId) {
        ids.push(block.primaryCtaId);
      }
      if (block.secondaryCtaId) {
        ids.push(block.secondaryCtaId);
      }
    }

    if (block.type === 'buttonGroup') {
      ids.push(...block.ctaIds);
    }
  }

  return ids;
}

describe('smartLinkPagesTemplates', () => {
  it('lists the customer-facing template catalog in the expected order', () => {
    expect(listSmartLinkPageTemplates()).toEqual([
      expect.objectContaining({ id: 'creator_course_funnel', name: 'Creator / course funnel' }),
      expect.objectContaining({ id: 'community_waitlist', name: 'Community waitlist' }),
      expect.objectContaining({ id: 'product_launch', name: 'Product launch' }),
    ]);
  });

  it.each(listSmartLinkPageTemplates())('builds an internally consistent draft for $id', (template) => {
    const page = buildSmartLinkPageTemplate(template.id);

    expect(page.name).toEqual(expect.any(String));
    expect(page.variants).toHaveLength(1);
    const variant = page.variants[0]!;
    expect(variant).toEqual(expect.objectContaining({
      status: 'active',
      trafficWeight: 100,
    }));
    expect(variant.ctas.length).toBeGreaterThan(0);
    expect(variant.content.length).toBeGreaterThan(0);

    const ctaIds = variant.ctas.map((cta) => cta.id);
    expect(new Set(ctaIds).size).toBe(ctaIds.length);
    for (const cta of variant.ctas) {
      expect(cta.label.trim()).not.toBe('');
      expect(cta.destinationUrl).toMatch(/^https:\/\//);
      expect(smartLinkPageCtaTypeValues).toContain(cta.type);
    }

    const blockIds = variant.content.map((block) => block.id);
    expect(new Set(blockIds).size).toBe(blockIds.length);
    for (const block of variant.content) {
      expect(smartLinkPageBlockTypeValues).toContain(block.type);

      if (block.type === 'hero') {
        expect(block.title).toBe('');
      }

      if (block.type === 'text') {
        expect(block.content.trim()).not.toBe('');
      }

      // A bundled photo would load a third-party asset for every visitor of the page.
      expect(block.type).not.toBe('image');

      if (block.type === 'socialProof') {
        expect(block.items.length).toBeGreaterThan(0);
        expect(block.items.every((item) => item.text.trim().length > 0)).toBe(true);
      }

      if (block.type === 'spacer') {
        expect(smartLinkSpacerSizeValues).toContain(block.size);
      }
    }

    const referencedCtaIds = collectReferencedCtaIds(variant.content);
    expect(referencedCtaIds.length).toBeGreaterThan(0);
    expect(referencedCtaIds.every((id) => ctaIds.includes(id))).toBe(true);
    expect(ctaIds.every((id) => referencedCtaIds.includes(id))).toBe(true);
  });

  it.each(['creator_course_funnel', 'community_waitlist', 'product_launch'])('marks every link of %s as an example, and claims nothing about the business', (templateId) => {
    const [variant] = buildSmartLinkPageTemplate(templateId).variants;

    expect(variant!.ctas.every((cta) => isPlaceholderDestination(cta.destinationUrl))).toBe(true);
    expect(variant!.content.some((block) => block.type === 'socialProof')).toBe(false);
    expect(JSON.stringify(variant!.content)).not.toMatch(/AdPulse|UTM|CTA|MVP|\d,\d{3}/);
  });

  it.each([
    'https://example.com', 'https://www.example.com/offer', 'https://discord.gg/example', 'https://wa.me/15551234567', 'mailto:hello@example.com', 'tel:+15551234567',
    'https://join.slack.com/t/example/shared_invite/example', 'https://apps.apple.com/app/example/id123456789', 'https://play.google.com/store/apps/details?id=com.example.app',
  ])('recognises the default link %s of a new button', (url) => {
    expect(isPlaceholderDestination(url)).toBe(true);
  });

  it.each(['https://creator-studio.test/offer', 'https://t.me/real_course_bot', 'mailto:owner@creator-studio.test', 'tel:+442079460123'])('accepts the real link %s', (url) => {
    expect(isPlaceholderDestination(url)).toBe(false);
  });

  it('builds fresh editable IDs each time a template is used', () => {
    const first = buildSmartLinkPageTemplate('creator_course_funnel');
    const second = buildSmartLinkPageTemplate('creator_course_funnel');

    expect(first.variants[0]!.ctas[0]!.id).not.toBe(second.variants[0]!.ctas[0]!.id);
    expect(first.variants[0]!.content[0]!.id).not.toBe(second.variants[0]!.content[0]!.id);
  });

  it('rejects unknown template ids', () => {
    expect(() => buildSmartLinkPageTemplate('missing-template')).toThrow('Unknown Smart Link Page template');
  });
});
