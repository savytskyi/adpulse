import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AudiencePage } from './AudiencePage';
import { formatMoney } from '../lib/formatters';
import type {
  AudienceEventsResponse,
  AudienceOverviewResponse,
  AudiencePeopleResponse,
  AudiencePersonDetailResponse,
  AudienceSourcesResponse,
  AudienceWebhookSetupResponse,
} from '../lib/types';

const { audienceApiMock, authState, workspaceState } = vi.hoisted(() => ({
  authState: {
    token: 'token-1' as string | null,
    user: { preferredCurrency: 'USD' as string },
  },
  workspaceState: {
    selectedWorkspace: { id: 'workspace-1', name: 'Owner Workspace', canWrite: true },
  },
  audienceApiMock: {
    getOverview: vi.fn(),
    listPeople: vi.fn(),
    listSources: vi.fn(),
    listEvents: vi.fn(),
    getWebhookSetup: vi.fn(),
    rotateWebhookSecret: vi.fn(),
    getPerson: vi.fn(),
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, resolve, reject };
}

vi.mock('../context/AuthContext', () => ({
  useAuth: () => authState,
}));

vi.mock('../context/WorkspaceContext', () => ({
  useWorkspace: () => workspaceState,
}));

vi.mock('../lib/api', () => ({
  audienceApi: audienceApiMock,
}));

function createOverview(): AudienceOverviewResponse {
  return {
    cards: {
      totalPeople: 1234,
      newPeopleThisPeriod: 56,
      identifiedPeople: 900,
      anonymousSocialOnlyPeople: 334,
      customers: 120,
      totalLtv: 45678.9,
      averageTimeToPurchaseDays: 4.2,
      bestSourceByLtv: {
        sourceId: 'source-telegram',
        name: 'VIP Telegram',
        provider: 'telegram',
        ltv: 20000,
        customers: 30,
      },
    },
    reports: {
      audienceGrowthOverTime: [
        { date: '2026-04-09', count: 4 },
        { date: '2026-04-10', count: 8 },
      ],
      newPeopleBySource: [
        { sourceId: 'source-telegram', sourceName: 'VIP Telegram', provider: 'telegram', count: 45 },
      ],
      purchasesBySource: [
        { sourceId: 'source-stripe', sourceName: 'Stripe checkout', provider: 'stripe', purchases: 18 },
      ],
      ltvBySource: [
        { sourceId: 'source-telegram', sourceName: 'VIP Telegram', provider: 'telegram', ltv: 20000 },
      ],
      identifiedVsAnonymous: { identified: 900, anonymous: 334 },
      sourceCatalog: [
        { id: 'source-telegram', name: 'VIP Telegram', provider: 'telegram', sourceType: 'community' },
      ],
    },
  };
}

function createPeople(): AudiencePeopleResponse {
  return {
    people: [
      {
        id: 'person-1',
        name: 'Maya Customer',
        email: 'maya@example.com',
        phone: null,
        username: null,
        providers: ['telegram', 'stripe'],
        firstSeenAt: '2026-04-01T08:00:00.000Z',
        lastSeenAt: '2026-04-12T09:00:00.000Z',
        communitiesJoined: 2,
        purchases: 3,
        ltv: 199.5,
        ltvCurrency: 'USD',
        status: 'customer',
      },
      {
        id: 'person-2',
        name: 'Instagram buyer',
        email: null,
        phone: null,
        username: 'igbuyer',
        providers: ['instagram_messaging'],
        firstSeenAt: '2026-04-05T10:00:00.000Z',
        lastSeenAt: '2026-04-06T10:00:00.000Z',
        communitiesJoined: 0,
        purchases: 0,
        ltv: 0,
        ltvCurrency: null,
        status: 'anonymous_social_only',
      },
      {
        id: 'person-3',
        name: 'Anonymous visitor',
        email: null,
        phone: null,
        username: null,
        providers: [],
        firstSeenAt: '2026-04-05T10:00:00.000Z',
        lastSeenAt: '2026-04-06T10:00:00.000Z',
        communitiesJoined: 0,
        purchases: 0,
        ltv: 0,
        ltvCurrency: null,
        status: 'lead',
      },
    ],
  };
}

function createSources(): AudienceSourcesResponse {
  return {
    sources: [
      {
        id: 'source-telegram',
        provider: 'telegram',
        providerLabel: 'Telegram',
        sourceType: 'community',
        name: 'VIP Telegram',
        externalSourceId: 'telegram-1',
        status: 'connected',
        metadata: null,
        membershipCount: 215,
        eventCount: 880,
        createdAt: '2026-04-01T00:00:00.000Z',
        updatedAt: '2026-04-12T00:00:00.000Z',
      },
    ],
  };
}

function createEvents(): AudienceEventsResponse {
  return {
    events: [
      {
        id: 'event-1',
        personId: 'person-1',
        personName: 'Maya Customer',
        eventType: 'purchase_completed',
        provider: 'stripe',
        sourceName: 'Stripe checkout',
        occurredAt: '2026-04-12T09:00:00.000Z',
        amount: 199.5,
        currency: 'USD',
        utmSource: 'telegram',
        utmCampaign: 'spring_launch',
      },
      {
        id: 'event-2',
        personId: null,
        personName: null,
        eventType: 'signup_started',
        provider: 'website',
        sourceName: null,
        occurredAt: '2026-04-11T09:00:00.000Z',
        amount: null,
        currency: null,
        utmSource: null,
        utmCampaign: null,
      },
    ],
  };
}

function createWebhook(overrides: Partial<AudienceWebhookSetupResponse> = {}): AudienceWebhookSetupResponse {
  return {
    endpointUrl: 'https://api.example.com/audience/webhook',
    projectId: 'project-1',
    secretToken: null,
    secretPreview: 'sec_...',
    rotatedAt: null,
    lastUsedAt: null,
    createdAt: '2026-04-01T00:00:00.000Z',
    examples: {
      curl: 'curl https://api.example.com/audience/webhook',
      js: 'fetch("https://api.example.com/audience/webhook")',
      payloads: { signup: { eventType: 'signup_completed' } },
    },
    ...overrides,
  };
}

function createPersonDetail(): AudiencePersonDetailResponse {
  return {
    profile: {
      id: 'person-1',
      displayName: 'Maya Customer',
      firstName: 'Maya',
      lastName: 'Customer',
      email: 'maya@example.com',
      phone: null,
      avatarUrl: null,
      firstSeenAt: '2026-04-01T08:00:00.000Z',
      lastSeenAt: '2026-04-12T09:00:00.000Z',
      ltvAmount: 199.5,
      ltvCurrency: 'USD',
      purchaseCount: 3,
      lastPurchaseAt: '2026-04-12T09:00:00.000Z',
      metadata: { plan: 'pro' },
    },
    identities: [
      {
        id: 'identity-1',
        provider: 'telegram',
        providerAccountId: 'telegram-account-1',
        providerUserId: 'telegram-user-1',
        externalId: '@maya',
        username: 'maya',
        email: null,
        phone: null,
        displayName: 'Maya',
        identityConfidence: 'high',
        firstSeenAt: '2026-04-01T08:00:00.000Z',
        lastSeenAt: '2026-04-12T09:00:00.000Z',
      },
    ],
    memberships: [
      {
        id: 'membership-1',
        provider: 'telegram',
        providerUserId: 'telegram-user-1',
        status: 'active',
        joinedAt: '2026-04-01T08:00:00.000Z',
        leftAt: null,
        source: { id: 'source-telegram', provider: 'telegram', sourceType: 'community', name: 'VIP Telegram' },
      },
    ],
    timeline: [
      {
        id: 'timeline-1',
        eventType: 'signup_completed',
        provider: 'telegram',
        sourceName: 'VIP Telegram',
        occurredAt: '2026-04-01T08:00:00.000Z',
        externalEventId: 'event-external-1',
        utmSource: 'telegram',
        utmMedium: 'community',
        utmCampaign: 'spring_launch',
        amount: null,
        currency: null,
        properties: { step: 'signup' },
      },
    ],
    purchases: [
      {
        id: 'purchase-1',
        provider: 'stripe',
        purchaseKind: 'subscription',
        externalId: 'pi_1',
        amount: 199.5,
        currency: 'USD',
        occurredAt: '2026-04-12T09:00:00.000Z',
        productId: 'product-1',
        planId: 'plan-pro',
        attributionMethod: 'community_aware',
        attributionConfidence: 0.92,
        attributionModels: [
          {
            model: 'community_aware',
            touchId: 'touch-1',
            credit: 1,
            revenueCredit: 199.5,
            confidence: 0.92,
            source: 'telegram',
            medium: 'community',
            campaign: 'spring_launch',
          },
        ],
      },
    ],
    revenue: [],
    attributionSummary: {
      firstTouch: {
        occurredAt: '2026-04-01T08:00:00.000Z',
        utmSource: 'telegram',
        utmMedium: 'community',
        utmCampaign: 'spring_launch',
        sourceName: 'VIP Telegram',
      },
      firstPurchaseAt: '2026-04-12T09:00:00.000Z',
      timeToPurchaseDays: 4.2,
      modelCredits: [
        { model: 'community_aware', currency: 'USD', revenueCredit: 199.5, touchCount: 2 },
      ],
    },
    rawEvents: [
      { id: 'raw-1', eventType: 'signup_completed', rawPayload: { provider: 'telegram', token: 'secret-token' }, properties: { step: 'signup' } },
    ],
  };
}

function setupAudienceResponses() {
  audienceApiMock.getOverview.mockResolvedValue(createOverview());
  audienceApiMock.listPeople.mockResolvedValue(createPeople());
  audienceApiMock.listSources.mockResolvedValue(createSources());
  audienceApiMock.listEvents.mockResolvedValue(createEvents());
  audienceApiMock.getWebhookSetup.mockResolvedValue(createWebhook());
  audienceApiMock.rotateWebhookSecret.mockResolvedValue(createWebhook({ secretToken: 'sec_rotated' }));
  audienceApiMock.getPerson.mockResolvedValue(createPersonDetail());
}

async function renderLoadedAudiencePage() {
  render(<AudiencePage />, { wrapper: MemoryRouter });
  expect(screen.getByText('Loading audience overview…')).toBeInTheDocument();
  await screen.findByText('Total people');
}

describe('AudiencePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.token = 'token-1';
    authState.user = { preferredCurrency: 'USD' };
    workspaceState.selectedWorkspace = { id: 'workspace-1', name: 'Owner Workspace', canWrite: true };
    setupAudienceResponses();
  });

  it('loads the overview, event feed, and source-aware metrics from the audience APIs', async () => {
    await renderLoadedAudiencePage();

    expect(audienceApiMock.getOverview).toHaveBeenCalledWith('token-1');
    expect(audienceApiMock.listPeople).toHaveBeenCalledWith('token-1', { search: undefined });
    expect(audienceApiMock.listSources).toHaveBeenCalledWith('token-1');
    expect(audienceApiMock.listEvents).toHaveBeenCalledWith('token-1');
    expect(audienceApiMock.getWebhookSetup).toHaveBeenCalledWith('token-1');
    expect(screen.getByText('Total people')).toBeInTheDocument();
    expect(screen.getByText('1,234')).toBeInTheDocument();
    expect(screen.getByText('Best source by LTV')).toBeInTheDocument();
    expect(screen.getAllByText('VIP Telegram').length).toBeGreaterThan(0);
    expect(screen.getByText(formatMoney(45678.9, 'USD'))).toBeInTheDocument();
    expect(screen.getByText('Identified vs anonymous audience')).toBeInTheDocument();
    expect(screen.getByText('Recent audience events')).toBeInTheDocument();
    expect(screen.getByText('purchase completed')).toBeInTheDocument();
    expect(screen.getByText(/Unresolved person/)).toBeInTheDocument();
  });

  it('normalizes people search input and keeps sensitive empty states explicit', async () => {
    const user = userEvent.setup();
    await renderLoadedAudiencePage();

    await user.click(screen.getByRole('button', { name: 'People' }));
    expect(screen.getByRole('heading', { name: 'People list' })).toBeInTheDocument();
    expect(screen.getByText('Maya Customer')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Open profile' })[0]).toHaveAttribute('href', '/app/people/person-1');
    expect(screen.getByText('igbuyer')).toBeInTheDocument();
    expect(screen.getByText('No contact handle yet')).toBeInTheDocument();
    expect(screen.queryByText('Sensitive field unavailable')).not.toBeInTheDocument();
    expect(screen.getByText('None yet')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Search people'), '  Maya  ');
    await user.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() => expect(audienceApiMock.listPeople).toHaveBeenLastCalledWith('token-1', { search: 'Maya' }));
    expect(audienceApiMock.getOverview).toHaveBeenCalledTimes(1);
  });

  it('renders connected source status and source table data from the sources tab', async () => {
    const user = userEvent.setup();
    await renderLoadedAudiencePage();

    await user.click(screen.getByRole('button', { name: 'Sources' }));

    const sourcesPanel = screen.getByRole('heading', { name: 'Sources' }).closest('section');
    expect(sourcesPanel).not.toBeNull();
    expect(within(sourcesPanel as HTMLElement).getByText('Tracked source connected')).toBeInTheDocument();
    expect(within(sourcesPanel as HTMLElement).getAllByText('Not connected yet').length).toBeGreaterThan(0);
    expect(within(sourcesPanel as HTMLElement).getByText('Telegram')).toBeInTheDocument();
    expect(within(sourcesPanel as HTMLElement).getByText('community')).toBeInTheDocument();
    expect(within(sourcesPanel as HTMLElement).getByText('215')).toBeInTheDocument();
    expect(within(sourcesPanel as HTMLElement).getByText('880')).toBeInTheDocument();
  });

  it('loads a selected person detail and clears it without losing the people list', async () => {
    const user = userEvent.setup();
    await renderLoadedAudiencePage();

    await user.click(screen.getByRole('button', { name: 'People' }));
    await user.click(screen.getByRole('button', { name: 'Maya Customer' }));

    await screen.findByRole('heading', { name: 'Maya Customer' });
    expect(audienceApiMock.getPerson).toHaveBeenCalledWith('token-1', 'person-1');
    expect(screen.getByText('Profile summary')).toBeInTheDocument();
    expect(screen.getByText('Email: maya@example.com')).toBeInTheDocument();
    expect(screen.getByText('Time to purchase: 4.2 days')).toBeInTheDocument();
    expect(screen.getByText('telegram · high')).toBeInTheDocument();
    expect(screen.getByText('VIP Telegram · active')).toBeInTheDocument();
    expect(screen.getByText('First touch: telegram')).toBeInTheDocument();
    expect(screen.getByText(`${formatMoney(199.5, 'USD')} · 2 touches`)).toBeInTheDocument();
    expect(screen.getByText('signup completed')).toBeInTheDocument();
    expect(screen.getByText((content) => content.includes('stripe ·') && content.includes(formatMoney(199.5, 'USD')))).toBeInTheDocument();
    expect(screen.getByText('Event diagnostics')).toBeInTheDocument();
    expect(screen.getByText('Raw payloads and event properties are redacted from customer-facing person details.')).toBeInTheDocument();
    expect(screen.queryByText('secret-token')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Close detail' }));

    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Maya Customer' })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Maya Customer' })).toBeInTheDocument();
  });

  it('clears an open person detail when the active workspace changes', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<AudiencePage />, { wrapper: MemoryRouter });

    await screen.findByText('Total people');
    await user.click(screen.getByRole('button', { name: 'People' }));
    await user.click(screen.getByRole('button', { name: 'Maya Customer' }));
    await screen.findByText('Profile summary');

    workspaceState.selectedWorkspace = { id: 'workspace-2', name: 'Other Workspace', canWrite: true };
    rerender(<AudiencePage />);

    await waitFor(() => expect(audienceApiMock.getOverview).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Profile summary')).not.toBeInTheDocument();
    expect(audienceApiMock.getPerson).toHaveBeenCalledTimes(1);
  });

  it('clears previous workspace audience data while the next workspace is loading', async () => {
    const nextOverview = deferred<AudienceOverviewResponse>();
    const nextPeople = deferred<AudiencePeopleResponse>();
    const nextSources = deferred<AudienceSourcesResponse>();
    const nextEvents = deferred<AudienceEventsResponse>();
    const nextWebhook = deferred<AudienceWebhookSetupResponse>();
    const { rerender } = render(<AudiencePage />, { wrapper: MemoryRouter });

    await screen.findByText('Total people');
    expect(screen.getByText('1,234')).toBeInTheDocument();

    audienceApiMock.getOverview.mockReturnValueOnce(nextOverview.promise);
    audienceApiMock.listPeople.mockReturnValueOnce(nextPeople.promise);
    audienceApiMock.listSources.mockReturnValueOnce(nextSources.promise);
    audienceApiMock.listEvents.mockReturnValueOnce(nextEvents.promise);
    audienceApiMock.getWebhookSetup.mockReturnValueOnce(nextWebhook.promise);
    workspaceState.selectedWorkspace = { id: 'workspace-2', name: 'Other Workspace', canWrite: true };

    rerender(<AudiencePage />);

    expect(screen.getByText('Loading audience overview…')).toBeInTheDocument();
    expect(screen.queryByText('1,234')).not.toBeInTheDocument();

    await act(async () => {
      nextOverview.resolve(createOverview());
      nextPeople.resolve(createPeople());
      nextSources.resolve(createSources());
      nextEvents.resolve(createEvents());
      nextWebhook.resolve(createWebhook());
      await Promise.all([nextOverview.promise, nextPeople.promise, nextSources.promise, nextEvents.promise, nextWebhook.promise]);
    });

    await screen.findByText('Total people');
  });

  it('rotates the webhook secret and surfaces rotation failures without clearing webhook data', async () => {
    const user = userEvent.setup();
    await renderLoadedAudiencePage();

    await user.click(screen.getByRole('button', { name: 'Webhook setup' }));
    expect(screen.getByText('sec_...')).toBeInTheDocument();
    expect(screen.getByText(/full token is shown only immediately/i)).toBeInTheDocument();

    audienceApiMock.rotateWebhookSecret.mockResolvedValueOnce(createWebhook({
      secretPreview: 'sec_rotated...',
      secretToken: 'sec_full_rotated',
      rotatedAt: '2026-04-12T12:00:00.000Z',
    }));
    await user.click(screen.getByRole('button', { name: 'Rotate secret' }));

    await screen.findByText('sec_full_rotated');
    expect(audienceApiMock.rotateWebhookSecret).toHaveBeenCalledWith('token-1');

    audienceApiMock.rotateWebhookSecret.mockRejectedValueOnce(new Error('Rotation failed'));
    await user.click(screen.getByRole('button', { name: 'Rotate secret' }));

    await screen.findByText('Rotation failed');
    expect(screen.getByText('sec_full_rotated')).toBeInTheDocument();
    expect(screen.getByText('https://api.example.com/audience/webhook')).toBeInTheDocument();
  });

  it('does not load owner-only webhook secrets for read-only guests', async () => {
    const user = userEvent.setup();
    workspaceState.selectedWorkspace = { id: 'workspace-guest', name: 'Client Workspace', canWrite: false };

    await renderLoadedAudiencePage();

    expect(audienceApiMock.getWebhookSetup).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Webhook setup' }));

    expect(screen.getByText('Only the workspace owner can view or rotate audience webhook secrets. Guests can view audience data.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rotate secret' })).not.toBeInTheDocument();
  });

  it('shows initial audience load failures as recoverable page errors', async () => {
    audienceApiMock.getOverview.mockRejectedValueOnce(new Error('Audience service unavailable'));

    render(<AudiencePage />, { wrapper: MemoryRouter });

    expect(await screen.findByText('Unable to load audience overview.')).toBeInTheDocument();
    expect(screen.queryByText('Loading audience overview…')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'People and customer journeys' })).toBeInTheDocument();
  });

  it('browses the next and previous pages of the submitted search', async () => {
    const user = userEvent.setup();
    const first = createPeople();
    audienceApiMock.listPeople
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce({ ...first, nextCursor: 'next-page' })
      .mockResolvedValueOnce({ people: [{ ...first.people[0]!, name: 'Later customer' }] });
    await renderLoadedAudiencePage();
    await user.click(screen.getByRole('button', { name: /^People$/ }));
    await user.type(screen.getByRole('textbox', { name: 'Search people' }), 'Maya');
    await user.click(screen.getByRole('button', { name: /^Search$/ }));
    await user.click(await screen.findByRole('button', { name: /^Next$/ }));
    expect(await screen.findByRole('button', { name: 'Later customer' })).toBeInTheDocument();
    expect(audienceApiMock.listPeople).toHaveBeenLastCalledWith('token-1', { search: 'Maya', cursor: 'next-page' });
    await user.click(screen.getByRole('button', { name: /^Previous$/ }));
    expect(await screen.findByRole('button', { name: 'Maya Customer' })).toBeInTheDocument();
    expect(audienceApiMock.listPeople).toHaveBeenLastCalledWith('token-1', { search: 'Maya' });
  });

  it('isolates a failed Sources request from People and supports retrying Sources alone', async () => {
    const user = userEvent.setup();
    audienceApiMock.listSources.mockRejectedValueOnce(new Error('Sources unavailable'));
    await renderLoadedAudiencePage();
    await user.click(screen.getByRole('button', { name: /^People$/ }));
    expect(await screen.findByRole('button', { name: 'Maya Customer' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Sources$/ }));
    const retry = await screen.findByRole('button', { name: 'Retry sources' });
    expect(screen.queryByText('Disconnected')).not.toBeInTheDocument();
    await user.click(retry);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry sources' })).not.toBeInTheDocument());
    expect(audienceApiMock.listSources).toHaveBeenCalledTimes(2);
    expect(audienceApiMock.listPeople).toHaveBeenCalledTimes(1);
  });

  it('surfaces person detail failures without clearing the people list', async () => {
    const user = userEvent.setup();
    audienceApiMock.getPerson.mockRejectedValueOnce(new Error('Unable to load person profile'));

    await renderLoadedAudiencePage();

    await user.click(screen.getByRole('button', { name: 'People' }));
    await user.click(screen.getByRole('button', { name: 'Maya Customer' }));

    expect(await screen.findByText('Unable to load person profile')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Maya Customer' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry person detail' }));
    expect(await screen.findByRole('button', { name: 'Close detail' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Unable to load person profile')).not.toBeInTheDocument());
    expect(audienceApiMock.getPerson).toHaveBeenCalledTimes(2);

    audienceApiMock.listPeople.mockResolvedValueOnce({ people: [], nextCursor: null });
    await user.type(screen.getByRole('textbox', { name: 'Search people' }), '不存在');
    await user.keyboard('{Enter}');
    expect(await screen.findByText('No people found.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close detail' })).not.toBeInTheDocument();
  });
});
