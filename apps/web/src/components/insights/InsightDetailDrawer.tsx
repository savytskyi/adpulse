import { Link } from 'react-router-dom';
import type { InsightDetailViewModel } from './CommandCenter';

function TextBlock({ label, value }: { label: string; value?: string }) {
  if (!value) {
    return null;
  }

  return (
    <div className="insight-detail-drawer__block">
      <span>{label}</span>
      <p>{value}</p>
    </div>
  );
}

export function InsightDetailDrawer({ detail, isOpen }: { detail: InsightDetailViewModel; isOpen: boolean }) {
  const evidence = detail.evidence?.filter(Boolean) || [];
  const keyNumbers = detail.keyNumbers?.filter((item) => item.label && item.value) || [];
  const links = detail.reportLinks?.filter((item) => item.label && item.href) || [];

  return (
    <div className={`insight-detail-drawer${isOpen ? ' is-open' : ''}`} aria-hidden={!isOpen}>
      <div className="insight-detail-drawer__content">
        <div className="insight-detail-drawer__grid">
          <TextBlock label="Verdict" value={detail.verdict} />
          <TextBlock label="Recommended action" value={detail.nextStep} />
          <TextBlock label="Why" value={detail.why || detail.decisionRule} />
        </div>

        {evidence.length > 0 ? (
          <div className="insight-detail-drawer__block">
            <span>Evidence</span>
            <div className="insight-detail-drawer__chips">
              {evidence.map((item) => <span className="insight-chip" key={item}>{item}</span>)}
            </div>
          </div>
        ) : null}

        {keyNumbers.length > 0 ? (
          <div className="insight-detail-drawer__block">
            <span>Key numbers</span>
            <div className="insight-detail-drawer__numbers">
              {keyNumbers.map((item) => (
                <div key={`${item.label}-${item.value}`}>
                  <span>{item.label}</span>
                  <strong>{item.value}</strong>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className="insight-detail-drawer__grid">
          <TextBlock label="Confidence" value={detail.confidence} />
          <TextBlock label="Caveat" value={detail.caveat} />
          <TextBlock label="What would change this" value={detail.whatWouldChangeThis} />
        </div>

        {links.length > 0 ? (
          <div className="insight-detail-drawer__block">
            <span>Report link</span>
            <div className="insight-detail-drawer__links">
              {links.map((link) => (
                <Link className="secondary-button" key={`${link.label}-${link.href}`} tabIndex={isOpen ? undefined : -1} to={link.href}>
                  {link.label}
                </Link>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
