import { LuInfo } from 'react-icons/lu';
import type { InsightCardViewModel } from './CommandCenter';

export function InsightInfoTooltip({ info }: { info?: InsightCardViewModel['info'] }) {
  if (!info) {
    return null;
  }

  const tooltipText = [info.shortWhy, info.caveat].filter(Boolean).join(' ');

  return (
    <span className="insight-info-tooltip">
      <button className="insight-info-tooltip__trigger" type="button" aria-label="Why this insight is shown">
        <LuInfo aria-hidden="true" />
      </button>
      <span className="insight-info-tooltip__content" role="tooltip">
        {tooltipText}
      </span>
    </span>
  );
}
