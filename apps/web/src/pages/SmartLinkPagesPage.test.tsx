import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  SaveSmartLinkPageInput,
  SmartLinkPageAnalytics,
  SmartLinkPageBlock,
  SmartLinkPageDetail,
  SmartLinkPageListItem,
  SmartLinkPageTemplate,
  TrackingProfile,
} from '../lib/types';
import { SmartLinkPagesPage } from './SmartLinkPagesPage';

const { adPulseApiMock, captureFrontendExceptionMock, workspaceState, authState } = vi.hoisted(() => ({
  authState: { token: 'token-1' },
  workspaceState: {
    selectedWorkspace: { id: 'workspace-1', name: 'Owner Workspace', canWrite: true },
  },
  adPulseApiMock: {
    archiveSmartLinkPage: vi.fn(),
    createSmartLinkPage: vi.fn(),
    duplicateSmartLinkPage: vi.fn(),
    getCurrentSmartLinkPageExperiment: vi.fn(),
    getSmartLinkPage: vi.fn(),
    getSmartLinkPageAnalytics: vi.fn(),
    getSmartLinkPageEvents: vi.fn(),
    getSmartLinkPageInsights: vi.fn(),
    getSmartLinkPageTemplates: vi.fn(),
    listTrackingProfiles: vi.fn(),
    listSmartLinkPages: vi.fn(),
    saveSmartLinkPage: vi.fn(),
    createTrackingProfile: vi.fn(),
    createTrackingProviderConfig: vi.fn(),
    updateTrackingProviderConfig: vi.fn(),
    deleteTrackingProviderConfig: vi.fn(),
  },
  captureFrontendExceptionMock: vi.fn(),
}));

vi.mock('react-router-dom', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-router-dom')>(),
  useBlocker: () => ({ state: 'unblocked' }),
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => authState,
}));

vi.mock('../context/WorkspaceContext', () => ({
  useWorkspace: () => workspaceState,
}));

vi.mock('../lib/api', () => ({
  adPulseApi: adPulseApiMock,
}));

vi.mock('../lib/telemetry', () => ({
  captureFrontendException: captureFrontendExceptionMock,
}));

const templates: SmartLinkPageTemplate[] = [
  {
    id: 'template-launch',
    name: 'Telegram launch',
    description: 'Capture demand before launch.',
    ctaHint: 'Send qualified visitors to a Telegram bot.',
  },
];

const pageList: SmartLinkPageListItem[] = [
  {
    id: 'page-1',
    name: 'Launch page',
    slug: 'launch',
    status: 'draft',
    publicUrl: 'https://pages.example.com/launch',
    variantCount: 1,
    activeVariantCount: 1,
    visitCount: 42,
    ctaClickCount: 9,
    ctr: 21.4,
    primaryGoalCvr: 21.4,
    activeExperimentStatus: null,
    updatedAt: '2026-04-12T10:00:00.000Z',
  },
];

function createSmartLinkPageDetail(overrides: Partial<SmartLinkPageDetail> = {}): SmartLinkPageDetail {
  return {
    revision: 0,
    id: 'page-1',
    name: 'Launch page',
    slug: 'launch',
    status: 'draft',
    trackingProfileId: null,
    trafficMode: 'single',
    preserveQueryParams: true,
    appendAdpulseClickId: true,
    publicUrl: 'https://pages.example.com/launch',
    templates,
    trackingWebhookUrl: 'https://api.example.com/webhooks/smart-links',
    connectedTelegramBotUsername: 'growthbot',
    variants: [
      {
        id: 'variant-1',
        name: 'Variant A',
        status: 'active',
        trafficWeight: 100,
        createdAt: '2026-04-12T10:00:00.000Z',
        updatedAt: '2026-04-12T10:00:00.000Z',
        content: [
          {
            id: 'hero-1',
            type: 'hero',
            eyebrow: 'Private beta',
            title: 'Join the launch',
            subtitle: 'Get early access through Telegram.',
            primaryCtaId: 'cta-telegram',
          },
          {
            id: 'text-1',
            type: 'text',
            content: 'AdPulse keeps attribution attached after the click.',
          },
        ],
        ctas: [
          {
            id: 'cta-telegram',
            label: 'Join Telegram',
            type: 'telegram_bot',
            destinationUrl: 'https://t.me/growthbot',
            trackingEnabled: true,
            appendUtmParams: false,
            openInNewTab: true,
            createdAt: '2026-04-12T10:00:00.000Z',
            updatedAt: '2026-04-12T10:00:00.000Z',
          },
        ],
      },
    ],
    createdAt: '2026-04-12T10:00:00.000Z',
    updatedAt: '2026-04-12T10:00:00.000Z',
    ...overrides,
  };
}

function createSmartLinkAnalytics(pageId = 'page-1'): SmartLinkPageAnalytics {
  return {
    pageId,
    currency: 'EUR',
    summary: {
      visits: 42,
      clicks: 9,
      ctr: 21.4,
      telegramStarts: 6,
      payments: 2,
      revenue: 79,
      conversionRate: 4.76,
      revenuePerVisitor: 1.88,
    },
    byVariant: [{ variantId: 'variant-1', label: 'Variant A', visits: 42, clicks: 9, ctr: 21.4, telegramStarts: 6, payments: 2, revenue: 79, conversionRate: 4.76, revenuePerVisitor: 1.88 }],
    byCta: [{ label: 'Join Telegram', visits: 42, clicks: 9, ctr: 21.4, telegramStarts: 6, payments: 2, revenue: 79, conversionRate: 4.76, revenuePerVisitor: 1.88 }],
    attributionModels: [{ model: 'community_aware', payments: 2, revenue: 79 }],
    byUtmSource: [{ label: 'instagram', visits: 30 }],
    byUtmCampaign: [{ label: 'launch', visits: 20 }],
    byDevice: [],
  };
}

function createTrackingProfile(overrides: Partial<TrackingProfile> = {}): TrackingProfile {
  return {
    id: 'profile-1',
    projectId: 'project-1',
    name: 'Growth pixels',
    description: null,
    isDefault: false,
    providers: [],
    createdAt: '2026-04-12T10:00:00.000Z',
    updatedAt: '2026-04-12T10:00:00.000Z',
    ...overrides,
  };
}

function mockExistingPage(detail = createSmartLinkPageDetail()) {
  adPulseApiMock.getSmartLinkPageTemplates.mockResolvedValue(templates);
  adPulseApiMock.listSmartLinkPages.mockResolvedValue(pageList);
  adPulseApiMock.getSmartLinkPage.mockResolvedValue(detail);
  adPulseApiMock.getSmartLinkPageAnalytics.mockResolvedValue(createSmartLinkAnalytics(detail.id));
  adPulseApiMock.getSmartLinkPageEvents.mockResolvedValue([]);
  adPulseApiMock.getSmartLinkPageInsights.mockResolvedValue([]);
  adPulseApiMock.getCurrentSmartLinkPageExperiment.mockResolvedValue(null);
  adPulseApiMock.listTrackingProfiles.mockResolvedValue([]);
  adPulseApiMock.saveSmartLinkPage.mockResolvedValue(detail);
}

function anotherPage(id: string, name: string) {
  const detail = createSmartLinkPageDetail({ id, name, slug: id });
  return { detail, list: { ...pageList[0], id, name, slug: id } };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

describe('SmartLinkPagesPage', () => {
  beforeAll(() => {
    HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
    HTMLDialogElement.prototype.close ??= function () { this.open = false; };
  });

  beforeEach(() => {
    vi.resetAllMocks();
    authState.token = 'token-1';
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    workspaceState.selectedWorkspace = { id: 'workspace-1', name: 'Owner Workspace', canWrite: true };
    adPulseApiMock.listTrackingProfiles.mockResolvedValue([]);
    adPulseApiMock.getSmartLinkPageEvents.mockResolvedValue([]);
    adPulseApiMock.getSmartLinkPageInsights.mockResolvedValue([]);
    adPulseApiMock.getCurrentSmartLinkPageExperiment.mockResolvedValue(null);
  });

  it('loads templates, page details, analytics, and saves edited content as a published page', async () => {
    const user = userEvent.setup();
    mockExistingPage();

    render(<SmartLinkPagesPage />);

    expect(await screen.findByRole('heading', { name: 'Launch page' })).toBeInTheDocument();
    expect(screen.getByText('Telegram launch')).toBeInTheDocument();
    expect(screen.getByText('/launch')).toBeInTheDocument();
    expect(await screen.findByText('42 visits')).toBeInTheDocument();
    expect(await screen.findByText('Attribution summary')).toBeInTheDocument();
    expect(adPulseApiMock.getSmartLinkPageTemplates).toHaveBeenCalledWith('token-1', 'workspace-1');
    expect(adPulseApiMock.getSmartLinkPage).toHaveBeenCalledWith('token-1', 'page-1', 'workspace-1');

    await user.clear(screen.getByLabelText('Page name'));
    await user.type(screen.getByLabelText('Page name'), 'Beta launch page');
    await user.clear(screen.getByLabelText('Title'));
    await user.type(screen.getByLabelText('Title'), 'Join the beta cohort');

    await user.click(screen.getByRole('button', { name: /Join Telegram/ }));
    expect(screen.getByText(/Automatic tracking is available for this destination/)).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Destination URL'));
    await user.type(screen.getByLabelText('Destination URL'), 'https://t.me/partnerbot');

    expect(screen.getByText(/This Telegram bot is not connected to AdPulse/)).toBeInTheDocument();
    expect(screen.getByText('https://api.example.com/webhooks/smart-links')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Publish/ }));

    await waitFor(() => expect(adPulseApiMock.saveSmartLinkPage).toHaveBeenCalled());
    const [token, pageId, input] = adPulseApiMock.saveSmartLinkPage.mock.calls[0] as [string, string, SaveSmartLinkPageInput];

    expect(token).toBe('token-1');
    expect(pageId).toBe('page-1');
    expect(input).toEqual(expect.objectContaining({
      name: 'Beta launch page',
      slug: 'launch',
      status: 'published',
    }));
    expect(input.variants?.[0].content?.[0]).toEqual(expect.objectContaining({
      id: 'hero-1',
      title: 'Join the beta cohort',
      primaryCtaId: 'cta-telegram',
    }));
    expect(input.variants?.[0].ctas?.[0]).toEqual(expect.objectContaining({
      id: 'cta-telegram',
      type: 'telegram_bot',
      destinationUrl: 'https://t.me/partnerbot',
      trackingEnabled: true,
      appendUtmParams: false,
    }));
    await waitFor(() => {
      expect(adPulseApiMock.getSmartLinkPageAnalytics).toHaveBeenLastCalledWith('token-1', 'page-1', 'workspace-1');
      expect(adPulseApiMock.listSmartLinkPages).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    [1.88, 'USD', '$1.88'],
    [0, 'USD', '$0.00'],
    [null, 'USD', 'n/a'],
  ])('shows A/B revenue per visitor %s in the report currency %s', async (revenuePerVisitor, currency, expected) => {
    mockExistingPage();
    const analytics = createSmartLinkAnalytics();
    adPulseApiMock.getSmartLinkPageAnalytics.mockResolvedValue({
      ...analytics, currency, byVariant: [{ ...analytics.byVariant[0]!, label: 'Variant A', revenuePerVisitor }],
    });
    render(<SmartLinkPagesPage />);

    const table = (await screen.findByRole('columnheader', { name: 'Revenue / visitor' })).closest('table') as HTMLElement;
    await waitFor(() => expect(within(table).getAllByRole('row')[1]).toHaveTextContent(expected));
    expect(table).not.toHaveTextContent('€');
  });

  it('keeps Smart Link mutations disabled for read-only guests', async () => {
    const user = userEvent.setup();
    workspaceState.selectedWorkspace = { id: 'workspace-guest', name: 'Client Workspace', canWrite: false };
    mockExistingPage();

    render(<SmartLinkPagesPage />);

    expect(await screen.findByRole('heading', { name: 'Launch page' })).toBeInTheDocument();
    expect(screen.getByText('Only the workspace owner can create or edit Smart Link Pages. Guests can view pages and analytics.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Publish/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Create profile/ })).toBeDisabled();
    expect(screen.getByLabelText('New profile name')).toBeDisabled();
    expect(screen.getByLabelText('Page name')).toBeDisabled();
    expect(screen.getByLabelText('Slug')).toBeDisabled();
    expect(screen.getByLabelText('Title')).toBeDisabled();
    expect(screen.getByLabelText('Primary CTA')).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /Join Telegram/ }));

    expect(screen.getByLabelText('Destination URL')).toBeDisabled();
    expect(screen.getByLabelText('Track this CTA')).toBeDisabled();
    expect(adPulseApiMock.saveSmartLinkPage).not.toHaveBeenCalled();
  });

  it('duplicates variants with new CTA ids and rewired hero references before publishing', async () => {
    const user = userEvent.setup();
    mockExistingPage();

    render(<SmartLinkPagesPage />);

    expect(await screen.findByRole('heading', { name: 'Launch page' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Duplicate variant/ }));
    expect(screen.getAllByText('Variant A copy').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: /Publish/ }));

    await waitFor(() => expect(adPulseApiMock.saveSmartLinkPage).toHaveBeenCalled());
    const [, , input] = adPulseApiMock.saveSmartLinkPage.mock.calls[0] as [string, string, SaveSmartLinkPageInput];
    const [originalVariant, duplicatedVariant] = input.variants || [];

    expect(input.status).toBe('published');
    expect(input.variants).toHaveLength(2);
    expect(originalVariant).toBeDefined();
    expect(duplicatedVariant).toBeDefined();

    const original = originalVariant!;
    const duplicated = duplicatedVariant!;
    const duplicatedHero = duplicated.content?.find((block): block is Extract<SmartLinkPageBlock, { type: 'hero' }> => block.type === 'hero');

    expect(duplicated).toEqual(expect.objectContaining({
      name: 'Variant A copy',
      status: 'draft',
      trafficWeight: 100,
    }));
    expect(duplicated.id).not.toBe(original.id);
    expect(duplicated.ctas?.[0].id).toBeTruthy();
    expect(duplicated.ctas?.[0].id).not.toBe(original.ctas?.[0].id);
    expect(duplicatedHero).toEqual(expect.objectContaining({
      title: 'Join the launch',
      primaryCtaId: duplicated.ctas?.[0].id,
    }));
    expect(duplicatedHero?.primaryCtaId).not.toBe(original.ctas?.[0].id);
  });

  it('creates the first page from a template and selects it for editing', async () => {
    const user = userEvent.setup();
    const createdPage = createSmartLinkPageDetail({
      id: 'page-new',
      name: 'Created launch page',
      slug: 'created-launch',
      publicUrl: 'https://pages.example.com/created-launch',
    });

    adPulseApiMock.getSmartLinkPageTemplates.mockResolvedValue(templates);
    adPulseApiMock.listSmartLinkPages
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...pageList[0], id: 'page-new', name: 'Created launch page', slug: 'created-launch' }]);
    adPulseApiMock.createSmartLinkPage.mockResolvedValue(createdPage);
    adPulseApiMock.getSmartLinkPage.mockResolvedValue(createdPage);
    adPulseApiMock.getSmartLinkPageAnalytics.mockResolvedValue(createSmartLinkAnalytics('page-new'));

    render(<SmartLinkPagesPage />);

    expect(await screen.findByText('Create your first page from a template above.')).toBeInTheDocument();
    expect(adPulseApiMock.getSmartLinkPage).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Use template' }));

    await waitFor(() => expect(adPulseApiMock.createSmartLinkPage).toHaveBeenCalledWith('token-1', { templateId: 'template-launch' }, 'workspace-1'));
    expect(await screen.findByRole('heading', { name: 'Created launch page' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open public page' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Local preview' })).toBeVisible();
    expect(adPulseApiMock.listSmartLinkPages).toHaveBeenCalledTimes(1);
    expect(adPulseApiMock.getSmartLinkPageAnalytics).toHaveBeenCalledWith('token-1', 'page-new', 'workspace-1');
  });

  it('reloads page state when the selected workspace changes', async () => {
    const clientPage = {
      ...pageList[0],
      id: 'page-2',
      name: 'Client launch page',
      slug: 'client-launch',
      publicUrl: 'https://pages.example.com/client-launch',
    };
    const ownerDetail = createSmartLinkPageDetail();
    const clientDetail = createSmartLinkPageDetail({
      id: 'page-2',
      name: 'Client launch page',
      slug: 'client-launch',
      publicUrl: 'https://pages.example.com/client-launch',
    });

    adPulseApiMock.getSmartLinkPageTemplates.mockResolvedValue(templates);
    adPulseApiMock.listTrackingProfiles.mockResolvedValue([]);
    adPulseApiMock.listSmartLinkPages
      .mockResolvedValueOnce(pageList)
      .mockResolvedValueOnce([clientPage]);
    adPulseApiMock.getSmartLinkPage.mockImplementation((_token: string, pageId: string) => Promise.resolve(pageId === 'page-2' ? clientDetail : ownerDetail));
    adPulseApiMock.getSmartLinkPageAnalytics.mockImplementation((_token: string, pageId: string) => Promise.resolve(createSmartLinkAnalytics(pageId)));

    const view = render(<SmartLinkPagesPage />);

    expect(await screen.findByRole('heading', { name: 'Launch page' })).toBeInTheDocument();
    const detailCallsBeforeSwitch = adPulseApiMock.getSmartLinkPage.mock.calls.length;

    workspaceState.selectedWorkspace = { id: 'workspace-2', name: 'Client Workspace', canWrite: true };
    view.rerender(<SmartLinkPagesPage />);

    expect(await screen.findByRole('heading', { name: 'Client launch page' })).toBeInTheDocument();
    expect(adPulseApiMock.getSmartLinkPage.mock.calls.slice(detailCallsBeforeSwitch).map((call) => call[1])).toEqual(['page-2']);
    expect(adPulseApiMock.getSmartLinkPageAnalytics).toHaveBeenLastCalledWith('token-1', 'page-2', 'workspace-2');
  });

  it('creates tracking profiles, validates provider config, and adds a reusable pixel', async () => {
    const user = userEvent.setup();
    const profile = createTrackingProfile();
    const profileWithProvider = createTrackingProfile({
      providers: [
        {
          id: 'provider-1',
          trackingProfileId: 'profile-1',
          provider: 'META_PIXEL',
          name: 'Meta Pixel',
          enabled: true,
          config: { pixelId: '123456789' },
          createdAt: '2026-04-12T10:00:00.000Z',
          updatedAt: '2026-04-12T10:00:00.000Z',
        },
      ],
    });
    mockExistingPage();
    adPulseApiMock.listTrackingProfiles
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([profile])
      .mockResolvedValueOnce([profileWithProvider]);
    adPulseApiMock.createTrackingProfile.mockResolvedValue(profile);
    adPulseApiMock.createTrackingProviderConfig.mockResolvedValue(profileWithProvider);

    render(<SmartLinkPagesPage />);

    expect(await screen.findByRole('heading', { name: 'Launch page' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('New profile name'), '  Growth pixels  ');
    await user.click(screen.getByRole('button', { name: /Create profile/ }));

    await waitFor(() => expect(adPulseApiMock.createTrackingProfile).toHaveBeenCalledWith('token-1', { name: 'Growth pixels' }, 'workspace-1'));
    await waitFor(() => expect(screen.getAllByText('Growth pixels').length).toBeGreaterThan(0));
    expect(screen.getByLabelText('New profile name')).toHaveValue('');

    await user.click(screen.getByRole('button', { name: /Add provider/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Missing required provider field: pixelId');
    expect(adPulseApiMock.createTrackingProviderConfig).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Config JSON'), { target: { value: '{"pixelId":"123456789"}' } });
    await user.click(screen.getByRole('button', { name: /Add provider/ }));

    await waitFor(() => expect(adPulseApiMock.createTrackingProviderConfig).toHaveBeenCalledWith('token-1', 'profile-1', {
      provider: 'META_PIXEL',
      name: 'Meta Pixel',
      enabled: true,
      config: { pixelId: '123456789' },
    }, 'workspace-1'));
    expect(await screen.findByText(/1 provider/)).toBeInTheDocument();
    expect(screen.getByLabelText('Config JSON')).toHaveValue(JSON.stringify({ pixelId: '' }, null, 2));
  });

  it('toggles and removes existing tracking providers through profile APIs', async () => {
    const user = userEvent.setup();
    const provider = {
      id: 'provider-1',
      trackingProfileId: 'profile-1',
      provider: 'META_PIXEL' as const,
      name: 'Meta Pixel',
      enabled: true,
      config: { pixelId: '123456789' },
      createdAt: '2026-04-12T10:00:00.000Z',
      updatedAt: '2026-04-12T10:00:00.000Z',
    };
    const enabledProfile = createTrackingProfile({ providers: [provider] });
    const disabledProfile = createTrackingProfile({ providers: [{ ...provider, enabled: false }] });
    const emptyProfile = createTrackingProfile();
    mockExistingPage(createSmartLinkPageDetail({ trackingProfileId: 'profile-1' }));
    adPulseApiMock.listTrackingProfiles
      .mockResolvedValueOnce([enabledProfile])
      .mockResolvedValueOnce([disabledProfile])
      .mockResolvedValueOnce([emptyProfile]);
    adPulseApiMock.updateTrackingProviderConfig.mockResolvedValue(disabledProfile);
    adPulseApiMock.deleteTrackingProviderConfig.mockResolvedValue(emptyProfile);

    render(<SmartLinkPagesPage />);

    expect(await screen.findByText(/1 provider/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Enabled' })).toBeChecked();

    await user.click(screen.getByRole('checkbox', { name: 'Enabled' }));

    await waitFor(() => expect(adPulseApiMock.updateTrackingProviderConfig).toHaveBeenCalledWith('token-1', 'provider-1', { enabled: false }, 'workspace-1'));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Enabled' })).not.toBeChecked());

    await user.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(adPulseApiMock.deleteTrackingProviderConfig).toHaveBeenCalledWith('token-1', 'provider-1', 'workspace-1'));
    expect(await screen.findByText(/0 providers/)).toBeInTheDocument();
  });

  it('selects the first CTA for editing when a page variant has no blocks', async () => {
    const detail = createSmartLinkPageDetail();
    detail.variants = [{
      ...detail.variants[0],
      content: [],
    }];
    mockExistingPage(detail);

    render(<SmartLinkPagesPage />);

    expect(await screen.findByRole('heading', { name: 'Launch page' })).toBeInTheDocument();
    expect(screen.getByLabelText('Label')).toHaveValue('Join Telegram');
    expect(screen.getByText(/Automatic tracking is available for this destination/)).toBeInTheDocument();
    expect(screen.queryByText('Select a block or CTA to edit it.')).not.toBeInTheDocument();
  });

  it('removes deleted CTA references from blocks before saving', async () => {
    const user = userEvent.setup();
    const detail = createSmartLinkPageDetail();
    const variant = detail.variants[0];
    detail.variants = [{
      ...variant,
      content: [
        variant.content[0],
        {
          id: 'button-group-1',
          type: 'buttonGroup',
          ctaIds: ['cta-telegram'],
        },
      ],
    }];
    mockExistingPage(detail);

    render(<SmartLinkPagesPage />);

    expect(await screen.findByRole('heading', { name: 'Launch page' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Join Telegram/ }));
    await user.click(screen.getByRole('button', { name: 'Remove CTA' }));
    await user.click(screen.getByRole('button', { name: /Publish/ }));

    await waitFor(() => expect(adPulseApiMock.saveSmartLinkPage).toHaveBeenCalled());
    const [, , input] = adPulseApiMock.saveSmartLinkPage.mock.calls[0] as [string, string, SaveSmartLinkPageInput];
    const [savedVariant] = input.variants || [];
    const savedHero = savedVariant?.content?.find((block): block is Extract<SmartLinkPageBlock, { type: 'hero' }> => block.type === 'hero');
    const savedButtonGroup = savedVariant?.content?.find((block): block is Extract<SmartLinkPageBlock, { type: 'buttonGroup' }> => block.type === 'buttonGroup');

    expect(savedVariant?.ctas).toEqual([]);
    expect(savedHero?.primaryCtaId).toBeUndefined();
    expect(savedButtonGroup?.ctaIds).toEqual([]);
  });

  it('edits structured blocks and preserves their payload when publishing', async () => {
    const user = userEvent.setup();
    const detail = createSmartLinkPageDetail();
    const variant = detail.variants[0];
    detail.variants = [{
      ...variant,
      content: [
        variant.content[0],
        {
          id: 'image-1',
          type: 'image',
          url: 'https://cdn.example.com/old.png',
          alt: 'Old landing page screenshot',
        },
        {
          id: 'button-group-1',
          type: 'buttonGroup',
          ctaIds: ['cta-telegram'],
        },
        {
          id: 'proof-1',
          type: 'socialProof',
          items: [{ text: 'Old proof point' }],
        },
        {
          id: 'spacer-1',
          type: 'spacer',
          size: 'sm',
        },
      ],
      ctas: [
        variant.ctas[0],
        {
          id: 'cta-discord',
          label: 'Join Discord',
          type: 'discord_invite',
          destinationUrl: 'https://discord.gg/adpulse',
          trackingEnabled: true,
          appendUtmParams: true,
          openInNewTab: true,
          createdAt: '2026-04-12T10:00:00.000Z',
          updatedAt: '2026-04-12T10:00:00.000Z',
        },
      ],
    }];
    mockExistingPage(detail);

    render(<SmartLinkPagesPage />);

    expect(await screen.findByRole('heading', { name: 'Launch page' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /2\. image/i }));
    await user.clear(screen.getByLabelText('Image URL'));
    await user.type(screen.getByLabelText('Image URL'), 'https://cdn.example.com/new.png');
    await user.clear(screen.getByLabelText('Alt text'));
    await user.type(screen.getByLabelText('Alt text'), 'Screenshot of the beta landing page');

    await user.click(screen.getByRole('button', { name: /3\. Buttons/ }));
    await user.selectOptions(screen.getByLabelText('CTA buttons'), ['cta-telegram', 'cta-discord']);

    await user.click(screen.getByRole('button', { name: /4\. Testimonials/ }));
    await user.clear(screen.getByLabelText('Proof text'));
    await user.type(screen.getByLabelText('Proof text'), 'Booked 12 sales calls from the waitlist.');
    await user.type(screen.getByLabelText('Author'), 'Growth lead');

    await user.click(screen.getByRole('button', { name: /5\. Space/ }));
    await user.selectOptions(screen.getByLabelText('Spacer size'), 'lg');

    await user.click(screen.getByRole('button', { name: /Publish/ }));

    await waitFor(() => expect(adPulseApiMock.saveSmartLinkPage).toHaveBeenCalled());
    const [, , input] = adPulseApiMock.saveSmartLinkPage.mock.calls[0] as [string, string, SaveSmartLinkPageInput];
    const savedContent = input.variants?.[0].content || [];

    expect(savedContent.find((block) => block.id === 'image-1')).toEqual(expect.objectContaining({
      type: 'image',
      url: 'https://cdn.example.com/new.png',
      alt: 'Screenshot of the beta landing page',
    }));
    expect(savedContent.find((block) => block.id === 'button-group-1')).toEqual(expect.objectContaining({
      type: 'buttonGroup',
      ctaIds: ['cta-telegram', 'cta-discord'],
    }));
    expect(savedContent.find((block) => block.id === 'proof-1')).toEqual(expect.objectContaining({
      type: 'socialProof',
      items: [{ text: 'Booked 12 sales calls from the waitlist.', author: 'Growth lead' }],
    }));
    expect(savedContent.find((block) => block.id === 'spacer-1')).toEqual(expect.objectContaining({
      type: 'spacer',
      size: 'lg',
    }));
  });

  it('updates the rail and loads the remaining page after archiving', async () => {
    const user = userEvent.setup();
    const remainingPage = {
      ...pageList[0],
      id: 'page-2',
      name: 'Retargeting page',
      slug: 'retargeting',
      publicUrl: 'https://pages.example.com/retargeting',
    };
    const archivedDetail = createSmartLinkPageDetail();
    const remainingDetail = createSmartLinkPageDetail({
      id: 'page-2',
      name: 'Retargeting page',
      slug: 'retargeting',
      publicUrl: 'https://pages.example.com/retargeting',
    });

    adPulseApiMock.getSmartLinkPageTemplates.mockResolvedValue(templates);
    adPulseApiMock.listSmartLinkPages
      .mockResolvedValueOnce([...pageList, remainingPage])
      .mockResolvedValueOnce([remainingPage]);
    adPulseApiMock.getSmartLinkPage.mockImplementation((_token: string, pageId: string) => Promise.resolve(pageId === 'page-2' ? remainingDetail : archivedDetail));
    adPulseApiMock.getSmartLinkPageAnalytics.mockImplementation((_token: string, pageId: string) => Promise.resolve(createSmartLinkAnalytics(pageId)));
    adPulseApiMock.archiveSmartLinkPage.mockResolvedValue({ success: true, revision: 1 });

    render(<SmartLinkPagesPage />);

    expect(await screen.findByRole('heading', { name: 'Launch page' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Archive/ }));

    await waitFor(() => expect(adPulseApiMock.archiveSmartLinkPage).toHaveBeenCalledWith('token-1', 'page-1', 0, 'workspace-1'));
    expect(await screen.findByRole('heading', { name: 'Retargeting page' })).toBeInTheDocument();
    expect(adPulseApiMock.listSmartLinkPages).toHaveBeenCalledTimes(1);
    expect(adPulseApiMock.getSmartLinkPage).toHaveBeenLastCalledWith('token-1', 'page-2', 'workspace-1');
    expect(adPulseApiMock.getSmartLinkPageAnalytics).toHaveBeenLastCalledWith('token-1', 'page-2', 'workspace-1');
  });

  it('saves with the selected page status, so saving a published page keeps it online', async () => {
    const user = userEvent.setup();
    mockExistingPage();
    adPulseApiMock.saveSmartLinkPage.mockImplementation((_token, _id, input: SaveSmartLinkPageInput) =>
      Promise.resolve(createSmartLinkPageDetail({ status: input.status })));
    render(<SmartLinkPagesPage />);
    await screen.findByRole('heading', { name: 'Launch page' });

    for (const status of ['published', 'archived']) {
      await user.selectOptions(screen.getByLabelText('Page status'), status);
      await user.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(adPulseApiMock.saveSmartLinkPage).toHaveBeenLastCalledWith('token-1', 'page-1', expect.objectContaining({ status }), 'workspace-1'));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    }
  });

  it('surfaces save failures without refreshing stale page or analytics data', async () => {
    const user = userEvent.setup();
    const saveError = new Error('Slug is already taken');
    mockExistingPage();
    adPulseApiMock.saveSmartLinkPage.mockRejectedValueOnce(saveError);

    render(<SmartLinkPagesPage />);

    expect(await screen.findByRole('heading', { name: 'Launch page' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Slug is already taken');
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(saveError, { area: 'smart_link_page_save', pageId: 'page-1' });
    expect(adPulseApiMock.listSmartLinkPages).toHaveBeenCalledTimes(1);
    expect(adPulseApiMock.getSmartLinkPageAnalytics).toHaveBeenCalledTimes(1);
  });

  it('keeps unsaved edits after a revision conflict', async () => {
    const user = userEvent.setup();
    mockExistingPage();
    adPulseApiMock.getSmartLinkPage.mockResolvedValue(createSmartLinkPageDetail({ revision: 3 }));
    adPulseApiMock.saveSmartLinkPage.mockRejectedValueOnce(
      new Error('This Smart Page changed in another session. Your edits are still here.'),
    );
    render(<SmartLinkPagesPage />);
    const name = await screen.findByLabelText('Page name');
    await user.clear(name);
    await user.type(name, 'Draft from this session');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Your edits are still here');
    expect(name).toHaveValue('Draft from this session');
    expect(adPulseApiMock.saveSmartLinkPage).toHaveBeenCalledWith(
      'token-1', 'page-1', expect.objectContaining({ name: 'Draft from this session', revision: 3 }), 'workspace-1',
    );
  });

  it('surfaces selected page detail failures without rendering stale editor controls', async () => {
    const detailError = new Error('Unable to load selected page');
    adPulseApiMock.getSmartLinkPageTemplates.mockResolvedValue(templates);
    adPulseApiMock.listSmartLinkPages.mockResolvedValue(pageList);
    adPulseApiMock.getSmartLinkPage.mockRejectedValue(detailError);
    adPulseApiMock.getSmartLinkPageAnalytics.mockResolvedValue(createSmartLinkAnalytics());

    render(<SmartLinkPagesPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load selected page');
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(detailError, { area: 'smart_link_page_detail_load', pageId: 'page-1' });
    expect(screen.queryByLabelText('Page name')).not.toBeInTheDocument();
  });

  it('surfaces create failures without selecting a nonexistent page', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getSmartLinkPageTemplates.mockResolvedValue(templates);
    adPulseApiMock.listSmartLinkPages.mockResolvedValue([]);
    adPulseApiMock.createSmartLinkPage.mockRejectedValue('template temporarily unavailable');

    render(<SmartLinkPagesPage />);

    expect(await screen.findByText('Create your first page from a template above.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use template' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to create page');
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith('template temporarily unavailable', {
      area: 'smart_link_page_create',
      templateId: 'template-launch',
    });
    expect(adPulseApiMock.getSmartLinkPage).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Page name')).not.toBeInTheDocument();
  });

  it('surfaces initial load failures and reports them to telemetry', async () => {
    const loadError = new Error('Smart Link Pages are unavailable');
    adPulseApiMock.getSmartLinkPageTemplates.mockResolvedValue(templates);
    adPulseApiMock.listSmartLinkPages.mockRejectedValue(loadError);

    render(<SmartLinkPagesPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Smart Link Pages are unavailable');
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(loadError, { area: 'smart_link_pages_load' });
  });
  it('joins duplicate and renamed labels by ID, showing zero and unavailable metrics differently', async () => {
    const user = userEvent.setup();
    const detail = createSmartLinkPageDetail();
    const [original] = detail.variants;
    detail.variants = [original, { ...original, id: 'variant-2', content: [], ctas: [] },
      { ...original, id: 'variant-3', content: [], ctas: [] }, { ...original, id: 'variant-4', content: [], ctas: [] }];
    mockExistingPage(detail);
    const analytics = createSmartLinkAnalytics();
    const [row] = analytics.byVariant;
    analytics.byVariant = [
      { ...row, variantId: 'variant-2', visits: 8 },
      row,
      { ...row, variantId: 'variant-3', visits: 0, ctr: 0, payments: 0, revenuePerVisitor: 0 },
      { ...row, variantId: undefined, visits: 99 },
    ];
    adPulseApiMock.getSmartLinkPageAnalytics.mockResolvedValue(analytics);

    render(<SmartLinkPagesPage />);
    const table = (await screen.findByRole('columnheader', { name: 'Revenue / visitor' })).closest('table')!;
    const cells = (index: number) => within(within(table).getAllByRole('row')[index]).getAllByRole('cell');
    await waitFor(() => expect(cells(1)[2]).toHaveTextContent(/^42$/));
    expect(cells(2)[2]).toHaveTextContent(/^8$/);
    expect(cells(3)[2]).toHaveTextContent(/^0$/);
    expect(cells(4)[2]).toHaveTextContent('n/a');

    fireEvent.change(screen.getByLabelText('Variant name'), { target: { value: 'Renamed before save' } });
    expect(cells(1)[0]).toHaveTextContent('Renamed before save');
    expect(cells(1)[2]).toHaveTextContent(/^42$/);
    await user.click(screen.getByRole('button', { name: 'Save' }));
  });

  it('never exposes old commands during rapid selection and allows edits after analytics fail', async () => {
    const user = userEvent.setup();
    const second = anotherPage('page-2', 'Retargeting page');
    const third = anotherPage('page-3', 'Third page');
    const lateDetail = deferred<SmartLinkPageDetail>();
    const lateInsights = deferred<[]>();
    mockExistingPage();
    adPulseApiMock.listSmartLinkPages.mockResolvedValue([...pageList, second.list, third.list]);
    adPulseApiMock.getSmartLinkPage.mockImplementation((_token, id) => {
      if (id === second.detail.id) return lateDetail.promise;
      return Promise.resolve(id === third.detail.id ? third.detail : createSmartLinkPageDetail());
    });
    adPulseApiMock.getSmartLinkPageInsights.mockImplementation((_token, id) => id === 'page-1'
      ? lateInsights.promise : Promise.reject(new Error('Insight service is down')));
    adPulseApiMock.getSmartLinkPageAnalytics.mockImplementation((_token, id) => id === 'page-3'
      ? Promise.reject(new Error('Analytics service is down')) : Promise.resolve(createSmartLinkAnalytics(id)));

    render(<SmartLinkPagesPage />);
    await screen.findByDisplayValue('Launch page');
    await user.click(screen.getByRole('button', { name: /Retargeting page/ }));
    for (const command of ['Save', 'Publish', 'Archive', 'Duplicate']) {
      expect(screen.queryByRole('button', { name: command })).not.toBeInTheDocument();
    }
    await user.click(screen.getByRole('button', { name: /Third page/ }));
    await screen.findByDisplayValue('Third page');
    expect(await screen.findByText('Recorded event activity unavailable.')).toBeInTheDocument();
    expect(await screen.findByText('Page analytics unavailable.')).toBeInTheDocument();
    await act(async () => {
      lateDetail.resolve(second.detail);
      lateInsights.resolve([]);
    });
    expect(screen.getByLabelText('Page name')).toHaveValue('Third page');
    adPulseApiMock.saveSmartLinkPage.mockResolvedValue({ ...third.detail, status: 'published' });
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    expect(adPulseApiMock.saveSmartLinkPage).toHaveBeenCalledExactlyOnceWith(
      'token-1', 'page-3', expect.objectContaining({ status: 'published' }), 'workspace-1',
    );
  });

  it('preserves the draft when a page switch is cancelled and saves with refreshed auth', async () => {
    const user = userEvent.setup();
    const second = anotherPage('page-2', 'Retargeting page');
    mockExistingPage();
    adPulseApiMock.listSmartLinkPages.mockResolvedValue([...pageList, second.list]);
    adPulseApiMock.getSmartLinkPage.mockImplementation((_token, id) =>
      Promise.resolve(id === second.detail.id ? second.detail : createSmartLinkPageDetail()));
    const view = render(<SmartLinkPagesPage />);
    await screen.findByDisplayValue('Launch page');
    fireEvent.change(screen.getByLabelText('Page name'), { target: { value: 'Unsaved name' } });
    await user.click(screen.getByRole('button', { name: /Retargeting page/ }));
    const dialog = screen.getByRole('dialog', { name: 'Unsaved changes' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    authState.token = 'refreshed';
    view.rerender(<SmartLinkPagesPage />);
    expect(screen.getByLabelText('Page name')).toHaveValue('Unsaved name');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(adPulseApiMock.saveSmartLinkPage).toHaveBeenCalledWith(
      'refreshed', 'page-1', expect.objectContaining({ name: 'Unsaved name' }), 'workspace-1',
    );
  });

  it.each(['Save', 'Publish', 'Duplicate', 'Archive'] as const)('scopes an in-flight %s to its origin without commandeering the new selection', async (command) => {
    const user = userEvent.setup();
    const second = anotherPage('page-2', 'Retargeting page');
    const first = createSmartLinkPageDetail({ status: 'published' });
    const mutation = deferred<SmartLinkPageDetail | { success: boolean }>();
    mockExistingPage(first);
    adPulseApiMock.listSmartLinkPages.mockResolvedValue([{ ...pageList[0], status: 'published' }, second.list]);
    adPulseApiMock.getSmartLinkPage.mockImplementation((_token, id) => Promise.resolve(id === 'page-1' ? first : second.detail));
    const action = {
      Save: adPulseApiMock.saveSmartLinkPage,
      Publish: adPulseApiMock.saveSmartLinkPage,
      Duplicate: adPulseApiMock.duplicateSmartLinkPage,
      Archive: adPulseApiMock.archiveSmartLinkPage,
    }[command];
    action.mockReturnValueOnce(mutation.promise);
    render(<SmartLinkPagesPage />);
    await screen.findByDisplayValue('Launch page');
    await user.click(screen.getByRole('button', { name: command }));
    expect(action).toHaveBeenCalledTimes(1);
    expect(action.mock.calls[0][1]).toBe('page-1');
    if (command === 'Duplicate') expect(action).toHaveBeenCalledWith('token-1', 'page-1', 'workspace-1', first.revision);
    else expect(action.mock.calls[0][action.mock.calls[0].length - 1]).toBe('workspace-1');
    await user.click(screen.getByRole('button', { name: /Retargeting page/ }));
    await screen.findByDisplayValue('Retargeting page');
    for (const name of ['Save', 'Publish', 'Archive', 'Duplicate']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
      await user.click(screen.getByRole('button', { name }));
    }
    expect(action).toHaveBeenCalledTimes(1);

    await act(async () => mutation.resolve(command === 'Archive' ? { success: true }
      : command === 'Duplicate' ? createSmartLinkPageDetail({ id: 'copied', name: 'Launch page copy' })
        : { ...first, name: 'Saved origin' }));
    expect(screen.getByLabelText('Page name')).toHaveValue('Retargeting page');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('ignores a duplicate result from a previous workspace even if IDs collide', async () => {
    const user = userEvent.setup();
    mockExistingPage();
    const mutation = deferred<SmartLinkPageDetail>();
    adPulseApiMock.duplicateSmartLinkPage.mockReturnValue(mutation.promise);
    const client = anotherPage('page-1', 'Client page');
    adPulseApiMock.listSmartLinkPages.mockResolvedValueOnce(pageList).mockResolvedValueOnce([client.list]);
    adPulseApiMock.getSmartLinkPage.mockResolvedValueOnce(createSmartLinkPageDetail()).mockResolvedValueOnce(client.detail);
    const view = render(<SmartLinkPagesPage />);
    await screen.findByDisplayValue('Launch page');
    await user.click(screen.getByRole('button', { name: 'Duplicate' }));
    workspaceState.selectedWorkspace = { id: 'workspace-2', name: 'Client Workspace', canWrite: true };
    view.rerender(<SmartLinkPagesPage />);
    await screen.findByDisplayValue('Client page');
    await act(async () => mutation.resolve(createSmartLinkPageDetail({ id: 'copy', name: 'Private copy' })));
    expect(screen.getByLabelText('Page name')).toHaveValue('Client page');
    expect(screen.queryByText('Private copy')).not.toBeInTheDocument();
    expect(adPulseApiMock.getSmartLinkPage).toHaveBeenLastCalledWith('token-1', 'page-1', 'workspace-2');
  });

  it('leaves a published page unchanged when archive confirmation is cancelled', async () => {
    const user = userEvent.setup();
    mockExistingPage(createSmartLinkPageDetail({ status: 'published' }));
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    adPulseApiMock.archiveSmartLinkPage.mockResolvedValue({ success: true, revision: 1 });
    render(<SmartLinkPagesPage />);
    await screen.findByDisplayValue('Launch page');
    const archive = screen.getByRole('button', { name: 'Archive' });
    await user.click(archive);
    expect(window.confirm).toHaveBeenLastCalledWith(expect.stringMatching(/Launch page.*public landing page will go offline/));
    expect(adPulseApiMock.archiveSmartLinkPage).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Page status')).toHaveValue('published');
    await user.click(archive);
    expect(adPulseApiMock.archiveSmartLinkPage).toHaveBeenCalledExactlyOnceWith('token-1', 'page-1', 0, 'workspace-1');
    await waitFor(() => expect(screen.getByLabelText('Page status')).toHaveValue('archived'));
  });

});
