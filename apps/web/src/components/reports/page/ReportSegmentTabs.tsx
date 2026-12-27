import { useLayoutEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { buildReportTabTo, reportTabs, type ReportTabId } from '../../../lib/reportTabs';

export function ReportSegmentTabs({ activeTab, searchParams }: { activeTab: ReportTabId; searchParams: URLSearchParams }) {
  const stripRef = useRef<HTMLDivElement>(null);
  const activeLinkRef = useRef<HTMLAnchorElement>(null);

  useLayoutEffect(() => {
    const strip = stripRef.current;
    const link = activeLinkRef.current;
    if (!strip || !link) return;

    const revealActiveLink = () => {
      if (strip.scrollWidth <= strip.clientWidth) return;
      const viewport = strip.getBoundingClientRect();
      const item = link.getBoundingClientRect();
      if (item.left < viewport.left) strip.scrollLeft += item.left - viewport.left - 4;
      else if (item.right > viewport.right) strip.scrollLeft += item.right - viewport.right + 4;
    };

    revealActiveLink();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(revealActiveLink);
    observer?.observe(strip);
    observer?.observe(link);
    return () => observer?.disconnect();
  }, [activeTab]);

  return (
    <nav aria-label="Report sections" className="business-report-tabs">
      <div className="business-report-tabs__links" ref={stripRef}>
        {reportTabs.map((tab) => {
          const isActive = tab.id === activeTab;
          return (
            <Link
              aria-current={isActive ? 'page' : undefined}
              className={isActive ? 'is-active' : ''}
              key={tab.id}
              ref={isActive ? activeLinkRef : undefined}
              to={buildReportTabTo(tab.id, searchParams)}
            >
              {tab.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
