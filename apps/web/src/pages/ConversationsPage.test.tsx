import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationsPage } from './ConversationsPage';
import type { ConversationEventItem, ConversationSummaryResponse } from '../lib/types';

const { adPulseApiMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    getConversationSummary: vi.fn(),
    getConversationEvents: vi.fn(),
    getConversationTimeline: vi.fn(),
  },
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    token: 'token-1',
    user: { preferredCurrency: 'USD' },
  }),
}));

vi.mock('../lib/api', () => ({
  adPulseApi: adPulseApiMock,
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

const patEvent: ConversationEventItem = {
  id: 'event-pat',
  conversationId: 'conversation-pat',
  personId: 'person-pat',
  personLabel: 'Pat Buyer',
  personEmail: 'pat@example.com',
  personPhone: null,
  personUsername: 'patbuyer',
  provider: 'telegram',
  providerAccountId: 'telegram-bot-1',
  providerAccountLabel: 'Sales bot',
  eventType: 'conversation_started',
  occurredAt: '2024-04-22T10:00:00.000Z',
  sourceToken: 'tracked-link-1',
  sourceType: 'tracked_link',
  sourceCampaign: 'spring',
  converted: true,
  attributionConfidence: 'exact',
};

const bobEvent: ConversationEventItem = {
  ...patEvent,
  id: 'event-bob',
  conversationId: 'conversation-bob',
  personId: 'person-bob',
  personLabel: 'Bob Lead',
  personEmail: null,
  personPhone: '+15551234567',
  personUsername: null,
  converted: false,
};

const baseSummary: ConversationSummaryResponse = {
  totalConversationsStarted: 3,
  convertedConversations: 1,
  averageTimeToPurchaseDays: 2.5,
  topChannel: 'telegram',
  conversationsWithKnownSourceToken: 2,
  conversationsByProvider: [{ provider: 'telegram', count: 3 }],
  providerAccounts: [
    { provider: 'telegram', providerAccountId: 'telegram-bot-1', displayName: 'Sales bot', count: 3 },
    { provider: 'instagram_messaging', providerAccountId: 'ig-sales', displayName: 'IG Sales', count: 2 },
  ],
  topSources: [{ sourceToken: 'tracked-link-1', sourceType: 'tracked_link', count: 2 }],
  recentConversationEvents: [],
};

function renderConversationsPage() {
  return render(<ConversationsPage />, { wrapper: MemoryRouter });
}

describe('ConversationsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adPulseApiMock.getConversationSummary.mockResolvedValue(baseSummary);
    adPulseApiMock.getConversationEvents.mockResolvedValue({ events: [patEvent, bobEvent] });
    adPulseApiMock.getConversationTimeline.mockResolvedValue({ personId: 'person-pat', timeline: [] });
  });

  it('loads summary and recent events with person names linking to profiles', async () => {
    renderConversationsPage();

    expect(await screen.findByRole('heading', { name: 'First messages to revenue' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Pat Buyer' })).toHaveAttribute('href', '/app/people/person-pat');
    expect(screen.getByText('pat@example.com')).toBeInTheDocument();

    expect(adPulseApiMock.getConversationSummary).toHaveBeenCalledWith('token-1', expect.objectContaining({ provider: undefined }), expect.any(AbortSignal));
    expect(adPulseApiMock.getConversationEvents).toHaveBeenCalledWith('token-1', 50, expect.objectContaining({ provider: undefined }), expect.any(AbortSignal));
    expect(screen.queryByRole('button', { name: /View .* timeline/ })).not.toBeInTheDocument();
    expect(adPulseApiMock.getConversationTimeline).not.toHaveBeenCalled();
  });

  it('ignores stale summary and event responses when filters change quickly', async () => {
    const user = userEvent.setup();
    const staleSummary = deferred<ConversationSummaryResponse>();
    const staleEvents = deferred<{ events: ConversationEventItem[] }>();
    const currentSummary = deferred<ConversationSummaryResponse>();
    const currentEvents = deferred<{ events: ConversationEventItem[] }>();
    const staleEvent = { ...patEvent, id: 'event-stale', personId: 'person-stale', personLabel: 'Stale Lead' };
    const currentEvent = { ...bobEvent, id: 'event-current', personId: 'person-current', personLabel: 'Current Lead' };
    adPulseApiMock.getConversationSummary
      .mockResolvedValueOnce(baseSummary)
      .mockReturnValueOnce(staleSummary.promise)
      .mockReturnValueOnce(currentSummary.promise);
    adPulseApiMock.getConversationEvents
      .mockResolvedValueOnce({ events: [patEvent] })
      .mockReturnValueOnce(staleEvents.promise)
      .mockReturnValueOnce(currentEvents.promise);

    renderConversationsPage();

    await screen.findByRole('heading', { name: 'First messages to revenue' });
    await user.selectOptions(screen.getByLabelText('Provider'), 'whatsapp_business');
    await user.selectOptions(screen.getByLabelText('Provider'), 'telegram');
    await waitFor(() => expect(adPulseApiMock.getConversationSummary).toHaveBeenCalledTimes(3));

    await act(async () => {
      currentSummary.resolve({ ...baseSummary, totalConversationsStarted: 5, topChannel: 'telegram' });
      currentEvents.resolve({ events: [currentEvent] });
      await Promise.all([currentSummary.promise, currentEvents.promise]);
    });

    expect(await screen.findByRole('link', { name: 'Current Lead' })).toBeInTheDocument();

    await act(async () => {
      staleSummary.resolve({ ...baseSummary, totalConversationsStarted: 1, topChannel: 'whatsapp_business' });
      staleEvents.resolve({ events: [staleEvent] });
      await Promise.all([staleSummary.promise, staleEvents.promise]);
    });

    expect(screen.getByRole('link', { name: 'Current Lead' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Stale Lead' })).not.toBeInTheDocument();
  });

  it('explains how to connect messaging tracking when there are no events', async () => {
    adPulseApiMock.getConversationSummary.mockResolvedValueOnce({
      ...baseSummary,
      totalConversationsStarted: 0,
      convertedConversations: 0,
      averageTimeToPurchaseDays: null,
      topChannel: null,
      conversationsWithKnownSourceToken: 0,
      conversationsByProvider: [],
      topSources: [],
    });
    adPulseApiMock.getConversationEvents.mockResolvedValueOnce({ events: [] });

    renderConversationsPage();

    expect(await screen.findByText(/No conversation events yet/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Integrations' })).toHaveAttribute(
      'href',
      '/app/integrations?integrationType=messaging#integration-section-messaging',
    );
  });

  it('reloads conversations with provider, source, date, and converted filters', async () => {
    const user = userEvent.setup();
    renderConversationsPage();

    await screen.findByRole('heading', { name: 'First messages to revenue' });
    await user.selectOptions(screen.getByLabelText('Provider'), 'whatsapp_business');
    await user.type(screen.getByLabelText('Source/campaign'), 'spring');
    await user.type(screen.getByLabelText('Start date'), '2024-04-01');
    await user.type(screen.getByLabelText('End date'), '2024-04-30');
    await user.click(screen.getByLabelText('Converted only'));

    await waitFor(() => expect(adPulseApiMock.getConversationSummary).toHaveBeenLastCalledWith('token-1', expect.objectContaining({
      provider: 'whatsapp_business',
      source: 'spring',
      startDate: '2024-04-01',
      endDate: '2024-04-30',
      convertedOnly: true,
    }), expect.any(AbortSignal)));
    expect(adPulseApiMock.getConversationEvents).toHaveBeenLastCalledWith('token-1', 50, expect.objectContaining({
      provider: 'whatsapp_business',
      source: 'spring',
      startDate: '2024-04-01',
      endDate: '2024-04-30',
      convertedOnly: true,
    }), expect.any(AbortSignal));
  });

  it('filters conversations by provider account', async () => {
    const user = userEvent.setup();
    renderConversationsPage();

    await screen.findByRole('option', { name: /IG Sales/i });
    await user.selectOptions(screen.getByLabelText('Account'), 'ig-sales');

    await waitFor(() => expect(adPulseApiMock.getConversationSummary).toHaveBeenLastCalledWith('token-1', expect.objectContaining({
      providerAccountId: 'ig-sales',
    }), expect.any(AbortSignal)));
    expect(adPulseApiMock.getConversationEvents).toHaveBeenLastCalledWith('token-1', 50, expect.objectContaining({
      providerAccountId: 'ig-sales',
    }), expect.any(AbortSignal));
  });

  it('shows source tokens before generic source types', async () => {
    adPulseApiMock.getConversationEvents.mockResolvedValueOnce({
      events: [{
        ...patEvent,
        id: 'event-token-only',
        sourceCampaign: null,
        sourceToken: 'source-token-only',
        sourceType: 'tracked_link',
      }],
    });

    renderConversationsPage();

    expect(await screen.findByText('source-token-only')).toBeInTheDocument();
  });

  it('shows N/A for missing campaign/source and payment confidence when mixed with known values', async () => {
    const noSourceEvent: ConversationEventItem = {
      ...bobEvent,
      id: 'event-no-source',
      personId: 'person-no-source',
      personLabel: 'No Source Lead',
      sourceCampaign: null,
      sourceToken: null,
      sourceType: 'unknown',
      converted: false,
    };
    adPulseApiMock.getConversationEvents.mockResolvedValueOnce({ events: [patEvent, noSourceEvent] });

    renderConversationsPage();

    expect(await screen.findByRole('columnheader', { name: 'Campaign/Source' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Payment Match Confidence' })).toBeInTheDocument();
    const row = screen.getByRole('link', { name: 'No Source Lead' }).closest('tr');
    expect(row).not.toBeNull();
    expect(within(row!).getAllByText('N/A')).toHaveLength(2);
  });

  it('hides campaign/source and payment confidence columns when every value is N/A', async () => {
    adPulseApiMock.getConversationEvents.mockResolvedValueOnce({
      events: [{
        ...bobEvent,
        id: 'event-empty-attribution',
        personId: 'person-empty-attribution',
        personLabel: 'Empty Attribution Lead',
        sourceCampaign: null,
        sourceToken: null,
        sourceType: 'unknown',
        converted: false,
      }],
    });

    renderConversationsPage();

    expect(await screen.findByRole('link', { name: 'Empty Attribution Lead' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Campaign/Source' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Payment Match Confidence' })).not.toBeInTheDocument();
    expect(screen.queryByText('N/A')).not.toBeInTheDocument();
  });

  it('collapses duplicate start and first inbound rows for Meta and WhatsApp messaging', async () => {
    const duplicateProviders = [
      { provider: 'facebook_messenger', accountId: 'page-1', personLabel: 'Messenger Lead' },
      { provider: 'instagram_messaging', accountId: 'ig-1', personLabel: 'Instagram Lead' },
      { provider: 'whatsapp_business', accountId: 'wa-1', personLabel: 'WhatsApp Lead' },
      { provider: 'whatsapp_business_messaging', accountId: 'wa-2', personLabel: 'WhatsApp Messaging Lead' },
    ];
    const duplicateEvents = duplicateProviders.flatMap(({ provider, accountId, personLabel }, index): ConversationEventItem[] => {
      const baseEvent: ConversationEventItem = {
        ...bobEvent,
        id: `event-${provider}-started`,
        conversationId: `conversation-${provider}`,
        personId: `person-${provider}`,
        personLabel,
        personPhone: null,
        provider,
        providerAccountId: accountId,
        providerAccountLabel: accountId,
        eventType: 'conversation_started',
        occurredAt: `2024-04-22T10:0${index}:00.000Z`,
        sourceCampaign: null,
        sourceToken: null,
        sourceType: 'unknown',
        converted: false,
      };

      return [baseEvent, {
        ...baseEvent,
        id: `event-${provider}-inbound`,
        eventType: 'first_inbound_message',
        occurredAt: `2024-04-22T10:0${index}:01.000Z`,
      }];
    });
    adPulseApiMock.getConversationEvents.mockResolvedValueOnce({ events: duplicateEvents });

    renderConversationsPage();

    expect(await screen.findByRole('link', { name: 'Messenger Lead' })).toBeInTheDocument();
    duplicateProviders.forEach(({ personLabel }) => {
      expect(screen.getAllByRole('link', { name: personLabel })).toHaveLength(1);
    });
    expect(screen.getAllByText('Conversation started')).toHaveLength(duplicateProviders.length);
    expect(screen.queryByText('First customer message')).not.toBeInTheDocument();
  });

  it('does not render fallback metrics when the initial load fails', async () => {
    adPulseApiMock.getConversationSummary.mockRejectedValueOnce(new Error('Summary unavailable'));
    adPulseApiMock.getConversationEvents.mockResolvedValueOnce({ events: [] });

    renderConversationsPage();

    expect(await screen.findByText('Summary unavailable')).toBeInTheDocument();
    expect(screen.queryByText('Conversations started')).not.toBeInTheDocument();
    expect(screen.queryByText('Converted conversations')).not.toBeInTheDocument();
    expect(screen.queryByText(/No conversation events yet/i)).not.toBeInTheDocument();
  });
});
