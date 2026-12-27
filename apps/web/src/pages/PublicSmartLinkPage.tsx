import { useEffect, useState } from 'react';
import type { MouseEvent } from 'react';
import { useParams } from 'react-router-dom';
import { SmartLinkPageRenderer } from '../components/smartPages/SmartLinkPageRenderer';
import { adPulseApi } from '../lib/api';
import { ensureSmartPageSessionId, ensureSmartPageVisitorId, getStoredVariantId, setStoredVariantId } from '../lib/smartPages';
import { dispatchSmartPageBrowserEvent, installSmartPageTracking, sendSmartPageEvent, smartPageBrowserLocation } from '../lib/smartPageTracking';
import type { SmartLinkPublicCta, SmartLinkPublicRenderResponse } from '../lib/types';

function isTrackedBackendCtaRedirect(url: string) {
  try {
    return new URL(url, window.location.origin).pathname.startsWith('/r/page-cta/');
  } catch {
    return false;
  }
}

export function PublicSmartLinkPage() {
  const { pageSlug } = useParams<{ pageSlug: string }>();
  const [response, setResponse] = useState<SmartLinkPublicRenderResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    if (!pageSlug) {
      setError('Page not found');
      setLoading(false);
      return () => {
        cancelled = true;
      };
    }

    const visitorId = ensureSmartPageVisitorId();
    const sessionId = ensureSmartPageSessionId();
    const selectedVariantId = getStoredVariantId(pageSlug);

    setLoading(true);
    setError(null);

    adPulseApi.renderPublicSmartLinkPage(pageSlug, {
      visitorId,
      sessionId,
      selectedVariantId,
      ...smartPageBrowserLocation(),
    })
      .then((nextResponse) => {
        if (cancelled) {
          return;
        }

        document.title = nextResponse.page.name;
        setStoredVariantId(pageSlug, nextResponse.selectedVariant.id);
        installSmartPageTracking(nextResponse.tracking);
        dispatchSmartPageBrowserEvent(nextResponse.tracking, 'ADPULSE_PAGE_VIEW', {
          pageId: nextResponse.page.id,
          pageSlug: nextResponse.page.slug,
          variantId: nextResponse.selectedVariant.id,
          visitId: nextResponse.visit?.id || null,
          clickId: nextResponse.visit?.clickId || null,
        });
        setResponse(nextResponse);
      })
      .catch((nextError) => {
        if (cancelled) {
          return;
        }

        setError(nextError instanceof Error ? nextError.message : 'Unable to load page');
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [pageSlug]);

  function handleCtaClick(cta: SmartLinkPublicCta, event: MouseEvent<HTMLAnchorElement>) {
    if (!response || cta.redirectUrl.startsWith('#')) {
      return;
    }

    event.preventDefault();
    const metadata = {
      ctaId: cta.id,
      ctaType: cta.type,
    };
    const providerDispatchStatus = dispatchSmartPageBrowserEvent(response.tracking, 'ADPULSE_CTA_CLICK', metadata);
    dispatchSmartPageBrowserEvent(response.tracking, 'ADPULSE_REDIRECT', metadata);
    if (!isTrackedBackendCtaRedirect(cta.redirectUrl)) {
      void sendSmartPageEvent(response.page.slug, {
        visitorId: response.visit?.visitorId || ensureSmartPageVisitorId(),
        sessionId: response.visit?.sessionId || ensureSmartPageSessionId(),
        visitId: response.visit?.id || null,
        visitProof: response.visit?.proof || null,
        variantId: response.selectedVariant.id,
        clickId: response.visit?.clickId || null,
        eventName: 'ADPULSE_CTA_CLICK',
        providerDispatchStatus,
        metadata,
      });
    }

    if (cta.openInNewTab) {
      window.open(cta.redirectUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    window.location.assign(cta.redirectUrl);
  }

  const ctasById = new Map(
    (response?.selectedVariant.ctas || []).map((cta) => [cta.id, {
      id: cta.id,
      label: cta.label,
      href: cta.redirectUrl,
      openInNewTab: cta.openInNewTab,
      onClick: (event: MouseEvent<HTMLAnchorElement>) => {
        handleCtaClick(cta, event);
      },
    }]),
  );

  return (
    <div className="public-smart-link-page">
      <div className="public-smart-link-page__backdrop" />
      <main className="public-smart-link-page__main">
        {loading ? <div className="loading-screen">Loading page...</div> : null}
        {!loading && error ? (
          <section className="panel-card public-smart-link-page__state-card" role="alert">
            <p className="eyebrow">Smart Link Page</p>
            <h1>Page unavailable</h1>
            <p className="muted-text">{error}</p>
          </section>
        ) : null}
        {!loading && response ? (
          <div className="public-smart-link-page__content">
            <div className="panel-card public-smart-link-page__canvas">
              <SmartLinkPageRenderer blocks={response.selectedVariant.content} ctasById={ctasById} />
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}
