jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    $queryRaw: jest.fn(),
    smartLinkPage: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
    },
    smartLinkPageEvent: {
      create: jest.fn(),
      findMany: jest.fn(),
    },
    smartLinkPageExperiment: {
      findFirst: jest.fn(),
    },
    smartLinkPageVisit: {
      findFirst: jest.fn(),
    },
  },
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveSubscription: jest.fn().mockResolvedValue(undefined),
  assertActiveWorkspaceSubscription: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../../lib/logger', () => ({
  logger: {
    warn: jest.fn(),
  },
}));

import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import {
  inferSmartLinkDevice,
  safeRecordSmartLinkPageEvent,
  SmartLinkPageEventsService,
} from '../../../modules/adPulse/smartLinks/smartLinkPageEventsService';
import { createSmartLinkVisitProof } from '../../../modules/adPulse/smartLinks/smartLinkPublicTracking';
import { assertActiveWorkspaceSubscription } from '../../../modules/adPulse/workspace/subscriptionAccess';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedAssertActiveWorkspaceSubscription = assertActiveWorkspaceSubscription as jest.MockedFunction<typeof assertActiveWorkspaceSubscription>;
const mockedLoggerWarn = logger.warn as jest.MockedFunction<typeof logger.warn>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

const originalTrackBotsFlag = process.env.AD_PULSE_SMART_LINK_TRACK_BOTS;

function restoreTrackBotsFlag() {
  if (originalTrackBotsFlag === undefined) {
    delete process.env.AD_PULSE_SMART_LINK_TRACK_BOTS;
    return;
  }

  process.env.AD_PULSE_SMART_LINK_TRACK_BOTS = originalTrackBotsFlag;
}

function publishedPage(overrides: Record<string, unknown> = {}) {
  return {
    id: 'page-1',
    userId: 'user-1',
    workspaceId: 'workspace-1',
    status: 'PUBLISHED',
    variants: [{ id: 'variant-a' }, { id: 'variant-b' }],
    ...overrides,
  };
}

function verifiedVisit(overrides: Record<string, unknown> = {}) {
  return {
    id: 'visit-1',
    pageId: 'page-1',
    variantId: 'variant-a',
    sessionId: 'visit-session',
    clickId: 'visit-click',
    utmSource: 'newsletter',
    utmMedium: 'email',
    utmCampaign: 'launch',
    utmTerm: null,
    utmContent: 'button-a',
    gclid: null,
    fbclid: null,
    ttclid: null,
    liFatId: null,
    msclkid: null,
    referrer: 'https://mail.example.com',
    ...overrides,
  };
}

function buildEvent(overrides: Record<string, unknown>) {
  return {
    id: `event-${Math.random().toString(36).slice(2)}`,
    projectId: 'user-1',
    workspaceId: 'workspace-1',
    pageId: 'page-1',
    variantId: null,
    visitId: null,
    visitorId: 'visitor-1',
    sessionId: null,
    clickId: null,
    eventName: 'ADPULSE_PAGE_VIEW',
    utmSource: null,
    utmCampaign: null,
    device: null,
    country: null,
    metadata: null,
    createdAt: new Date('2026-04-27T10:00:00.000Z'),
    ...overrides,
  } as any;
}

describe('SmartLinkPageEventsService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    restoreTrackBotsFlag();
    mockedAssertActiveWorkspaceSubscription.mockResolvedValue(undefined);
    mockedPrisma.smartLinkPageEvent.create.mockResolvedValue({ id: 'event-1' } as any);
    mockedPrisma.smartLinkPageEvent.findMany.mockResolvedValue([] as any);
    mockedPrisma.$queryRaw.mockResolvedValue([]);
    mockedPrisma.smartLinkPage.findUnique.mockResolvedValue(publishedPage() as any);
    mockedPrisma.smartLinkPage.findFirst.mockResolvedValue({
      id: 'page-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      name: 'Launch page',
      trafficMode: 'SINGLE',
      updatedAt: new Date('2026-04-27T10:00:00.000Z'),
      variants: [],
    } as any);
    mockedPrisma.smartLinkPageVisit.findFirst.mockResolvedValue(null as any);
    mockedPrisma.smartLinkPageExperiment.findFirst.mockResolvedValue(null as any);
  });

  afterEach(() => {
    restoreTrackBotsFlag();
  });

  it('infers a useful device bucket from public user agents', () => {
    expect(inferSmartLinkDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe('mobile');
    expect(inferSmartLinkDevice('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)')).toBe('tablet');
    expect(inferSmartLinkDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe('desktop');
    expect(inferSmartLinkDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36')).toBe('mobile');
    expect(inferSmartLinkDevice('Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Safari/537.36')).toBe('tablet');
    expect(inferSmartLinkDevice('Mozilla/5.0 (Windows Phone 10.0; Android 6.0.1)')).toBe('mobile');
    expect(inferSmartLinkDevice('Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)')).toBe('desktop');
    expect(inferSmartLinkDevice('curl/8.6.0')).toBeNull();
    expect(inferSmartLinkDevice('   ')).toBeNull();
  });

  it('does not persist server-side events without a usable visitor id', async () => {
    const service = new SmartLinkPageEventsService();

    await expect(service.recordPageEvent({
      projectId: 'user-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      visitorId: '   ',
      eventName: 'ADPULSE_PAGE_VIEW',
    })).resolves.toBeNull();

    expect(mockedPrisma.smartLinkPageEvent.create).not.toHaveBeenCalled();
  });

  it('records allowed public events with sanitized visitor context and verified visit attribution', async () => {
    mockedPrisma.smartLinkPageVisit.findFirst.mockResolvedValue(verifiedVisit() as any);
    const service = new SmartLinkPageEventsService();

    await expect(service.recordPublicEvent('launch-page', {
      visitorId: ' visitor-1 ',
      sessionId: ' session-1 ',
      clickId: ' click-1 ',
      variantId: 'variant-a',
      visitId: 'visit-1',
      visitProof: createSmartLinkVisitProof('visit-1'),
      eventName: 'ADPULSE_CTA_CLICK',
      currentUrl: 'https://pages.example.com/p/launch-page?utm_source=forged&utm_medium=cpc&utm_campaign=inflated&gclid=gclid-1',
      referrer: ' https://google.com/search ',
      providerDispatchStatus: { meta: 'dispatched', empty: 'synthetic-response' },
      metadata: {
        ctaId: 'cta-1',
        ctaLabel: 'synthetic-label',
        nested: { step: 'hero' },
        values: ['first', undefined, false],
        dropped: undefined,
      },
    }, {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
      ipAddress: '203.0.113.10',
    })).resolves.toEqual({ handled: true });

    expect(mockedAssertActiveWorkspaceSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'user-1' });
    expect(mockedPrisma.smartLinkPageEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        projectId: 'user-1',
        workspaceId: 'workspace-1',
        pageId: 'page-1',
        variantId: 'variant-a',
        visitId: 'visit-1',
        visitorId: 'visitor-1',
        sessionId: 'visit-session',
        clickId: 'visit-click',
        eventName: 'ADPULSE_CTA_CLICK',
        providerDispatchStatus: { meta: 'dispatched' },
        utmSource: 'newsletter',
        utmMedium: 'email',
        utmCampaign: 'launch',
        utmContent: 'button-a',
        referrer: 'https://mail.example.com',
        device: 'mobile',
        metadata: { ctaId: 'cta-1' },
      }),
    });
  });

  it('uses verified visit attribution and visit-owned variant context', async () => {
    mockedPrisma.smartLinkPage.findUnique.mockResolvedValue(publishedPage({ variants: [{ id: 'variant-a' }] }) as any);
    mockedPrisma.smartLinkPageVisit.findFirst.mockResolvedValue(verifiedVisit({
      variantId: 'archived-variant',
      sessionId: 'visit-session',
      clickId: 'visit-click',
    }) as any);

    const service = new SmartLinkPageEventsService();
    await service.recordPublicEvent('launch-page', {
      visitorId: 'visitor-1',
      sessionId: 'spoofed-session',
      clickId: 'spoofed-click',
      variantId: 'variant-a',
      visitId: 'visit-1',
      visitProof: createSmartLinkVisitProof('visit-1'),
      eventName: 'ADPULSE_LEAD',
      currentUrl: 'https://pages.example.com/p/launch-page?utm_source=ignored',
    }, {});

    expect(mockedPrisma.smartLinkPageVisit.findFirst).toHaveBeenCalledWith({
      where: { id: 'visit-1', workspaceId: 'workspace-1', pageId: 'page-1' },
    });
    expect(mockedPrisma.smartLinkPageEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        variantId: 'archived-variant',
        visitId: 'visit-1',
        sessionId: 'visit-session',
        clickId: 'visit-click',
        utmSource: 'newsletter',
        utmMedium: 'email',
        utmCampaign: 'launch',
        utmContent: 'button-a',
        referrer: 'https://mail.example.com',
      }),
    });
  });

  it('rejects public events with invalid visit proofs before trusting visit context', async () => {
    const service = new SmartLinkPageEventsService();

    await expect(service.recordPublicEvent('launch-page', {
      visitorId: 'visitor-1',
      visitId: 'visit-1',
      visitProof: 'bad-proof',
      eventName: 'ADPULSE_LEAD',
    }, {})).rejects.toThrow('Invalid Smart Link visit proof');

    expect(mockedPrisma.smartLinkPageVisit.findFirst).not.toHaveBeenCalled();
    expect(mockedPrisma.smartLinkPageEvent.create).not.toHaveBeenCalled();
  });

  it('requires verified visit context for all public events', async () => {
    const service = new SmartLinkPageEventsService();

    await expect(service.recordPublicEvent('launch-page', {
      visitorId: 'visitor-1',
      eventName: 'ADPULSE_CTA_CLICK',
      currentUrl: 'https://pages.example.com/p/launch-page?utm_source=forged&utm_campaign=inflated',
    }, {})).rejects.toThrow('A verified Smart Link visit is required for this event');

    await expect(service.recordPublicEvent('launch-page', {
      visitorId: 'visitor-1',
      eventName: 'ADPULSE_FORM_SUBMIT',
      currentUrl: 'https://pages.example.com/p/launch-page?utm_source=forged',
    }, {})).rejects.toThrow('A verified Smart Link visit is required for this event');

    expect(mockedPrisma.smartLinkPageEvent.create).not.toHaveBeenCalled();
  });

  it('rejects event names that are valid internally but not public-runtime recordable', async () => {
    const service = new SmartLinkPageEventsService();

    await expect(service.recordPublicEvent('launch-page', {
      visitorId: 'visitor-1',
      eventName: 'ADPULSE_PAGE_VIEW',
    }, {})).rejects.toThrow('Smart Link event cannot be recorded from the public runtime');

    expect(mockedAssertActiveWorkspaceSubscription).not.toHaveBeenCalled();
    expect(mockedPrisma.smartLinkPageEvent.create).not.toHaveBeenCalled();
  });

  it('rejects events for inactive variants supplied by the public runtime', async () => {
    mockedPrisma.smartLinkPage.findUnique.mockResolvedValue(publishedPage({ variants: [{ id: 'variant-a' }] }) as any);
    mockedPrisma.smartLinkPageVisit.findFirst.mockResolvedValue(verifiedVisit({ variantId: null }) as any);

    const service = new SmartLinkPageEventsService();
    await expect(service.recordPublicEvent('launch-page', {
      visitorId: 'visitor-1',
      visitId: 'visit-1',
      visitProof: createSmartLinkVisitProof('visit-1'),
      variantId: 'archived-variant',
      eventName: 'ADPULSE_REDIRECT',
    }, {})).rejects.toThrow('variantId is not active for this Smart Link Page');

    expect(mockedPrisma.smartLinkPageEvent.create).not.toHaveBeenCalled();
  });

  it('skips public event persistence when privacy gating or bot filtering blocks tracking', async () => {
    const service = new SmartLinkPageEventsService();

    await expect(service.recordPublicEvent('launch-page', {
      visitorId: 'visitor-1',
      eventName: 'ADPULSE_CTA_CLICK',
    }, { trackingAllowed: false })).resolves.toEqual({ handled: false });

    await expect(service.recordPublicEvent('launch-page', {
      visitorId: 'visitor-2',
      eventName: 'ADPULSE_CTA_CLICK',
    }, { userAgent: 'Slackbot-LinkExpanding 1.0' })).resolves.toEqual({ handled: false });

    expect(mockedPrisma.smartLinkPageEvent.create).not.toHaveBeenCalled();
  });

  it('lists page events only after subscription and ownership checks', async () => {
    mockedPrisma.smartLinkPageEvent.findMany.mockResolvedValue([
      buildEvent({
        id: 'event-1',
        eventName: 'ADPULSE_CTA_CLICK',
        visitorId: 'visitor-1',
        sessionId: 'session-1',
        variantId: 'variant-a',
        utmSource: 'google',
        utmCampaign: 'launch',
        device: 'mobile',
        country: 'IE',
        metadata: { ctaLabel: 'Join' },
      }),
      buildEvent({
        id: 'event-2',
        eventName: 'ADPULSE_LEAD',
        metadata: ['not', 'an', 'object'],
      }),
    ] as any);

    const service = new SmartLinkPageEventsService();
    const result = await service.listPageEvents(testScope, 'page-1');

    expect(mockedAssertActiveWorkspaceSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'user-1' });
    expect(mockedPrisma.smartLinkPage.findFirst).toHaveBeenCalledWith({
      where: { id: 'page-1', userId: 'user-1', workspaceId: 'workspace-1' },
      select: { id: true, name: true, trafficMode: true, updatedAt: true },
    });
    expect(mockedPrisma.smartLinkPageEvent.findMany).toHaveBeenCalledWith({
      where: { pageId: 'page-1', projectId: 'user-1', workspaceId: 'workspace-1' },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    expect(result).toEqual([
      expect.objectContaining({
        id: 'event-1',
        eventName: 'ADPULSE_CTA_CLICK',
        metadata: { ctaLabel: 'Join' },
        createdAt: '2026-04-27T10:00:00.000Z',
      }),
      expect.objectContaining({
        id: 'event-2',
        eventName: 'ADPULSE_LEAD',
        metadata: null,
      }),
    ]);
  });

  it('returns running experiment details or an AB-test fallback from the owned page', async () => {
    mockedPrisma.smartLinkPage.findFirst
      .mockResolvedValueOnce({
        id: 'page-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        name: 'Launch page',
        trafficMode: 'AB_TEST',
        updatedAt: new Date('2026-04-20T09:00:00.000Z'),
      } as any)
      .mockResolvedValueOnce({
        id: 'page-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        name: 'Launch page',
        trafficMode: 'AB_TEST',
        updatedAt: new Date('2026-04-20T09:00:00.000Z'),
      } as any)
      .mockResolvedValueOnce({
        id: 'page-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        name: 'Launch page',
        trafficMode: 'SINGLE',
        updatedAt: new Date('2026-04-20T09:00:00.000Z'),
      } as any);
    mockedPrisma.smartLinkPageExperiment.findFirst
      .mockResolvedValueOnce({
        id: 'experiment-1',
        pageId: 'page-1',
        name: 'CTA test',
        status: 'RUNNING',
        primaryGoal: 'LEAD',
        startedAt: new Date('2026-04-21T10:00:00.000Z'),
        endedAt: null,
      } as any)
      .mockResolvedValueOnce(null as any)
      .mockResolvedValueOnce(null as any);

    const service = new SmartLinkPageEventsService();

    await expect(service.getCurrentExperiment(testScope, 'page-1')).resolves.toEqual({
      id: 'experiment-1',
      pageId: 'page-1',
      name: 'CTA test',
      status: 'RUNNING',
      primaryGoal: 'LEAD',
      startedAt: '2026-04-21T10:00:00.000Z',
      endedAt: null,
    });
    await expect(service.getCurrentExperiment(testScope, 'page-1')).resolves.toEqual({
      id: null,
      pageId: 'page-1',
      name: 'Launch page A/B test',
      status: 'RUNNING',
      primaryGoal: 'CTA_CLICK',
      startedAt: '2026-04-20T09:00:00.000Z',
      endedAt: null,
    });
    await expect(service.getCurrentExperiment(testScope, 'page-1')).resolves.toBeNull();
  });

  it('returns empty-state insights before enough event data exists', async () => {
    mockedPrisma.smartLinkPage.findFirst.mockResolvedValue({
      id: 'page-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      variants: [{ id: 'variant-a', name: 'A' }],
    } as any);

    const service = new SmartLinkPageEventsService();
    const result = await service.getPageInsights(testScope, 'page-1');

    expect(result).toEqual([
      expect.objectContaining({
        id: 'generated:no-data',
        type: 'NO_EVENT_DATA',
        severity: 'INFO',
      }),
    ]);
  });

  it('logs and swallows event persistence failures from the safe recorder', async () => {
    const error = new Error('database unavailable');
    mockedPrisma.smartLinkPageEvent.create.mockRejectedValue(error);

    await expect(safeRecordSmartLinkPageEvent({
      projectId: 'user-1',
      workspaceId: 'workspace-1',
      pageId: 'page-1',
      variantId: 'variant-a',
      visitorId: 'visitor-1',
      eventName: 'ADPULSE_PAGE_VIEW',
    })).resolves.toBeNull();

    expect(mockedLoggerWarn).toHaveBeenCalledWith('smart_link_page_event_record_failed', {
      pageId: 'page-1',
      variantId: 'variant-a',
      eventName: 'ADPULSE_PAGE_VIEW',
      message: 'database unavailable',
    });
  });
});
