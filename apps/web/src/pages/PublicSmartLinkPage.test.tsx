import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MouseEvent } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PublicSmartLinkPage } from './PublicSmartLinkPage';

const {
  renderPublicSmartLinkPageMock,
  ensureSmartPageVisitorIdMock,
  ensureSmartPageSessionIdMock,
  getStoredVariantIdMock,
  setStoredVariantIdMock,
  dispatchSmartPageBrowserEventMock,
  installSmartPageTrackingMock,
  sendSmartPageEventMock,
} = vi.hoisted(() => ({
  renderPublicSmartLinkPageMock: vi.fn(),
  ensureSmartPageVisitorIdMock: vi.fn(),
  ensureSmartPageSessionIdMock: vi.fn(),
  getStoredVariantIdMock: vi.fn(),
  setStoredVariantIdMock: vi.fn(),
  dispatchSmartPageBrowserEventMock: vi.fn(),
  installSmartPageTrackingMock: vi.fn(),
  sendSmartPageEventMock: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  adPulseApi: {
    renderPublicSmartLinkPage: renderPublicSmartLinkPageMock,
  },
}));

vi.mock('../lib/smartPages', () => ({
  ensureSmartPageVisitorId: ensureSmartPageVisitorIdMock,
  ensureSmartPageSessionId: ensureSmartPageSessionIdMock,
  getStoredVariantId: getStoredVariantIdMock,
  setStoredVariantId: setStoredVariantIdMock,
}));

vi.mock('../lib/smartPageTracking', () => ({
  smartPageBrowserLocation: () => ({ currentUrl: window.location.href, referrer: document.referrer ? new URL(document.referrer).origin : null }),
  dispatchSmartPageBrowserEvent: dispatchSmartPageBrowserEventMock,
  installSmartPageTracking: installSmartPageTrackingMock,
  sendSmartPageEvent: sendSmartPageEventMock,
}));

vi.mock('../components/smartPages/SmartLinkPageRenderer', () => ({
  SmartLinkPageRenderer: ({
    blocks,
    ctasById,
  }: {
    blocks: Array<{ id: string; type: string }>;
    ctasById: Map<string, { href: string; label: string; openInNewTab: boolean; onClick: (event: MouseEvent<HTMLAnchorElement>) => void }>;
  }) => (
    <div>
      <div>Rendered blocks: {blocks.length}</div>
      {Array.from(ctasById.values()).map((cta) => (
        <a href={cta.href} key={cta.label} onClick={cta.onClick} target={cta.openInNewTab ? '_blank' : undefined}>
          {cta.label}
        </a>
      ))}
    </div>
  ),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, reject, resolve };
}

describe('PublicSmartLinkPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.pushState({}, '', '/');
    Object.defineProperty(document, 'referrer', {
      configurable: true,
      value: '',
    });
    ensureSmartPageVisitorIdMock.mockReturnValue('visitor-1');
    ensureSmartPageSessionIdMock.mockReturnValue('session-1');
    getStoredVariantIdMock.mockReturnValue(null);
    dispatchSmartPageBrowserEventMock.mockReturnValue({});
    sendSmartPageEventMock.mockResolvedValue(undefined);
  });

  it('loads the public page and persists the assigned variant id', async () => {
    renderPublicSmartLinkPageMock.mockResolvedValue({
      page: {
        id: 'page-1',
        name: 'Launch Page',
        slug: 'launch-page',
        publicUrl: 'https://pages.example/p/launch-page',
      },
      visit: {
        id: 'visit-1',
        visitorId: 'visitor-1',
        sessionId: 'session-1',
        clickId: 'apc_visit_1',
        proof: 'proof-1',
      },
      selectedVariant: {
        id: 'variant-a',
        name: 'Variant A',
        content: [{ id: 'block-1', type: 'text', content: 'Hello' }],
        ctas: [],
      },
      tracking: null,
    });

    render(
      <MemoryRouter initialEntries={['/p/launch-page']}>
        <Routes>
          <Route element={<PublicSmartLinkPage />} path="/p/:pageSlug" />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Rendered blocks: 1')).toBeInTheDocument();
    // Visitors must not learn which test variant they see.
    expect(screen.queryByText(/Variant/)).not.toBeInTheDocument();
    expect(renderPublicSmartLinkPageMock).toHaveBeenCalledWith('launch-page', expect.objectContaining({
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      selectedVariantId: null,
      referrer: null,
    }));
    expect(setStoredVariantIdMock).toHaveBeenCalledWith('launch-page', 'variant-a');
    await waitFor(() => expect(document.title).toBe('Launch Page'));
  });

  it('shows a not-found state without creating visitor state when the route has no page slug', async () => {
    render(
      <MemoryRouter initialEntries={['/p']}>
        <Routes>
          <Route element={<PublicSmartLinkPage />} path="/p" />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Page unavailable')).toBeInTheDocument();
    expect(screen.getByText('Page not found')).toBeInTheDocument();
    expect(renderPublicSmartLinkPageMock).not.toHaveBeenCalled();
    expect(ensureSmartPageVisitorIdMock).not.toHaveBeenCalled();
    expect(ensureSmartPageSessionIdMock).not.toHaveBeenCalled();
  });

  it('ignores a completed render request after unmounting the public page', async () => {
    const request = deferred<Awaited<ReturnType<typeof renderPublicSmartLinkPageMock>>>();
    renderPublicSmartLinkPageMock.mockReturnValueOnce(request.promise);

    const { unmount } = render(
      <MemoryRouter initialEntries={['/p/slow-page']}>
        <Routes>
          <Route element={<PublicSmartLinkPage />} path="/p/:pageSlug" />
        </Routes>
      </MemoryRouter>,
    );

    unmount();

    await act(async () => {
      request.resolve({
        page: {
          id: 'page-slow',
          name: 'Slow Page',
          slug: 'slow-page',
          publicUrl: 'https://pages.example/p/slow-page',
        },
        visit: {
          id: 'visit-slow',
          visitorId: 'visitor-1',
          sessionId: 'session-1',
          clickId: 'apc_visit_slow',
          proof: 'proof-slow',
        },
        selectedVariant: {
          id: 'variant-slow',
          name: 'Variant Slow',
          content: [],
          ctas: [],
        },
        tracking: null,
      });
      await request.promise;
    });

    expect(setStoredVariantIdMock).not.toHaveBeenCalled();
    expect(installSmartPageTrackingMock).not.toHaveBeenCalled();
    expect(dispatchSmartPageBrowserEventMock).not.toHaveBeenCalled();
  });

  it('passes visit context and tracked CTA targets into the renderer', async () => {
    Object.defineProperty(document, 'referrer', {
      configurable: true,
      value: 'https://ads.example/click-1',
    });
    window.history.pushState({}, '', '/p/tracked-page?utm_source=meta');
    renderPublicSmartLinkPageMock.mockResolvedValue({
      page: {
        id: 'page-2',
        name: 'Tracked Page',
        slug: 'tracked-page',
        publicUrl: 'https://pages.example/p/tracked-page',
      },
      visit: {
        id: 'visit-2',
        visitorId: 'visitor-1',
        sessionId: 'session-1',
        clickId: 'apc_visit_2',
        proof: 'proof-2',
      },
      selectedVariant: {
        id: 'variant-b',
        name: 'Variant B',
        content: [{ id: 'hero-1', type: 'hero', title: 'Launch', primaryCtaId: 'cta-primary' }],
        ctas: [
          {
            id: 'cta-primary',
            label: 'Start trial',
            redirectUrl: 'https://checkout.example/start?visit=visit-2',
            openInNewTab: true,
          },
          {
            id: 'cta-secondary',
            label: 'Read more',
            redirectUrl: 'https://example.com/read',
            openInNewTab: false,
          },
        ],
      },
      tracking: null,
    });

    render(
      <MemoryRouter initialEntries={['/p/tracked-page']}>
        <Routes>
          <Route element={<PublicSmartLinkPage />} path="/p/:pageSlug" />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('link', { name: 'Start trial' })).toHaveAttribute(
      'href',
      'https://checkout.example/start?visit=visit-2',
    );
    expect(screen.getByRole('link', { name: 'Start trial' })).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('link', { name: 'Read more' })).not.toHaveAttribute('target');
    expect(renderPublicSmartLinkPageMock).toHaveBeenCalledWith('tracked-page', {
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      selectedVariantId: null,
      currentUrl: expect.stringContaining('/p/tracked-page?utm_source=meta'),
      referrer: 'https://ads.example',
    });
  });

  it('records CTA clicks server-side with visit context before opening a new tab', async () => {
    const openMock = vi.spyOn(window, 'open').mockImplementation(() => null);
    renderPublicSmartLinkPageMock.mockResolvedValue({
      page: {
        id: 'page-2',
        name: 'Tracked Page',
        slug: 'tracked-page',
        publicUrl: 'https://pages.example/p/tracked-page',
      },
      visit: {
        id: 'visit-2',
        visitorId: 'visitor-1',
        sessionId: 'session-1',
        clickId: 'apc_visit_2',
        proof: 'proof-2',
      },
      selectedVariant: {
        id: 'variant-b',
        name: 'Variant B',
        content: [{ id: 'hero-1', type: 'hero', title: 'Launch', primaryCtaId: 'cta-primary' }],
        ctas: [
          {
            id: 'cta-primary',
            label: 'Start trial',
            type: 'external_url',
            redirectUrl: 'https://checkout.example/start?visit=visit-2',
            openInNewTab: true,
          },
        ],
      },
      tracking: { providers: [], eventMappings: {} },
    });

    render(
      <MemoryRouter initialEntries={['/p/tracked-page']}>
        <Routes>
          <Route element={<PublicSmartLinkPage />} path="/p/:pageSlug" />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('link', { name: 'Start trial' }));

    expect(dispatchSmartPageBrowserEventMock).toHaveBeenCalledWith(expect.anything(), 'ADPULSE_CTA_CLICK', {
      ctaId: 'cta-primary',
      ctaType: 'external_url',
    });
    expect(dispatchSmartPageBrowserEventMock).toHaveBeenCalledWith(expect.anything(), 'ADPULSE_REDIRECT', {
      ctaId: 'cta-primary',
      ctaType: 'external_url',
    });
    expect(sendSmartPageEventMock).toHaveBeenCalledWith('tracked-page', {
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      visitId: 'visit-2',
      visitProof: 'proof-2',
      variantId: 'variant-b',
      clickId: 'apc_visit_2',
      eventName: 'ADPULSE_CTA_CLICK',
      providerDispatchStatus: {},
      metadata: {
        ctaId: 'cta-primary',
        ctaType: 'external_url',
      },
    });
    expect(openMock).toHaveBeenCalledWith('https://checkout.example/start?visit=visit-2', '_blank', 'noopener,noreferrer');

    openMock.mockRestore();
  });

  it('falls back to visitor/session ids for CTA events when the render response has no visit record', async () => {
    const openMock = vi.spyOn(window, 'open').mockImplementation(() => null);
    renderPublicSmartLinkPageMock.mockResolvedValue({
      page: {
        id: 'page-3',
        name: 'Visitless Page',
        slug: 'visitless-page',
        publicUrl: 'https://pages.example/p/visitless-page',
      },
      visit: null,
      selectedVariant: {
        id: 'variant-c',
        name: 'Variant C',
        content: [{ id: 'hero-1', type: 'hero', title: 'Launch', primaryCtaId: 'cta-primary' }],
        ctas: [
          {
            id: 'cta-primary',
            label: 'Start trial',
            type: 'external_url',
            redirectUrl: 'https://checkout.example/start',
            openInNewTab: true,
          },
          {
            id: 'cta-anchor',
            label: 'Jump to details',
            type: 'section_anchor',
            redirectUrl: '#details',
            openInNewTab: false,
          },
        ],
      },
      tracking: { providers: [], eventMappings: {} },
    });

    render(
      <MemoryRouter initialEntries={['/p/visitless-page']}>
        <Routes>
          <Route element={<PublicSmartLinkPage />} path="/p/:pageSlug" />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByRole('link', { name: 'Start trial' });

    expect(dispatchSmartPageBrowserEventMock).toHaveBeenCalledWith(expect.anything(), 'ADPULSE_PAGE_VIEW', expect.objectContaining({
      visitId: null,
      clickId: null,
    }));

    fireEvent.click(screen.getByRole('link', { name: 'Jump to details' }));
    expect(dispatchSmartPageBrowserEventMock).toHaveBeenCalledTimes(1);
    expect(sendSmartPageEventMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('link', { name: 'Start trial' }));

    expect(sendSmartPageEventMock).toHaveBeenCalledWith('visitless-page', {
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      visitId: null,
      visitProof: null,
      variantId: 'variant-c',
      clickId: null,
      eventName: 'ADPULSE_CTA_CLICK',
      providerDispatchStatus: {},
      metadata: {
        ctaId: 'cta-primary',
        ctaType: 'external_url',
      },
    });
    expect(openMock).toHaveBeenCalledWith('https://checkout.example/start', '_blank', 'noopener,noreferrer');

    openMock.mockRestore();
  });

  it('does not double-post CTA events when the backend redirect already records the click', async () => {
    const openMock = vi.spyOn(window, 'open').mockImplementation(() => null);
    renderPublicSmartLinkPageMock.mockResolvedValue({
      page: {
        id: 'page-2',
        name: 'Tracked Page',
        slug: 'tracked-page',
        publicUrl: 'https://pages.example/p/tracked-page',
      },
      visit: {
        id: 'visit-2',
        visitorId: 'visitor-1',
        sessionId: 'session-1',
        clickId: 'apc_visit_2',
        proof: 'proof-2',
      },
      selectedVariant: {
        id: 'variant-b',
        name: 'Variant B',
        content: [{ id: 'hero-1', type: 'hero', title: 'Launch', primaryCtaId: 'cta-primary' }],
        ctas: [
          {
            id: 'cta-primary',
            label: 'Start trial',
            type: 'external_url',
            redirectUrl: 'https://api.example.com/r/page-cta/cta-primary?visitId=visit-2&visitProof=proof-2',
            openInNewTab: true,
          },
        ],
      },
      tracking: { providers: [], eventMappings: {} },
    });

    render(
      <MemoryRouter initialEntries={['/p/tracked-page']}>
        <Routes>
          <Route element={<PublicSmartLinkPage />} path="/p/:pageSlug" />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('link', { name: 'Start trial' }));

    expect(sendSmartPageEventMock).not.toHaveBeenCalled();
    expect(openMock).toHaveBeenCalledWith(
      'https://api.example.com/r/page-cta/cta-primary?visitId=visit-2&visitProof=proof-2',
      '_blank',
      'noopener,noreferrer',
    );

    openMock.mockRestore();
  });

  it('shows an unavailable state when the public page request fails', async () => {
    renderPublicSmartLinkPageMock.mockRejectedValue(new Error('Not found'));

    render(
      <MemoryRouter initialEntries={['/p/missing-page']}>
        <Routes>
          <Route element={<PublicSmartLinkPage />} path="/p/:pageSlug" />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Page unavailable')).toBeInTheDocument();
    expect(screen.getByText('Not found')).toBeInTheDocument();
  });

  it('uses a stable fallback message when the public page request rejects without an Error', async () => {
    renderPublicSmartLinkPageMock.mockRejectedValue('edge timeout');

    render(
      <MemoryRouter initialEntries={['/p/timeout-page']}>
        <Routes>
          <Route element={<PublicSmartLinkPage />} path="/p/:pageSlug" />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Page unavailable')).toBeInTheDocument();
    expect(screen.getByText('Unable to load page')).toBeInTheDocument();
  });
});
