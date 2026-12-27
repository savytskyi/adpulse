jest.mock('../../../lib/database', () => ({
  user: {
    findUnique: jest.fn().mockResolvedValue({ preferredCurrency: 'EUR' }),
  },
  smartLinkPage: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  smartLinkPageVisit: {
    create: jest.fn(),
    update: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
  },
  smartLinkPageCta: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
  },
  smartLinkPageVariant: {
    findMany: jest.fn(),
  },
  smartLinkPageCtaClick: {
    create: jest.fn(),
    findMany: jest.fn(),
  },
  smartLinkTrackingToken: {
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  smartLinkPageEvent: {
    create: jest.fn(),
    findMany: jest.fn(),
  },
  trackingProfile: {
    findFirst: jest.fn(),
  },
  telegramIntegration: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
  },
  $transaction: jest.fn(),
}));

const recordAttributionTouchMock = jest.fn();
const recordCommunityEventMock = jest.fn();

jest.mock('../../../modules/adPulse/events/eventStoreService', () => ({
  adPulseEventStoreService: {
    recordAttributionTouch: recordAttributionTouchMock,
    recordCommunityEvent: recordCommunityEventMock,
  },
}));

jest.mock('../../../lib/logger', () => ({
  logger: {
    warn: jest.fn(),
  },
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveSubscription: jest.fn().mockResolvedValue(undefined),
  assertActiveWorkspaceSubscription: jest.fn().mockResolvedValue(undefined),
}));

import prisma from '../../../lib/database';
import { Prisma } from '../../../generated/prisma/client';
import { SmartLinkPageEventsService } from '../../../modules/adPulse/smartLinks/smartLinkPageEventsService';
import { createSmartLinkVisitProof } from '../../../modules/adPulse/smartLinks/smartLinkPublicTracking';
import { SmartLinkPagesService } from '../../../modules/adPulse/smartLinks/smartLinkPagesService';
import { assertActiveWorkspaceSubscription } from '../../../modules/adPulse/workspace/subscriptionAccess';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedAssertActiveWorkspaceSubscription = assertActiveWorkspaceSubscription as jest.MockedFunction<typeof assertActiveWorkspaceSubscription>;
const originalNodeEnv = process.env.NODE_ENV;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

function mockExistingDraftPage() {
  mockedPrisma.smartLinkPage.findFirst.mockResolvedValue({
    id: 'page-1',
    revision: 0,
    userId: 'user-1',
    workspaceId: 'workspace-1',
    name: 'Launch page',
    slug: 'launch-page',
    status: 'DRAFT',
    variants: [
      {
        id: 'variant-1',
        name: 'Main',
        status: 'DRAFT',
        trafficWeight: 100,
        contentJson: [],
        ctas: [],
      },
    ],
  } as any);
}

function buildVisitProof(visitId: string) {
  return createSmartLinkVisitProof(visitId);
}

describe('SmartLinkPagesService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NODE_ENV = originalNodeEnv;
    delete process.env.AD_PULSE_SMART_LINK_ALLOWED_DESTINATION_HOSTS;
    delete process.env.AD_PULSE_SMART_LINK_ALLOW_PRIVATE_DESTINATIONS;
    delete process.env.AD_PULSE_SMART_LINK_ALLOW_UNRESTRICTED_PUBLIC_DESTINATIONS;
    delete process.env.AD_PULSE_SMART_LINK_TRACK_BOTS;
    mockedPrisma.telegramIntegration.findFirst.mockResolvedValue(null as any);
    mockedPrisma.telegramIntegration.findUnique.mockResolvedValue(null as any);
    mockedPrisma.smartLinkPageVisit.update.mockResolvedValue({} as any);
    mockedPrisma.smartLinkPageVisit.findFirst.mockResolvedValue(null as any);
    mockedPrisma.smartLinkPageCtaClick.create.mockResolvedValue({} as any);
    mockedPrisma.smartLinkPageCtaClick.findMany.mockResolvedValue([] as any);
    mockedPrisma.smartLinkPageCta.findMany.mockResolvedValue([] as any);
    mockedPrisma.smartLinkPageVariant.findMany.mockResolvedValue([] as any);
    mockedPrisma.smartLinkTrackingToken.create.mockResolvedValue({} as any);
    mockedPrisma.smartLinkTrackingToken.findMany.mockResolvedValue([] as any);
    mockedPrisma.smartLinkPageEvent.create.mockResolvedValue({} as any);
    mockedPrisma.smartLinkPageEvent.findMany.mockResolvedValue([] as any);
    mockedPrisma.trackingProfile.findFirst.mockResolvedValue(null as any);
    mockedPrisma.smartLinkTrackingToken.update.mockResolvedValue({} as any);
    mockedPrisma.smartLinkTrackingToken.updateMany.mockResolvedValue({ count: 1 } as any);
    mockedPrisma.smartLinkPageVisit.findMany.mockResolvedValue([] as any);
    mockedAssertActiveWorkspaceSubscription.mockResolvedValue(undefined);
    recordAttributionTouchMock.mockResolvedValue({ id: 'touch-1' });
    recordCommunityEventMock.mockResolvedValue({ attributionTouchId: 'touch-2' });
  });

  it('lists pages with derived active variant counts and click-through rates', async () => {
    mockedPrisma.smartLinkPage.findMany.mockResolvedValue([
      {
        id: 'page-1',
        name: 'Launch page',
        slug: 'launch-page',
        status: 'PUBLISHED',
        updatedAt: new Date('2026-04-24T12:00:00.000Z'),
        variants: [
          { id: 'variant-active', status: 'ACTIVE' },
          { id: 'variant-draft', status: 'DRAFT' },
        ],
        _count: { visits: 4, ctaClicks: 1 },
      },
      {
        id: 'page-2',
        name: 'Empty page',
        slug: 'empty-page',
        status: 'DRAFT',
        updatedAt: new Date('2026-04-23T12:00:00.000Z'),
        variants: [],
        _count: { visits: 0, ctaClicks: 0 },
      },
    ] as any);

    const service = new SmartLinkPagesService();
    const result = await service.listPages(testScope);

    expect(mockedPrisma.smartLinkPage.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'user-1', workspaceId: 'workspace-1' },
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
    }));
    expect(result).toEqual([
      expect.objectContaining({
        id: 'page-1',
        status: 'published',
        publicUrl: expect.stringContaining('/p/launch-page'),
        variantCount: 2,
        activeVariantCount: 1,
        visitCount: 4,
        ctaClickCount: 1,
        ctr: 25,
        updatedAt: '2026-04-24T12:00:00.000Z',
      }),
      expect.objectContaining({
        id: 'page-2',
        status: 'draft',
        variantCount: 0,
        activeVariantCount: 0,
        ctr: 0,
      }),
    ]);
  });

  it('archives an owned page without touching variant or CTA data', async () => {
    mockExistingDraftPage();
    mockedPrisma.smartLinkPage.updateMany.mockResolvedValue({ count: 1 });

    const service = new SmartLinkPagesService();
    await expect(service.archivePage(testScope, 'page-1', 0)).resolves.toEqual({ success: true, revision: 1 });

    expect(mockedPrisma.smartLinkPage.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'page-1', userId: 'user-1', workspaceId: 'workspace-1' },
    }));
    expect(mockedPrisma.smartLinkPage.updateMany).toHaveBeenCalledWith({
      where: { id: 'page-1', ...testScope, revision: 0 },
      data: { status: 'ARCHIVED', revision: { increment: 1 } },
    });
  });

  it('selects the weighted variant for a first public visit in A/B mode', async () => {
    mockedPrisma.smartLinkPage.findUnique.mockResolvedValue({
      id: 'page-1',
      revision: 0,
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      name: 'Launch page',
      slug: 'launch-page',
      status: 'PUBLISHED',
      trafficMode: 'AB_TEST',
      variants: [
        {
          id: 'variant-a',
          name: 'Variant A',
          status: 'ACTIVE',
          trafficWeight: 80,
          contentJson: [],
          ctas: [],
        },
        {
          id: 'variant-b',
          name: 'Variant B',
          status: 'ACTIVE',
          trafficWeight: 20,
          contentJson: [],
          ctas: [],
        },
      ],
    } as any);
    mockedPrisma.smartLinkPageVisit.create.mockResolvedValue({
      id: 'visit-1',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      createdAt: new Date('2026-04-24T12:00:00.000Z'),
    } as any);
    const randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0.95);

    const service = new SmartLinkPagesService();
    await service.renderPublicPage({
      pageSlug: 'launch-page',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      currentUrl: 'https://pages.example/p/launch-page',
    });

    expect(mockedPrisma.smartLinkPageVisit.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        variantId: 'variant-b',
        clickId: expect.stringMatching(/^apc_/),
      }),
    }));
    randomSpy.mockRestore();
  });

  it('uses the first active variant for first public visits in single-variant mode', async () => {
    mockedPrisma.smartLinkPage.findUnique.mockResolvedValue({
      id: 'page-1',
      revision: 0,
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      name: 'Launch page',
      slug: 'launch-page',
      status: 'PUBLISHED',
      trafficMode: 'SINGLE',
      variants: [
        {
          id: 'variant-a',
          name: 'Variant A',
          status: 'ACTIVE',
          trafficWeight: 1,
          contentJson: [],
          ctas: [],
        },
        {
          id: 'variant-b',
          name: 'Variant B',
          status: 'ACTIVE',
          trafficWeight: 10000,
          contentJson: [],
          ctas: [],
        },
      ],
    } as any);
    mockedPrisma.smartLinkPageVisit.create.mockResolvedValue({
      id: 'visit-1',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      createdAt: new Date('2026-04-24T12:00:00.000Z'),
    } as any);
    const randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0.99);

    const service = new SmartLinkPagesService();
    await service.renderPublicPage({
      pageSlug: 'launch-page',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      selectedVariantId: 'variant-b',
      currentUrl: 'https://pages.example/p/launch-page',
    });

    expect(mockedPrisma.smartLinkPageVisit.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        variantId: 'variant-a',
      }),
    }));
    expect(randomSpy).not.toHaveBeenCalled();
    randomSpy.mockRestore();
  });

  it('captures UTMs and referrer when rendering a public page', async () => {
    mockedPrisma.smartLinkPage.findUnique.mockResolvedValue({
      id: 'page-1',
      revision: 0,
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      name: 'Waitlist',
      slug: 'waitlist',
      status: 'PUBLISHED',
      variants: [
        {
          id: 'variant-1',
          name: 'Main',
          status: 'ACTIVE',
          trafficWeight: 100,
          contentJson: [],
          ctas: [],
        },
      ],
    } as any);
    mockedPrisma.smartLinkPageVisit.create.mockResolvedValue({
      id: 'visit-1',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      createdAt: new Date('2026-04-24T12:00:00.000Z'),
    } as any);

    const service = new SmartLinkPagesService();
    await service.renderPublicPage({
      pageSlug: 'waitlist',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      currentUrl: 'https://pages.example/p/waitlist?utm_source=instagram&utm_medium=story&utm_campaign=drop-1&utm_content=video',
      referrer: 'https://instagram.com',
    });

    expect(mockedPrisma.smartLinkPageVisit.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        utmSource: 'instagram',
        utmMedium: 'story',
        utmCampaign: 'drop-1',
        utmContent: 'video',
        referrer: 'https://instagram.com',
      }),
    }));
    expect(recordAttributionTouchMock).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'workspace-1',
      source: 'instagram',
      medium: 'story',
      campaign: 'drop-1',
      content: 'video',
      referrer: 'https://instagram.com',
    }));
    expect(mockedPrisma.smartLinkPageEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventName: 'ADPULSE_PAGE_VIEW',
        utmSource: 'instagram',
        utmCampaign: 'drop-1',
        visitorId: 'visitor-1',
      }),
    }));
  });

  it('renders bot-like public requests without recording a visit or attribution touch', async () => {
    mockedPrisma.smartLinkPage.findUnique.mockResolvedValue({
      id: 'page-1',
      revision: 0,
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      name: 'Waitlist',
      slug: 'waitlist',
      status: 'PUBLISHED',
      variants: [
        {
          id: 'variant-1',
          name: 'Main',
          status: 'ACTIVE',
          trafficWeight: 100,
          contentJson: [],
          ctas: [{ id: 'cta-1', label: 'Join', type: 'EXTERNAL_URL', openInNewTab: false }],
        },
      ],
    } as any);

    const service = new SmartLinkPagesService();
    const result = await service.renderPublicPage({
      pageSlug: 'waitlist',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      currentUrl: 'https://pages.example/p/waitlist?utm_source=google',
      userAgent: 'Mozilla/5.0 Googlebot/2.1 (+http://www.google.com/bot.html)',
    });

    expect(result.visit).toBeNull();
    expect(result.selectedVariant.ctas[0].redirectUrl).toContain('/r/page-cta/cta-1');
    expect(result.selectedVariant.ctas[0].redirectUrl).not.toContain('visitId=');
    expect(mockedPrisma.smartLinkPageVisit.findFirst).not.toHaveBeenCalled();
    expect(mockedPrisma.smartLinkPageVisit.create).not.toHaveBeenCalled();
    expect(recordAttributionTouchMock).not.toHaveBeenCalled();
  });

  it('renders untrusted public requests without recording visits or attribution touches', async () => {
    mockedPrisma.smartLinkPage.findUnique.mockResolvedValue({
      id: 'page-1',
      revision: 0,
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      name: 'Waitlist',
      slug: 'waitlist',
      status: 'PUBLISHED',
      variants: [
        {
          id: 'variant-1',
          name: 'Main',
          status: 'ACTIVE',
          trafficWeight: 100,
          contentJson: [],
          ctas: [{ id: 'cta-1', label: 'Join', type: 'EXTERNAL_URL', openInNewTab: false }],
        },
      ],
    } as any);

    const service = new SmartLinkPagesService();
    const result = await service.renderPublicPage({
      pageSlug: 'waitlist',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      currentUrl: 'https://pages.example/p/waitlist?utm_source=google',
      trackingAllowed: false,
    });

    expect(result.visit).toBeNull();
    expect(mockedPrisma.smartLinkPageVisit.create).not.toHaveBeenCalled();
    expect(recordAttributionTouchMock).not.toHaveBeenCalled();
  });

  it('requires an active owner subscription before public page tracking', async () => {
    mockedPrisma.smartLinkPage.findUnique.mockResolvedValue({
      id: 'page-1',
      revision: 0,
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      name: 'Waitlist',
      slug: 'waitlist',
      status: 'PUBLISHED',
      variants: [
        {
          id: 'variant-1',
          name: 'Main',
          status: 'ACTIVE',
          trafficWeight: 100,
          contentJson: [],
          ctas: [],
        },
      ],
    } as any);
    mockedAssertActiveWorkspaceSubscription.mockRejectedValueOnce(new Error('An active subscription is required for AdPulse'));

    const service = new SmartLinkPagesService();

    await expect(service.renderPublicPage({
      pageSlug: 'waitlist',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      currentUrl: 'https://pages.example/p/waitlist',
    })).rejects.toThrow('An active subscription is required for AdPulse');
    expect(mockedPrisma.smartLinkPageVisit.create).not.toHaveBeenCalled();
    expect(recordAttributionTouchMock).not.toHaveBeenCalled();
  });

  it('reuses an existing visit for the same browser session instead of inflating refreshes', async () => {
    mockedPrisma.smartLinkPage.findUnique.mockResolvedValue({
      id: 'page-1',
      revision: 0,
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      name: 'Waitlist',
      slug: 'waitlist',
      status: 'PUBLISHED',
      variants: [
        {
          id: 'variant-1',
          name: 'Main',
          status: 'ACTIVE',
          trafficWeight: 100,
          contentJson: [],
          ctas: [{ id: 'cta-1', label: 'Join', type: 'TELEGRAM_BOT', openInNewTab: true }],
        },
      ],
    } as any);
    mockedPrisma.smartLinkPageVisit.findFirst.mockResolvedValue({
      id: 'visit-existing',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      createdAt: new Date('2026-04-24T12:00:00.000Z'),
    } as any);

    const service = new SmartLinkPagesService();
    const result = await service.renderPublicPage({
      pageSlug: 'waitlist',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      selectedVariantId: 'variant-1',
      currentUrl: 'https://pages.example/p/waitlist',
    });

    expect(result.visit).toEqual(expect.objectContaining({ id: 'visit-existing' }));
    expect(mockedPrisma.smartLinkPageVisit.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        variantId: { in: ['variant-1'] },
        sessionId: 'session-1',
        utmCampaign: null,
        gclid: null,
      }),
    }));
    expect(mockedPrisma.smartLinkPageVisit.create).not.toHaveBeenCalled();
    expect(recordAttributionTouchMock).not.toHaveBeenCalled();
    expect(result.selectedVariant.ctas[0].redirectUrl).toContain('visit-existing');
    expect(result.selectedVariant.ctas[0].redirectUrl).toContain('visitProof=');
  });

  it('tracks CTA clicks and appends visit UTMs for external redirects', async () => {
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-1',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'EXTERNAL_URL',
      destinationUrl: 'https://example.com/offer',
      trackingEnabled: true,
      appendUtmParams: true,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);
    mockedPrisma.smartLinkPageVisit.findFirst.mockResolvedValue({
      id: 'visit-1',
      visitorId: 'visitor-1',
      utmSource: 'google',
      utmMedium: 'cpc',
      utmCampaign: 'launch',
      utmTerm: null,
      utmContent: 'headline-a',
    } as any);

    const service = new SmartLinkPagesService();
    const redirectUrl = await service.resolveRedirect('cta-1', {
      visitId: 'visit-1',
      visitProof: buildVisitProof('visit-1'),
    });

    expect(redirectUrl).toBe('https://example.com/offer?utm_source=google&utm_medium=cpc&utm_campaign=launch&utm_content=headline-a');
    expect(mockedPrisma.smartLinkPageCtaClick.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        ctaId: 'cta-1',
        visitId: 'visit-1',
        destinationUrl: 'https://example.com',
      }),
    }));
  });

  it('does not load visit attribution or track clicks when a redirect visit proof is missing', async () => {
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-1',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'EXTERNAL_URL',
      destinationUrl: 'https://example.com/offer',
      trackingEnabled: true,
      appendUtmParams: true,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);

    const service = new SmartLinkPagesService();
    const redirectUrl = await service.resolveRedirect('cta-1', { visitId: 'visit-1' });

    expect(redirectUrl).toBe('https://example.com/offer');
    expect(mockedPrisma.smartLinkPageVisit.findFirst).not.toHaveBeenCalled();
    expect(mockedPrisma.smartLinkPageCtaClick.create).not.toHaveBeenCalled();
  });

  it('requires an active owner subscription before tracking CTA redirects', async () => {
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-1',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'EXTERNAL_URL',
      destinationUrl: 'https://example.com/offer',
      trackingEnabled: true,
      appendUtmParams: false,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);
    mockedAssertActiveWorkspaceSubscription.mockRejectedValueOnce(new Error('An active subscription is required for AdPulse'));

    const service = new SmartLinkPagesService();

    await expect(service.resolveRedirect('cta-1', {
      visitId: 'visit-1',
      visitProof: buildVisitProof('visit-1'),
    })).rejects.toThrow('An active subscription is required for AdPulse');
    expect(mockedPrisma.smartLinkPageVisit.findFirst).not.toHaveBeenCalled();
    expect(mockedPrisma.smartLinkPageCtaClick.create).not.toHaveBeenCalled();
  });

  it('rejects redirects for CTAs whose variant is no longer active', async () => {
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-1',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'EXTERNAL_URL',
      destinationUrl: 'https://example.com/offer',
      trackingEnabled: true,
      appendUtmParams: false,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ARCHIVED' },
    } as any);

    const service = new SmartLinkPagesService();

    await expect(service.resolveRedirect('cta-1', { visitId: null })).rejects.toThrow('Tracked CTA not found');
    expect(mockedPrisma.smartLinkPageCtaClick.create).not.toHaveBeenCalled();
  });

  it('redirects bot-like CTA requests without recording clicks or tracking tokens', async () => {
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValueOnce({
      id: 'cta-1',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'EXTERNAL_URL',
      destinationUrl: 'https://example.com/offer',
      trackingEnabled: true,
      appendUtmParams: true,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValueOnce({
      id: 'cta-telegram',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'TELEGRAM_BOT',
      destinationUrl: 'https://t.me/your_bot',
      trackingEnabled: true,
      appendUtmParams: false,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);
    mockedPrisma.smartLinkPageVisit.findFirst.mockResolvedValue({
      id: 'visit-1',
      visitorId: 'visitor-1',
      utmSource: 'google',
      utmMedium: 'cpc',
      utmCampaign: 'launch',
      utmTerm: null,
      utmContent: null,
    } as any);

    const service = new SmartLinkPagesService();

    await expect(service.resolveRedirect('cta-1', {
      visitId: 'visit-1',
      visitProof: buildVisitProof('visit-1'),
      userAgent: 'Slackbot-LinkExpanding 1.0',
    })).resolves.toBe('https://example.com/offer?utm_source=google&utm_medium=cpc&utm_campaign=launch');
    await expect(service.resolveRedirect('cta-telegram', {
      visitId: 'visit-1',
      visitProof: buildVisitProof('visit-1'),
      userAgent: 'TelegramBot (like TwitterBot)',
    })).resolves.toBe('https://t.me/your_bot');

    expect(mockedPrisma.smartLinkPageCtaClick.create).not.toHaveBeenCalled();
    expect(mockedPrisma.smartLinkTrackingToken.create).not.toHaveBeenCalled();
  });

  it('rejects private Smart Link redirect destinations in production', async () => {
    process.env.NODE_ENV = 'production';
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-1',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'EXTERNAL_URL',
      destinationUrl: 'http://169.254.169.254/latest/meta-data',
      trackingEnabled: true,
      appendUtmParams: false,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);

    const service = new SmartLinkPagesService();

    await expect(service.resolveRedirect('cta-1', { visitId: null })).rejects.toThrow('CTA destination URL must not use a local or private host in production');
    expect(mockedPrisma.smartLinkPageCtaClick.create).not.toHaveBeenCalled();
  });

  it('enforces an optional Smart Link destination host allowlist', async () => {
    process.env.AD_PULSE_SMART_LINK_ALLOWED_DESTINATION_HOSTS = 'example.com,*.trusted.test';
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValueOnce({
      id: 'cta-1',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'EXTERNAL_URL',
      destinationUrl: 'https://evil.test/offer',
      trackingEnabled: true,
      appendUtmParams: false,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValueOnce({
      id: 'cta-2',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'EXTERNAL_URL',
      destinationUrl: 'https://go.trusted.test/offer',
      trackingEnabled: false,
      appendUtmParams: false,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);

    const service = new SmartLinkPagesService();

    await expect(service.resolveRedirect('cta-1', { visitId: null })).rejects.toThrow('CTA destination host is not allowed');
    await expect(service.resolveRedirect('cta-2', { visitId: null })).resolves.toBe('https://go.trusted.test/offer');
  });

  it('requires a Smart Link destination host allowlist in production', async () => {
    process.env.NODE_ENV = 'production';
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-1',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'EXTERNAL_URL',
      destinationUrl: 'https://example.com/offer',
      trackingEnabled: true,
      appendUtmParams: false,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);

    const service = new SmartLinkPagesService();

    await expect(service.resolveRedirect('cta-1', { visitId: null })).rejects.toThrow('CTA destination host allowlist must be configured in production');
    expect(mockedPrisma.smartLinkPageCtaClick.create).not.toHaveBeenCalled();
  });

  it('allows unrestricted public Smart Link destinations in production when explicitly enabled', async () => {
    process.env.NODE_ENV = 'production';
    process.env.AD_PULSE_SMART_LINK_ALLOW_UNRESTRICTED_PUBLIC_DESTINATIONS = 'true';
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-1',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'EXTERNAL_URL',
      destinationUrl: 'https://example.com/offer',
      trackingEnabled: false,
      appendUtmParams: false,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);

    const service = new SmartLinkPagesService();

    await expect(service.resolveRedirect('cta-1', { visitId: null })).resolves.toBe('https://example.com/offer');
  });

  it('generates a short tracking token for Telegram redirects', async () => {
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-telegram',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'TELEGRAM_BOT',
      destinationUrl: 'https://t.me/your_bot',
      trackingEnabled: true,
      appendUtmParams: false,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);
    mockedPrisma.smartLinkPageVisit.findFirst.mockResolvedValue({
      id: 'visit-1',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      utmSource: 'instagram',
      utmMedium: 'story',
      utmCampaign: 'bot-push',
      utmTerm: null,
      utmContent: null,
    } as any);

    const service = new SmartLinkPagesService();
    const redirectUrl = await service.resolveRedirect('cta-telegram', {
      visitId: 'visit-1',
      visitProof: buildVisitProof('visit-1'),
    });

    expect(redirectUrl).toMatch(/^https:\/\/t\.me\/your_bot\?start=aps_/);
    const rawToken = new URL(redirectUrl).searchParams.get('start')!;
    expect(JSON.stringify(mockedPrisma.smartLinkTrackingToken.create.mock.calls)).not.toContain(rawToken);
    expect(JSON.stringify(mockedPrisma.smartLinkPageCtaClick.create.mock.calls)).not.toContain(rawToken);
    expect(mockedPrisma.smartLinkTrackingToken.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        ctaId: 'cta-telegram',
        visitId: 'visit-1',
        token: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      }),
    }));
  });

  it('generates a source token for WhatsApp redirects without storing message text', async () => {
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-whatsapp',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'WHATSAPP',
      destinationUrl: 'https://wa.me/15551234567?text=Hi',
      trackingEnabled: true,
      appendUtmParams: true,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1', preserveQueryParams: true, appendAdpulseClickId: true },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);
    mockedPrisma.smartLinkPageVisit.findFirst.mockResolvedValue({
      id: 'visit-1',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      url: 'https://example.test/smart',
      referrer: 'https://instagram.com/',
      utmSource: 'instagram',
      utmMedium: 'story',
      utmCampaign: 'whatsapp-push',
      utmTerm: null,
      utmContent: null,
      rawParams: null,
      clickId: 'visit-click-1',
    } as any);
    mockedPrisma.smartLinkTrackingToken.findUnique.mockResolvedValue(null as any);

    const service = new SmartLinkPagesService();
    const redirectUrl = await service.resolveRedirect('cta-whatsapp', {
      visitId: 'visit-1',
      visitProof: buildVisitProof('visit-1'),
    });

    const parsedUrl = new URL(redirectUrl);
    expect(parsedUrl.hostname).toBe('wa.me');
    expect(parsedUrl.searchParams.get('text')).toMatch(/Ref: ap=aps_/);
    expect(parsedUrl.searchParams.get('utm_campaign')).toBe('whatsapp-push');
    expect(mockedPrisma.smartLinkTrackingToken.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        token: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
        ctaId: 'cta-whatsapp',
        metadata: expect.objectContaining({
          ctaType: 'whatsapp',
          destinationProvider: 'whatsapp_business',
        }),
      }),
    }));
  });

  it('rejects invalid WhatsApp destinations as bad requests', async () => {
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-whatsapp',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'WHATSAPP',
      destinationUrl: 'not a whatsapp destination',
      trackingEnabled: true,
      appendUtmParams: false,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1', preserveQueryParams: true, appendAdpulseClickId: true },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);

    const service = new SmartLinkPagesService();

    await expect(service.resolveRedirect('cta-whatsapp', { visitId: null })).rejects.toThrow('WhatsApp destination must be a phone number or valid http or https URL');
    expect(mockedPrisma.smartLinkPageCtaClick.create).not.toHaveBeenCalled();
  });

  it('rejects phone-like WhatsApp destinations without enough digits', async () => {
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-whatsapp',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'WHATSAPP',
      destinationUrl: '---()---',
      trackingEnabled: true,
      appendUtmParams: false,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1', preserveQueryParams: true, appendAdpulseClickId: true },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);

    const service = new SmartLinkPagesService();

    await expect(service.resolveRedirect('cta-whatsapp', { visitId: null })).rejects.toThrow('WhatsApp destination must be a phone number or valid http or https URL');
    expect(mockedPrisma.smartLinkPageCtaClick.create).not.toHaveBeenCalled();
  });

  it.each([
    {
      destinationUrl: 'https://m.me/adpulse.page',
      destinationProvider: 'facebook_messenger',
      tokenParam: 'ref',
    },
    {
      destinationUrl: 'https://instagram.com/adpulse',
      destinationProvider: 'instagram_messaging',
      tokenParam: 'adpulse_click_id',
    },
  ])('generates source tokens for $destinationProvider Smart Link redirects', async ({ destinationProvider, destinationUrl, tokenParam }) => {
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-meta-messaging',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'EXTERNAL_URL',
      destinationUrl,
      trackingEnabled: true,
      appendUtmParams: true,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1', preserveQueryParams: true, appendAdpulseClickId: true },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);
    mockedPrisma.smartLinkPageVisit.findFirst.mockResolvedValue({
      id: 'visit-1',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      url: 'https://example.test/smart',
      referrer: 'https://facebook.com/',
      utmSource: 'facebook',
      utmMedium: 'story',
      utmCampaign: 'dm-entry',
      utmTerm: null,
      utmContent: null,
      rawParams: null,
      clickId: 'visit-click-1',
    } as any);
    mockedPrisma.smartLinkTrackingToken.findUnique.mockResolvedValue(null as any);

    const service = new SmartLinkPagesService();
    const redirectUrl = await service.resolveRedirect('cta-meta-messaging', {
      visitId: 'visit-1',
      visitProof: buildVisitProof('visit-1'),
    });

    const parsedUrl = new URL(redirectUrl);
    expect(parsedUrl.searchParams.get(tokenParam)).toMatch(/^aps_/);
    expect(parsedUrl.searchParams.get('source_token')).toBe(parsedUrl.searchParams.get(tokenParam));
    expect(mockedPrisma.smartLinkTrackingToken.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        token: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
        ctaId: 'cta-meta-messaging',
        metadata: expect.objectContaining({
          ctaType: 'external_url',
          destinationProvider,
        }),
      }),
    }));
  });

  it('overrides Messenger ref with the source token and preserves an existing ref', async () => {
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-messenger',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'EXTERNAL_URL',
      destinationUrl: 'https://m.me/adpulse.page?ref=existing-ref',
      trackingEnabled: true,
      appendUtmParams: false,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1', preserveQueryParams: true, appendAdpulseClickId: true },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);
    mockedPrisma.smartLinkPageVisit.findFirst.mockResolvedValue({
      id: 'visit-1',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      clickId: 'visit-click-1',
    } as any);
    mockedPrisma.smartLinkTrackingToken.findUnique.mockResolvedValue(null as any);

    const service = new SmartLinkPagesService();
    const redirectUrl = await service.resolveRedirect('cta-messenger', {
      visitId: 'visit-1',
      visitProof: buildVisitProof('visit-1'),
    });

    const parsedUrl = new URL(redirectUrl);
    expect(parsedUrl.searchParams.get('ref')).toMatch(/^aps_/);
    expect(parsedUrl.searchParams.get('adpulse_original_ref')).toBe('existing-ref');
    expect(parsedUrl.searchParams.get('source_token')).toBe(parsedUrl.searchParams.get('ref'));
  });

  it('retries WhatsApp tracking token creation if a token digest collides', async () => {
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-whatsapp',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'WHATSAPP',
      destinationUrl: 'https://wa.me/15551234567?text=Hi',
      trackingEnabled: true,
      appendUtmParams: false,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1', preserveQueryParams: true, appendAdpulseClickId: true },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);
    mockedPrisma.smartLinkPageVisit.findFirst.mockResolvedValue({
      id: 'visit-1',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      clickId: 'visit-click-1',
    } as any);
    mockedPrisma.smartLinkTrackingToken.findUnique.mockResolvedValue(null as any);
    mockedPrisma.smartLinkTrackingToken.create
      .mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }))
      .mockResolvedValueOnce({} as any);

    const service = new SmartLinkPagesService();
    const redirectUrl = await service.resolveRedirect('cta-whatsapp', {
      visitId: 'visit-1',
      visitProof: buildVisitProof('visit-1'),
    });

    expect(mockedPrisma.smartLinkTrackingToken.create).toHaveBeenCalledTimes(2);
    expect(mockedPrisma.smartLinkTrackingToken.create).toHaveBeenNthCalledWith(1, expect.objectContaining({
      data: expect.objectContaining({ token: expect.stringMatching(/^sha256:[a-f0-9]{64}$/) }),
    }));
    expect(mockedPrisma.smartLinkTrackingToken.create).toHaveBeenNthCalledWith(2, expect.objectContaining({
      data: expect.objectContaining({ token: expect.stringMatching(/^sha256:[a-f0-9]{64}$/) }),
    }));
    expect(new URL(redirectUrl).searchParams.get('text')).toMatch(/Ref: ap=aps_/);
  });

  it('looks up active tokens and ignores expired or consumed ones', async () => {
    mockedPrisma.smartLinkTrackingToken.findUnique.mockResolvedValueOnce({
      token: 'aps_active',
      status: 'ACTIVE',
      expiresAt: new Date(Date.now() + 60_000),
      cta: { id: 'cta-1', type: 'TELEGRAM_BOT', destinationUrl: 'https://t.me/your_bot' },
      page: { id: 'page-1', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
      visit: null,
    } as any);
    mockedPrisma.smartLinkTrackingToken.findUnique.mockResolvedValueOnce({
      token: 'aps_expired',
      status: 'ACTIVE',
      expiresAt: new Date(Date.now() - 60_000),
      cta: { id: 'cta-1', type: 'TELEGRAM_BOT', destinationUrl: 'https://t.me/your_bot' },
      page: { id: 'page-1', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
      visit: null,
    } as any);
    mockedPrisma.smartLinkTrackingToken.findUnique.mockResolvedValueOnce({
      token: 'aps_consumed',
      status: 'CONSUMED',
      expiresAt: new Date(Date.now() + 60_000),
      cta: { id: 'cta-1', type: 'TELEGRAM_BOT', destinationUrl: 'https://t.me/your_bot' },
      page: { id: 'page-1', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
      visit: null,
    } as any);

    const service = new SmartLinkPagesService();

    await expect(service.findTrackingToken('sha256:' + 'a'.repeat(64))).resolves.toBeNull();
    expect(mockedPrisma.smartLinkTrackingToken.findUnique).not.toHaveBeenCalled();
    await expect(service.findTrackingToken('aps_active')).resolves.toEqual(expect.objectContaining({ token: 'aps_active' }));
    await expect(service.findTrackingToken('aps_expired')).resolves.toBeNull();
    await expect(service.findTrackingToken('aps_consumed')).resolves.toBeNull();
  });

  it('consumes a token and links the resulting attribution touch', async () => {
    mockedPrisma.smartLinkTrackingToken.findUnique
      .mockResolvedValueOnce({
        token: 'aps_123',
        userId: 'workspace-1',
      workspaceId: 'workspace-1',
        pageId: 'page-1',
        variantId: 'variant-1',
        ctaId: 'cta-1',
        visitId: 'visit-1',
        visitorId: 'visitor-1',
        sessionId: 'session-1',
        utmSource: 'instagram',
        utmMedium: 'story',
        utmCampaign: 'drop-1',
        utmTerm: null,
        utmContent: 'creative-a',
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() + 60_000),
        cta: { id: 'cta-1', type: 'TELEGRAM_BOT', destinationUrl: 'https://t.me/your_bot' },
        page: { id: 'page-1', workspaceId: 'workspace-1' },
        variant: { id: 'variant-1', status: 'ACTIVE' },
        visit: { referrer: 'https://instagram.com', url: '/p/waitlist?utm_source=instagram' },
      } as any)
      .mockResolvedValueOnce({ metadata: {}, status: 'ACTIVE', expiresAt: new Date(Date.now() + 60_000) } as any)
      .mockResolvedValueOnce({ token: 'aps_123', status: 'CONSUMED' } as any)
      .mockResolvedValueOnce({ metadata: { consumedEventType: 'telegram_bot_start' } } as any);

    const service = new SmartLinkPagesService();
    const result = await service.consumeTrackingToken({
      token: 'aps_123',
      eventType: 'telegram_bot_start',
      sourcePlatform: 'telegram',
      externalUserId: 'tg-user-1',
      externalSourceId: 'chat-1',
    });

    expect(result).toEqual(expect.objectContaining({
      handled: true,
      token: 'aps_123',
      ctaId: 'cta-1',
    }));
    expect(recordCommunityEventMock).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'workspace-1',
      analyticsAnonymousId: 'visitor-1',
      analyticsSessionId: 'session-1',
      telegramUserId: 'tg-user-1',
      sourcePlatform: 'telegram',
      eventType: 'telegram_bot_start',
    }));
    expect(mockedPrisma.smartLinkTrackingToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        token: 'aps_123',
        status: 'ACTIVE',
      }),
      data: expect.objectContaining({
        status: 'CONSUMED',
      }),
    }));
    expect(mockedPrisma.smartLinkTrackingToken.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { token: 'aps_123' },
      data: expect.objectContaining({
        attributionTouchId: 'touch-2',
      }),
    }));
  });

  it('rejects public tracking token events outside the CTA allowlist', async () => {
    mockedPrisma.smartLinkTrackingToken.findUnique.mockResolvedValueOnce({
      token: 'aps_123',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      ctaId: 'cta-1',
      visitId: 'visit-1',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      utmSource: 'instagram',
      utmMedium: 'story',
      utmCampaign: 'drop-1',
      utmTerm: null,
      utmContent: null,
      status: 'ACTIVE',
      expiresAt: new Date(Date.now() + 60_000),
      cta: { id: 'cta-1', type: 'TELEGRAM_BOT', destinationUrl: 'https://t.me/your_bot' },
      page: { id: 'page-1', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
      visit: null,
    } as any);

    const service = new SmartLinkPagesService();

    await expect(service.consumeTrackingToken({
      token: 'aps_123',
      eventType: 'purchase',
      sourcePlatform: 'telegram',
      externalUserId: 'tg-user-1',
    })).rejects.toThrow('Tracking token event type is not allowed');
    expect(mockedPrisma.smartLinkTrackingToken.updateMany).not.toHaveBeenCalled();
    expect(recordCommunityEventMock).not.toHaveBeenCalled();
  });

  it('rejects purchase events posted directly from the public Smart Page runtime', async () => {
    const service = new SmartLinkPageEventsService();

    await expect(service.recordPublicEvent('launch-page', {
      visitorId: 'visitor-1',
      eventName: 'ADPULSE_PURCHASE',
    }, {})).rejects.toThrow('Smart Link event cannot be recorded from the public runtime');

    expect(mockedPrisma.smartLinkPage.findUnique).not.toHaveBeenCalled();
    expect(mockedPrisma.smartLinkPageEvent.create).not.toHaveBeenCalled();
  });

  it('does not persist arbitrary public tracking metadata or raw payloads', async () => {
    mockedPrisma.smartLinkTrackingToken.findUnique
      .mockResolvedValueOnce({
        token: 'aps_123',
        userId: 'workspace-1',
      workspaceId: 'workspace-1',
        pageId: 'page-1',
        variantId: 'variant-1',
        ctaId: 'cta-1',
        visitId: 'visit-1',
        visitorId: 'visitor-1',
        sessionId: 'session-1',
        utmSource: 'instagram',
        utmMedium: 'story',
        utmCampaign: 'drop-1',
        utmTerm: null,
        utmContent: null,
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() + 60_000),
        cta: { id: 'cta-1', type: 'TELEGRAM_BOT', destinationUrl: 'https://t.me/your_bot' },
        page: { id: 'page-1', workspaceId: 'workspace-1' },
        variant: { id: 'variant-1', status: 'ACTIVE' },
        visit: null,
      } as any)
      .mockResolvedValueOnce({ metadata: {}, status: 'ACTIVE', expiresAt: new Date(Date.now() + 60_000) } as any)
      .mockResolvedValueOnce({ token: 'aps_123', status: 'CONSUMED' } as any)
      .mockResolvedValueOnce({ metadata: { consumedEventType: 'telegram_bot_start' } } as any);

    const service = new SmartLinkPagesService();
    await service.consumeTrackingToken({
      token: 'aps_123',
      eventType: 'telegram_bot_start',
      sourcePlatform: 'telegram',
      externalUserId: 'tg-user-1',
      metadata: { forged: true },
      rawPayload: { forged: true },
    } as any);

    expect(recordCommunityEventMock).toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.not.objectContaining({ forged: true }),
      rawPayload: null,
    }));
  });

  it('requires an active owner subscription before consuming public tracking tokens', async () => {
    mockedPrisma.smartLinkTrackingToken.findUnique.mockResolvedValueOnce({
      token: 'aps_123',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      ctaId: 'cta-1',
      visitId: 'visit-1',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      utmTerm: null,
      utmContent: null,
      status: 'ACTIVE',
      expiresAt: new Date(Date.now() + 60_000),
      cta: { id: 'cta-1', type: 'TELEGRAM_BOT', destinationUrl: 'https://t.me/your_bot' },
      page: { id: 'page-1', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
      visit: null,
    } as any);
    mockedAssertActiveWorkspaceSubscription.mockRejectedValueOnce(new Error('An active subscription is required for AdPulse'));

    const service = new SmartLinkPagesService();

    await expect(service.consumeTrackingToken({
      token: 'aps_123',
      eventType: 'telegram_bot_start',
      sourcePlatform: 'telegram',
      externalUserId: 'tg-user-1',
    })).rejects.toThrow('An active subscription is required for AdPulse');
    expect(mockedPrisma.smartLinkTrackingToken.updateMany).not.toHaveBeenCalled();
    expect(recordCommunityEventMock).not.toHaveBeenCalled();
  });

  it('does not record a community event when token claim loses a replay race', async () => {
    mockedPrisma.smartLinkTrackingToken.findUnique
      .mockResolvedValueOnce({
        token: 'aps_race',
        userId: 'workspace-1',
      workspaceId: 'workspace-1',
        pageId: 'page-1',
        variantId: 'variant-1',
        ctaId: 'cta-1',
        visitId: 'visit-1',
        visitorId: 'visitor-1',
        sessionId: 'session-1',
        utmSource: 'instagram',
        utmMedium: 'story',
        utmCampaign: 'drop-1',
        utmTerm: null,
        utmContent: null,
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() + 60_000),
        cta: { id: 'cta-1', type: 'TELEGRAM_BOT', destinationUrl: 'https://t.me/your_bot' },
        page: { id: 'page-1', workspaceId: 'workspace-1' },
        variant: { id: 'variant-1', status: 'ACTIVE' },
        visit: null,
      } as any)
      .mockResolvedValueOnce({ metadata: {}, status: 'ACTIVE', expiresAt: new Date(Date.now() + 60_000) } as any);
    mockedPrisma.smartLinkTrackingToken.updateMany.mockResolvedValueOnce({ count: 0 } as any);

    const service = new SmartLinkPagesService();

    await expect(service.consumeTrackingToken({
      token: 'aps_race',
      eventType: 'telegram_bot_start',
      sourcePlatform: 'telegram',
      externalUserId: 'tg-user-1',
    })).rejects.toThrow('Tracking token not found or expired');
    expect(recordCommunityEventMock).not.toHaveBeenCalled();
  });

  it('still renders the public page when attribution touch logging fails', async () => {
    mockedPrisma.smartLinkPage.findUnique.mockResolvedValue({
      id: 'page-1',
      revision: 0,
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      name: 'Launch page',
      slug: 'launch-page',
      status: 'PUBLISHED',
      variants: [
        {
          id: 'variant-a',
          name: 'Variant A',
          status: 'ACTIVE',
          trafficWeight: 100,
          contentJson: [],
          ctas: [],
        },
      ],
    } as any);
    mockedPrisma.smartLinkPageVisit.create.mockResolvedValue({
      id: 'visit-1',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      createdAt: new Date('2026-04-24T12:00:00.000Z'),
    } as any);
    recordAttributionTouchMock.mockRejectedValueOnce(new Error('touch unavailable'));

    const service = new SmartLinkPagesService();
    await expect(service.renderPublicPage({
      pageSlug: 'launch-page',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      currentUrl: 'https://pages.example/p/launch-page',
    })).resolves.toEqual(expect.objectContaining({
      page: expect.objectContaining({ id: 'page-1' }),
      visit: expect.objectContaining({ id: 'visit-1' }),
    }));
    expect(mockedPrisma.smartLinkPageVisit.update).not.toHaveBeenCalled();
  });

  it('still redirects to the destination when click tracking fails for external CTAs', async () => {
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-1',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'EXTERNAL_URL',
      destinationUrl: 'https://example.com/offer',
      trackingEnabled: true,
      appendUtmParams: true,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);
    mockedPrisma.smartLinkPageVisit.findFirst.mockResolvedValue({
      id: 'visit-1',
      visitorId: 'visitor-1',
      utmSource: 'google',
      utmMedium: 'cpc',
      utmCampaign: 'launch',
      utmTerm: null,
      utmContent: 'headline-a',
    } as any);
    mockedPrisma.smartLinkPageCtaClick.create.mockRejectedValueOnce(new Error('db unavailable'));

    const service = new SmartLinkPagesService();
    await expect(service.resolveRedirect('cta-1', {
      visitId: 'visit-1',
      visitProof: buildVisitProof('visit-1'),
    })).resolves.toBe(
      'https://example.com/offer?utm_source=google&utm_medium=cpc&utm_campaign=launch&utm_content=headline-a',
    );
  });

  it('falls back to the bare Telegram bot link when token creation fails', async () => {
    mockedPrisma.smartLinkPageCta.findUnique.mockResolvedValue({
      id: 'cta-telegram',
      userId: 'workspace-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      type: 'TELEGRAM_BOT',
      destinationUrl: 'https://t.me/your_bot',
      trackingEnabled: true,
      appendUtmParams: false,
      page: { status: 'PUBLISHED', workspaceId: 'workspace-1' },
      variant: { id: 'variant-1', status: 'ACTIVE' },
    } as any);
    mockedPrisma.smartLinkPageVisit.findFirst.mockResolvedValue({
      id: 'visit-1',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
    } as any);
    mockedPrisma.smartLinkTrackingToken.create.mockRejectedValueOnce(new Error('db unavailable'));

    const service = new SmartLinkPagesService();
    await expect(service.resolveRedirect('cta-telegram', {
      visitId: 'visit-1',
      visitProof: buildVisitProof('visit-1'),
    })).resolves.toBe('https://t.me/your_bot');
    expect(mockedPrisma.smartLinkPageCtaClick.create).not.toHaveBeenCalled();
  });

  it('creates a draft page from a template using a collision-safe public slug', async () => {
    const now = new Date('2026-04-24T12:00:00.000Z');
    mockedPrisma.smartLinkPage.findUnique
      .mockResolvedValueOnce({ id: 'existing-page' } as any)
      .mockResolvedValueOnce(null as any);
    mockedPrisma.smartLinkPage.findFirst.mockResolvedValue({
      id: 'page-created',
      userId: 'user-1',
      name: 'Creator Funnel',
      slug: 'creator-funnel-2',
      status: 'DRAFT',
      createdAt: now,
      updatedAt: now,
      variants: [
        {
          id: 'variant-created',
          userId: 'user-1',
          pageId: 'page-created',
          name: 'Main pitch',
          status: 'ACTIVE',
          trafficWeight: 100,
          contentJson: [],
          createdAt: now,
          updatedAt: now,
          ctas: [
            {
              id: 'cta-created',
              label: 'Get the guide',
              type: 'EXTERNAL_URL',
              destinationUrl: 'https://example.com/offer',
              trackingEnabled: true,
              appendUtmParams: true,
              openInNewTab: true,
              createdAt: now,
              updatedAt: now,
            },
          ],
        },
      ],
    } as any);
    const tx = {
      smartLinkPage: {
        create: jest.fn().mockResolvedValue({ id: 'page-created' }),
        findFirst: mockedPrisma.smartLinkPage.findFirst,
      },
      smartLinkPageVariant: {
        create: jest.fn().mockResolvedValue({}),
      },
      smartLinkPageCta: {
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
    };
    mockedPrisma.$transaction.mockImplementationOnce(async (callback: any) => callback(tx));

    const service = new SmartLinkPagesService();
    const result = await service.createPage(testScope, {
      templateId: 'creator_course_funnel',
      name: 'Creator Funnel',
    });

    expect(tx.smartLinkPage.create).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        name: 'Creator Funnel',
        slug: 'creator-funnel-2',
        status: 'DRAFT',
      },
    });
    expect(tx.smartLinkPageVariant.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user-1',
        pageId: 'page-created',
        name: 'Main pitch',
        status: 'ACTIVE',
        trafficWeight: 100,
        contentJson: expect.arrayContaining([
          expect.objectContaining({ type: 'hero' }),
          expect.objectContaining({ type: 'buttonGroup' }),
        ]),
      }),
    });
    expect(tx.smartLinkPageCta.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          userId: 'user-1',
          pageId: 'page-created',
          label: 'Get the guide',
          type: 'EXTERNAL_URL',
          destinationUrl: 'https://example.com/offer',
        }),
        expect.objectContaining({
          label: 'Start the bot',
          type: 'TELEGRAM_BOT',
          destinationUrl: 'https://t.me/your_bot',
        }),
      ]),
    });
    expect(result).toEqual(expect.objectContaining({
      id: 'page-created',
      slug: 'creator-funnel-2',
      status: 'draft',
      publicUrl: null,
    }));
  });

  it('duplicates page content while remapping CTA references to the copied CTAs', async () => {
    const now = new Date('2026-04-24T12:00:00.000Z');
    const originalPage = {
      id: 'page-1',
      revision: 0,
      userId: 'user-1',
      name: 'Launch page',
      slug: 'launch-page',
      status: 'PUBLISHED',
      createdAt: now,
      updatedAt: now,
      variants: [
        {
          id: 'variant-1',
          userId: 'user-1',
          pageId: 'page-1',
          name: 'Main',
          status: 'ACTIVE',
          trafficWeight: 100,
          createdAt: now,
          updatedAt: now,
          contentJson: [
            {
              id: 'hero-1',
              type: 'hero',
              title: 'Join before launch',
              primaryCtaId: 'cta-primary',
              secondaryCtaId: 'cta-secondary',
            },
            {
              id: 'buttons-1',
              type: 'buttonGroup',
              ctaIds: ['cta-primary', 'cta-secondary'],
            },
          ],
          ctas: [
            {
              id: 'cta-primary',
              label: 'Primary',
              type: 'EXTERNAL_URL',
              destinationUrl: 'https://example.com/primary',
              trackingEnabled: true,
              appendUtmParams: true,
              openInNewTab: true,
              createdAt: now,
              updatedAt: now,
            },
            {
              id: 'cta-secondary',
              label: 'Secondary',
              type: 'TELEGRAM_BOT',
              destinationUrl: 'https://t.me/your_bot',
              trackingEnabled: true,
              appendUtmParams: false,
              openInNewTab: true,
              createdAt: now,
              updatedAt: now,
            },
          ],
        },
      ],
    };
    mockedPrisma.smartLinkPage.findFirst
      .mockResolvedValueOnce(originalPage as any)
      .mockResolvedValueOnce({
        id: 'page-copy',
        userId: 'user-1',
        name: 'Launch page copy',
        slug: 'launch-page-copy',
        status: 'DRAFT',
        createdAt: now,
        updatedAt: now,
        variants: [],
      } as any);
    mockedPrisma.smartLinkPage.findUnique.mockResolvedValueOnce(null as any);
    const tx = {
      smartLinkPage: {
        create: jest.fn().mockResolvedValue({ id: 'page-copy' }),
        findFirst: mockedPrisma.smartLinkPage.findFirst,
      },
      smartLinkPageVariant: {
        create: jest.fn().mockResolvedValue({}),
      },
      smartLinkPageCta: {
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
    };
    mockedPrisma.$transaction.mockImplementationOnce(async (callback: any) => callback(tx));

    const service = new SmartLinkPagesService();
    const result = await service.duplicatePage(testScope, 'page-1');

    const copiedCtas = tx.smartLinkPageCta.createMany.mock.calls[0][0].data;
    const copiedPrimary = copiedCtas.find((cta: any) => cta.label === 'Primary');
    const copiedSecondary = copiedCtas.find((cta: any) => cta.label === 'Secondary');
    const copiedContent = tx.smartLinkPageVariant.create.mock.calls[0][0].data.contentJson;
    const copiedHero = copiedContent.find((block: any) => block.type === 'hero');
    const copiedButtonGroup = copiedContent.find((block: any) => block.type === 'buttonGroup');

    expect(tx.smartLinkPage.create).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        name: 'Launch page copy',
        slug: 'launch-page-copy',
        status: 'DRAFT',
      },
    });
    expect(copiedPrimary.id).not.toBe('cta-primary');
    expect(copiedSecondary.id).not.toBe('cta-secondary');
    expect(copiedHero).toEqual(expect.objectContaining({
      primaryCtaId: copiedPrimary.id,
      secondaryCtaId: copiedSecondary.id,
    }));
    expect(copiedButtonGroup.ctaIds).toEqual([copiedPrimary.id, copiedSecondary.id]);
    expect(result).toEqual(expect.objectContaining({
      id: 'page-copy',
      slug: 'launch-page-copy',
      status: 'draft',
    }));
  });

  it('archives variants omitted from a save payload so stale CTAs cannot remain active', async () => {
    const now = new Date('2026-04-24T12:00:00.000Z');
    const existingPage = {
      id: 'page-1',
      revision: 0,
      userId: 'user-1',
      name: 'Launch page',
      slug: 'launch-page',
      status: 'DRAFT',
      createdAt: now,
      updatedAt: now,
      variants: [
        {
          id: 'variant-keep',
          userId: 'user-1',
          pageId: 'page-1',
          name: 'Main',
          status: 'DRAFT',
          trafficWeight: 100,
          contentJson: [],
          createdAt: now,
          updatedAt: now,
          ctas: [{
            id: 'cta-keep',
            label: 'Continue',
            type: 'EXTERNAL_URL',
            destinationUrl: 'https://example.com',
            trackingEnabled: true,
            appendUtmParams: true,
            openInNewTab: true,
            createdAt: now,
            updatedAt: now,
          }],
        },
        {
          id: 'variant-old',
          userId: 'user-1',
          pageId: 'page-1',
          name: 'Old promo',
          status: 'ACTIVE',
          trafficWeight: 100,
          contentJson: [],
          createdAt: now,
          updatedAt: now,
          ctas: [],
        },
      ],
    };
    mockedPrisma.smartLinkPage.findFirst
      .mockResolvedValueOnce(existingPage as any)
      .mockResolvedValueOnce({ ...existingPage, variants: [existingPage.variants[0]] } as any);
    const tx = {
      smartLinkPage: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), findFirst: mockedPrisma.smartLinkPage.findFirst },
      smartLinkPageVariant: { updateMany: jest.fn(), update: jest.fn(), create: jest.fn() },
      smartLinkPageCta: { updateMany: jest.fn(), update: jest.fn(), create: jest.fn() },
    };
    mockedPrisma.$transaction.mockImplementationOnce(async (callback: any) => callback(tx));

    const service = new SmartLinkPagesService();
    await service.savePage(testScope, 'page-1', { revision: 0,
      variants: [
        {
          id: 'variant-keep',
          name: 'Main',
          status: 'draft',
          trafficWeight: 100,
          ctas: [{
            id: 'cta-keep',
            label: 'Continue',
            type: 'external_url',
            destinationUrl: 'https://example.com',
            trackingEnabled: true,
            appendUtmParams: true,
            openInNewTab: true,
          }],
          content: [],
        },
      ],
    });

    expect(tx.smartLinkPageVariant.updateMany).toHaveBeenCalledWith({
      where: {
        pageId: 'page-1',
        workspaceId: 'workspace-1',
        id: { notIn: ['variant-keep'] },
        retiredAt: null,
      },
      data: { status: 'ARCHIVED', retiredAt: expect.any(Date) },
    });
  });

  it('rejects publishing a page when every submitted variant is inactive', async () => {
    mockExistingDraftPage();

    const service = new SmartLinkPagesService();
    await expect(service.savePage(testScope, 'page-1', { revision: 0,
      status: 'published',
      variants: [
        {
          id: 'variant-1',
          name: 'Main',
          status: 'draft',
          trafficWeight: 100,
          ctas: [],
          content: [],
        },
      ],
    })).rejects.toThrow('Publish at least one active variant before publishing the page');
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses to publish example links of an active variant, but keeps them in a draft', async () => {
    const service = new SmartLinkPagesService();
    const variant = {
      id: 'variant-1',
      name: 'Main',
      trafficWeight: 100,
      ctas: [{ id: 'cta-1', label: 'Start the bot', type: 'telegram_bot' as const, destinationUrl: 'https://t.me/your_bot' }],
      content: [],
    };

    mockExistingDraftPage();
    await expect(service.savePage(testScope, 'page-1', { revision: 0, status: 'published', variants: [{ ...variant, status: 'active' }] }))
      .rejects.toThrow('Replace the example link of "Start the bot" before publishing the page');
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();

    mockExistingDraftPage();
    mockedPrisma.$transaction.mockRejectedValueOnce(new Error('reached the save'));
    await expect(service.savePage(testScope, 'page-1', { revision: 0, status: 'draft', variants: [{ ...variant, status: 'active' }] })).rejects.toThrow('reached the save');
  });

  it('rejects duplicate CTA ids across variants before persisting changes', async () => {
    mockExistingDraftPage();

    const service = new SmartLinkPagesService();
    await expect(service.savePage(testScope, 'page-1', { revision: 0,
      variants: [
        {
          id: 'variant-a',
          name: 'A',
          status: 'active',
          trafficWeight: 50,
          ctas: [{
            id: 'cta-shared',
            label: 'Primary',
            type: 'external_url',
            destinationUrl: 'https://example.com/a',
          }],
          content: [],
        },
        {
          id: 'variant-b',
          name: 'B',
          status: 'active',
          trafficWeight: 50,
          ctas: [{
            id: 'cta-shared',
            label: 'Secondary',
            type: 'external_url',
            destinationUrl: 'https://example.com/b',
          }],
          content: [],
        },
      ],
    })).rejects.toThrow('CTA ids must be unique inside a page');
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects submitted variant ids that already belong to another Smart Link Page', async () => {
    mockExistingDraftPage();
    mockedPrisma.smartLinkPageVariant.findMany.mockResolvedValueOnce([{ id: 'variant-other-page' }] as any);

    const service = new SmartLinkPagesService();
    await expect(service.savePage(testScope, 'page-1', { revision: 0,
      variants: [
        {
          id: 'variant-other-page',
          name: 'Borrowed variant',
          status: 'draft',
          trafficWeight: 100,
          ctas: [],
          content: [],
        },
      ],
    })).rejects.toThrow('Variant id does not belong to this Smart Link Page');

    expect(mockedPrisma.smartLinkPageVariant.findMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', id: { in: ['variant-other-page'] } },
      select: { id: true },
    });
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects submitted CTA ids that already belong to another Smart Link Page', async () => {
    mockExistingDraftPage();
    mockedPrisma.smartLinkPageCta.findMany.mockResolvedValueOnce([{ id: 'cta-other-page' }] as any);

    const service = new SmartLinkPagesService();
    await expect(service.savePage(testScope, 'page-1', { revision: 0,
      variants: [
        {
          id: 'variant-1',
          name: 'Main',
          status: 'draft',
          trafficWeight: 100,
          ctas: [{
            id: 'cta-other-page',
            label: 'Borrowed CTA',
            type: 'external_url',
            destinationUrl: 'https://example.com',
          }],
          content: [],
        },
      ],
    })).rejects.toThrow('CTA id does not belong to this Smart Link Page');

    expect(mockedPrisma.smartLinkPageCta.findMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', id: { in: ['cta-other-page'] } },
      select: { id: true },
    });
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects existing CTA ids nested under a different variant', async () => {
    const now = new Date('2026-04-24T12:00:00.000Z');
    mockedPrisma.smartLinkPage.findFirst.mockResolvedValue({
      id: 'page-1',
      revision: 0,
      userId: 'user-1',
      name: 'Launch page',
      slug: 'launch-page',
      status: 'DRAFT',
      variants: [
        {
          id: 'variant-a',
          name: 'A',
          status: 'DRAFT',
          trafficWeight: 100,
          contentJson: [],
          createdAt: now,
          updatedAt: now,
          ctas: [{
            id: 'cta-a',
            variantId: 'variant-a',
            label: 'Continue',
            type: 'EXTERNAL_URL',
            destinationUrl: 'https://example.com',
            trackingEnabled: true,
            appendUtmParams: true,
            openInNewTab: true,
            createdAt: now,
            updatedAt: now,
          }],
        },
        {
          id: 'variant-b',
          name: 'B',
          status: 'DRAFT',
          trafficWeight: 100,
          contentJson: [],
          createdAt: now,
          updatedAt: now,
          ctas: [],
        },
      ],
    } as any);

    const service = new SmartLinkPagesService();
    await expect(service.savePage(testScope, 'page-1', { revision: 0,
      variants: [
        {
          id: 'variant-b',
          name: 'B',
          status: 'draft',
          trafficWeight: 100,
          ctas: [{
            id: 'cta-a',
            label: 'Moved CTA',
            type: 'external_url',
            destinationUrl: 'https://example.com',
          }],
          content: [],
        },
      ],
    })).rejects.toThrow('CTA id does not belong to this Smart Link Page variant');

    expect(mockedPrisma.smartLinkPageCta.findMany).not.toHaveBeenCalled();
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects Telegram CTAs that do not target a Telegram bot URL', async () => {
    mockExistingDraftPage();

    const service = new SmartLinkPagesService();
    await expect(service.savePage(testScope, 'page-1', { revision: 0,
      variants: [
        {
          id: 'variant-1',
          name: 'Main',
          status: 'active',
          trafficWeight: 100,
          ctas: [{
            id: 'cta-telegram',
            label: 'Start bot',
            type: 'telegram_bot',
            destinationUrl: 'https://example.com/not-a-bot',
          }],
          content: [],
        },
      ],
    })).rejects.toThrow('Telegram destination must point to t.me');
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects Smart Link image URLs that target private hosts in production', async () => {
    process.env.NODE_ENV = 'production';
    mockExistingDraftPage();

    const service = new SmartLinkPagesService();
    await expect(service.savePage(testScope, 'page-1', { revision: 0,
      variants: [
        {
          id: 'variant-1',
          name: 'Main',
          status: 'draft',
          trafficWeight: 100,
          ctas: [],
          content: [
            {
              id: 'image-1',
              type: 'image',
              url: 'http://169.254.169.254/latest/meta-data',
              alt: 'Preview',
            },
          ],
        },
      ],
    })).rejects.toThrow('Block 1: Image URL must not use a local or private host in production');
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('applies the Smart Link destination host allowlist to image URLs', async () => {
    process.env.AD_PULSE_SMART_LINK_ALLOWED_DESTINATION_HOSTS = 'assets.trusted.test';
    mockExistingDraftPage();

    const service = new SmartLinkPagesService();
    await expect(service.savePage(testScope, 'page-1', { revision: 0,
      variants: [
        {
          id: 'variant-1',
          name: 'Main',
          status: 'draft',
          trafficWeight: 100,
          ctas: [],
          content: [
            {
              id: 'image-1',
              type: 'image',
              url: 'https://evil.test/hero.png',
              alt: 'Preview',
            },
          ],
        },
      ],
    })).rejects.toThrow('Block 1: Image host is not allowed');
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects saves that contain incomplete blocks instead of silently dropping them', async () => {
    mockedPrisma.smartLinkPage.findFirst.mockResolvedValue({
      id: 'page-1',
      revision: 0,
      userId: 'user-1',
      name: 'Launch page',
      slug: 'launch-page',
      status: 'DRAFT',
      variants: [
        {
          id: 'variant-1',
          name: 'Main',
          status: 'DRAFT',
          trafficWeight: 100,
          contentJson: [],
          ctas: [
            {
              id: 'cta-1',
              label: 'Continue',
              type: 'EXTERNAL_URL',
              destinationUrl: 'https://example.com',
              trackingEnabled: true,
              appendUtmParams: true,
              openInNewTab: true,
            },
          ],
        },
      ],
    } as any);

    const service = new SmartLinkPagesService();
    await expect(service.savePage(testScope, 'page-1', { revision: 0,
      status: 'published',
      variants: [
        {
          id: 'variant-1',
          name: 'Main',
          status: 'active',
          trafficWeight: 100,
          ctas: [
            {
              id: 'cta-1',
              label: 'Continue',
              type: 'external_url',
              destinationUrl: 'https://example.com',
              trackingEnabled: true,
              appendUtmParams: true,
              openInNewTab: true,
            },
          ],
          content: [
            {
              id: 'block-1',
              type: 'hero',
              title: '',
            },
          ],
        },
      ],
    })).rejects.toThrow('Block 1: Hero title is required');
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
  });
});
