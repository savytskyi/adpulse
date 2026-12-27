import type { ReactNode } from 'react';
import { ChartSkeleton, TableSkeleton } from '../../LoadingSkeleton';

export function AudienceLineSkeleton({ className = 'loading-skeleton--line' }: { className?: string }) {
  return <div className={`loading-skeleton ${className}`} />;
}

function AudienceInfoSkeletonCard() {
  return (
    <article aria-hidden="true" className="audience-impact-info-card audience-skeleton-card">
      <span className="audience-impact-icon audience-skeleton-icon" />
      <div>
        <AudienceLineSkeleton className="loading-skeleton--label" />
        <AudienceLineSkeleton />
        <AudienceLineSkeleton className="loading-skeleton--line loading-skeleton--line-short" />
      </div>
    </article>
  );
}

function AudiencePanelSkeleton({ children, className = '' }: { children?: ReactNode; className?: string }) {
  return (
    <article aria-hidden="true" className={`audience-impact-panel audience-skeleton-panel ${className}`.trim()}>
      {children || (
        <>
          <AudienceLineSkeleton className="loading-skeleton--label" />
          <AudienceLineSkeleton className="loading-skeleton--title" />
          <AudienceLineSkeleton />
          <AudienceLineSkeleton className="loading-skeleton--line loading-skeleton--line-medium" />
        </>
      )}
    </article>
  );
}

export function AudienceMetricSkeletonGrid({ count = 3, mobile = false }: { count?: number; mobile?: boolean }) {
  return (
    <div className={`audience-attribution-metrics${mobile ? ' audience-attribution-metrics--mobile' : ''}`}>
      {Array.from({ length: count }, (_, index) => (
        <div className="audience-metric-pair audience-skeleton-metric" key={index}>
          <AudienceLineSkeleton className="loading-skeleton--label" />
          <AudienceLineSkeleton className="loading-skeleton--value" />
        </div>
      ))}
    </div>
  );
}

function AudienceRatioSkeletonCard() {
  return (
    <article aria-hidden="true" className="audience-ratio-card audience-skeleton-card">
      <span className="audience-impact-icon audience-skeleton-icon" />
      <div>
        <AudienceLineSkeleton className="loading-skeleton--label" />
        <AudienceLineSkeleton />
        <AudienceLineSkeleton className="loading-skeleton--line loading-skeleton--line-medium" />
        <AudienceLineSkeleton className="loading-skeleton--value" />
      </div>
    </article>
  );
}

function AudienceSourceTableSkeleton({ title }: { title: string }) {
  return (
    <article className="audience-impact-panel audience-source-card audience-skeleton-panel">
      <div className="audience-source-card__header">
        <h3>{title}</h3>
        <AudienceLineSkeleton className="loading-skeleton--line loading-skeleton--line-short" />
      </div>
      <TableSkeleton className="audience-table-shell" columns={4} rows={3} tableClassName="audience-mini-table" />
    </article>
  );
}

function AudienceAttributionSkeleton({ mobile = false, title }: { mobile?: boolean; title: string }) {
  return (
    <article className={`audience-impact-panel audience-attribution-card audience-skeleton-panel${mobile ? '' : ' audience-telegram-card'}`}>
      <div className="audience-subsection-header">
        <h3>{title}</h3>
        <AudienceLineSkeleton className="loading-skeleton--line loading-skeleton--line-medium" />
      </div>
      {mobile ? null : (
        <div className="audience-telegram-flags">
          <AudienceLineSkeleton className="loading-skeleton--pill" />
          <AudienceLineSkeleton className="loading-skeleton--pill" />
          <AudienceLineSkeleton className="loading-skeleton--pill" />
        </div>
      )}
      <AudienceMetricSkeletonGrid count={mobile ? 5 : 5} mobile={mobile} />
      <AudienceLineSkeleton className="loading-skeleton--line loading-skeleton--line-medium" />
    </article>
  );
}

export function AudienceImpactSkeletonReport({ }: { comparisonLabel: string }) {
  return (
    <section className="audience-impact-report audience-impact-report--loading" aria-busy="true" aria-label="Loading audience impact">
      <div className="business-report-section__header">
        <div>
          <h2>Audience Impact</h2>
          <p>Impact acquisition, churn, LTV, and conversion ratios behind the audience funnel.</p>
        </div>
      </div>

      <div className="audience-impact-info-grid">
        {Array.from({ length: 3 }, (_, index) => <AudienceInfoSkeletonCard key={index} />)}
      </div>

      <div className="audience-skeleton-chart-panel">
        <div className="audience-subsection-header">
          <h3>Acquisition vs Churn</h3>
          <AudienceLineSkeleton className="loading-skeleton--line loading-skeleton--line-medium" />
        </div>
        <ChartSkeleton />
      </div>

      <div className="audience-middle-grid">
        <AudiencePanelSkeleton className="audience-live-metrics-card">
          <AudienceLineSkeleton className="loading-skeleton--label" />
          <AudienceLineSkeleton className="loading-skeleton--title" />
          <AudienceLineSkeleton />
          <AudienceLineSkeleton className="loading-skeleton--audience-sparkline" />
        </AudiencePanelSkeleton>
        <AudiencePanelSkeleton className="audience-conversion-ratios-card">
          <AudienceLineSkeleton className="loading-skeleton--label" />
          <div className="audience-ladder-steps audience-ladder-steps--skeleton">
            {Array.from({ length: 5 }, (_, index) => index % 2 === 1 ? <span key={index}>-&gt;</span> : (
              <div key={index}>
                <AudienceLineSkeleton className="loading-skeleton--value" />
                <AudienceLineSkeleton className="loading-skeleton--label" />
              </div>
            ))}
          </div>
          <AudienceMetricSkeletonGrid count={3} />
        </AudiencePanelSkeleton>
        <AudiencePanelSkeleton className="audience-meaning-card" />
      </div>

      <section className="audience-directional-ratios">
        <div className="audience-subsection-header">
          <h3>Directional ratios</h3>
          <p>Useful for comparing movement between spend, audience, and first-party payments.</p>
        </div>
        <div className="audience-ratio-card-grid">
          {Array.from({ length: 4 }, (_, index) => <AudienceRatioSkeletonCard key={index} />)}
        </div>
      </section>

      <div className="audience-source-grid">
        <AudienceSourceTableSkeleton title="Spend sources" />
        <AudienceSourceTableSkeleton title="Audience sources" />
        <AudienceSourceTableSkeleton title="Payment sources" />
      </div>

      <section className="audience-impact-panel audience-conversion-breakdown audience-skeleton-panel">
        <div className="audience-subsection-header">
          <h3>Conversion breakdown</h3>
          <AudienceLineSkeleton className="loading-skeleton--line loading-skeleton--line-medium" />
        </div>
        <TableSkeleton className="audience-table-shell audience-table-shell--wide" columns={6} rows={8} tableClassName="audience-breakdown-table" />
      </section>

      <div className="audience-attribution-grid">
        <AudienceAttributionSkeleton mobile title="Mobile Attribution" />
        <AudienceAttributionSkeleton title="Telegram acquisition" />
      </div>

      <div aria-hidden="true" className="audience-impact-footnote audience-impact-footnote--skeleton">
        <AudienceLineSkeleton className="loading-skeleton--line loading-skeleton--line-short" />
      </div>
    </section>
  );
}
