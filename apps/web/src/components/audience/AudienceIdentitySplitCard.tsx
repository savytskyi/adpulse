import { formatNumber } from '../../lib/formatters';
import type { AudienceOverviewResponse } from '../../lib/types';

export function AudienceIdentitySplitCard({ split }: { split: AudienceOverviewResponse['reports']['identifiedVsAnonymous'] }) {
  return (
    <article className="panel-card">
      <h3>Identified vs anonymous audience</h3>
      <p><strong>{formatNumber(split.identified, 0)}</strong> identified people</p>
      <p><strong>{formatNumber(split.anonymous, 0)}</strong> anonymous or social-only people</p>
      <p className="muted-text">Slack, Discord, Telegram, Instagram, and Facebook data is only as complete as provider permissions and user consent allow.</p>
    </article>
  );
}
