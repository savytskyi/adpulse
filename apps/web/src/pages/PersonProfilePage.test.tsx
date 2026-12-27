import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PersonProfilePage } from './PersonProfilePage';
import { formatMoney } from '../lib/formatters';
import type { AudiencePersonDetailResponse } from '../lib/types';

const { audienceApiMock } = vi.hoisted(() => ({
  audienceApiMock: {
    getPerson: vi.fn(),
  },
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    token: 'token-1',
    user: { preferredCurrency: 'USD' },
  }),
}));

vi.mock('../lib/api', () => ({
  audienceApi: audienceApiMock,
}));

function createPerson(): AudiencePersonDetailResponse {
  return {
    profile: {
      id: 'person-1',
      displayName: 'Maya Customer',
      firstName: 'Maya',
      lastName: 'Customer',
      email: null,
      phone: null,
      avatarUrl: null,
      firstSeenAt: '2026-04-01T08:00:00.000Z',
      lastSeenAt: '2026-04-12T09:00:00.000Z',
      ltvAmount: 199.5,
      ltvCurrency: 'USD',
      purchaseCount: 2,
      lastPurchaseAt: '2026-04-12T09:00:00.000Z',
      metadata: null,
    },
    identities: [{
      id: 'identity-1',
      provider: 'instagram_messaging',
      providerAccountId: 'ig-sales',
      providerUserId: 'ig-user-1',
      externalId: null,
      username: 'maya_ig',
      email: 'maya@example.com',
      phone: '+15551234567',
      displayName: 'Maya IG',
      identityConfidence: 'strong',
      firstSeenAt: '2026-04-01T08:00:00.000Z',
      lastSeenAt: '2026-04-12T09:00:00.000Z',
    }],
    memberships: [{
      id: 'membership-1',
      provider: 'telegram',
      providerUserId: 'tg-user-1',
      status: 'active',
      joinedAt: '2026-04-03T08:00:00.000Z',
      leftAt: null,
      source: { id: 'source-telegram', provider: 'telegram', sourceType: 'community', name: 'VIP Telegram' },
    }],
    timeline: [{
      id: 'event-1',
      eventType: 'conversation_started',
      provider: 'instagram_messaging',
      sourceName: 'IG Sales',
      occurredAt: '2026-04-02T08:00:00.000Z',
      externalEventId: 'mid.1',
      utmSource: 'google',
      utmMedium: 'cpc',
      utmCampaign: 'spring',
      amount: null,
      currency: null,
      properties: null,
    }],
    purchases: [{
      id: 'purchase-1',
      provider: 'stripe',
      purchaseKind: 'one_time',
      externalId: 'pi_1',
      amount: 199.5,
      currency: 'USD',
      occurredAt: '2026-04-12T09:00:00.000Z',
      productId: 'course-1',
      planId: null,
      attributionMethod: 'community_aware',
      attributionConfidence: 0.91,
      attributionModels: [],
    }],
    revenue: [],
    attributionSummary: {
      firstTouch: { occurredAt: '2026-04-02T08:00:00.000Z', utmSource: 'google', utmMedium: 'cpc', utmCampaign: 'spring', sourceName: 'IG Sales' },
      firstPurchaseAt: '2026-04-12T09:00:00.000Z',
      timeToPurchaseDays: 10.1,
      modelCredits: [{ model: 'community_aware', currency: 'USD', revenueCredit: 199.5, touchCount: 2 }],
    },
    rawEvents: [],
  };
}

function renderPersonProfile() {
  return render(
    <MemoryRouter initialEntries={['/app/people/person-1']}>
      <Routes>
        <Route element={<PersonProfilePage />} path="/app/people/:personId" />
      </Routes>
    </MemoryRouter>,
  );
}

describe('PersonProfilePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    audienceApiMock.getPerson.mockResolvedValue(createPerson());
  });

  it('loads and renders a complete person profile path', async () => {
    renderPersonProfile();

    expect(await screen.findByRole('heading', { name: 'Maya Customer' })).toBeInTheDocument();
    expect(audienceApiMock.getPerson).toHaveBeenCalledWith('token-1', 'person-1');
    expect(screen.getByText('maya@example.com · +15551234567 · maya_ig')).toBeInTheDocument();
    expect(screen.getByText('Email: maya@example.com')).toBeInTheDocument();
    expect(screen.getByText('Phone: +15551234567')).toBeInTheDocument();
    expect(screen.getByText('Complete path')).toBeInTheDocument();
    expect(screen.getByText('instagram messaging identity linked')).toBeInTheDocument();
    expect(screen.getByText('Joined VIP Telegram')).toBeInTheDocument();
    expect(screen.getByText('conversation started')).toBeInTheDocument();
    expect(screen.getByText('Purchase recorded')).toBeInTheDocument();
    expect(screen.getByText(`${formatMoney(199.5, 'USD')} · 2 touches`)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Audience' })).toHaveAttribute('href', '/app/audience');
  });
});
