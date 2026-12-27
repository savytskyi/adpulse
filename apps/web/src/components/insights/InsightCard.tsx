import { Link } from 'react-router-dom';
import type { IconType } from 'react-icons';
import {
  LuClock3,
  LuCreditCard,
  LuDollarSign,
  LuMessageCircle,
  LuMousePointerClick,
  LuRadioTower,
  LuTrendingDown,
  LuTrendingUp,
  LuTriangleAlert,
  LuTrophy,
  LuZap,
} from 'react-icons/lu';
import type { InsightCardViewModel } from './CommandCenter';
import { InsightInfoTooltip } from './InsightInfoTooltip';
import { InsightMetricDelta } from './InsightMetricDelta';

function getCardTone(type: InsightCardViewModel['type']) {
  if (type === 'learning' || type === 'traffic-emerging') return 'warning';
  if (type === 'sales-worst' || type === 'traffic-worst' || type === 'message-worst' || type === 'tracking-issue') return 'danger';
  if (type === 'revenue' || type === 'message-revenue-leader') return 'revenue';
  if (type.includes('leader') || type.includes('scale-candidate')) return 'positive';
  return 'neutral';
}

function getCardIcon(type: InsightCardViewModel['type']): IconType {
  switch (type) {
    case 'sales-impact-leader':
      return LuTrophy;
    case 'sales-efficiency-leader':
    case 'sales-scale-candidate':
      return LuDollarSign;
    case 'sales-worst':
      return LuTrendingDown;
    case 'traffic-impact-leader':
      return LuMousePointerClick;
    case 'traffic-efficiency-leader':
      return LuZap;
    case 'traffic-worst':
      return LuTriangleAlert;
    case 'traffic-emerging':
      return LuTrendingUp;
    case 'message-impact-leader':
    case 'message-efficiency-leader':
    case 'message-worst':
    case 'message-revenue-leader':
      return LuMessageCircle;
    case 'tracking-issue':
      return LuRadioTower;
    case 'learning':
      return LuClock3;
    case 'revenue':
      return LuCreditCard;
    default:
      return LuTrophy;
  }
}

export function InsightCard({ card }: { card: InsightCardViewModel }) {
  const Icon = getCardIcon(card.type);
  const tone = getCardTone(card.type);
  const actionClassName = `insight-command-card__action insight-command-card__action--${card.actionType}`;
  const hasEntityRow = Boolean(card.entityName || card.platform);

  return (
    <article className={`insight-command-card insight-command-card--${tone}`}>
      <div className="insight-command-card__topline">
        <span className="insight-command-card__type">
          <Icon aria-hidden="true" />
          {card.title}
        </span>
        <InsightInfoTooltip info={card.info} />
      </div>

      {hasEntityRow ? (
        <div className="insight-command-card__entity-row">
          {card.entityName ? <strong className="insight-command-card__entity" title={card.entityName}>{card.entityName}</strong> : null}
          {card.platform ? <span className="insight-command-card__platform">{card.platform}</span> : null}
        </div>
      ) : null}

      <div className="insight-command-card__metric">
        <strong>{card.primaryMetric.value}</strong>
        <span>{card.primaryMetric.label}</span>
      </div>

      {card.chips?.length ? (
        <div className="insight-command-card__chips">
          {card.chips.slice(0, 3).map((chip) => <InsightMetricDelta chip={chip} key={`${card.id}-${chip.label}`} />)}
        </div>
      ) : null}

      <p className="insight-command-card__verdict">{card.verdict}</p>

      {card.reportHref ? (
        <Link className={actionClassName} to={card.reportHref}>{card.actionLabel}</Link>
      ) : (
        <span className={actionClassName}>{card.actionLabel}</span>
      )}
    </article>
  );
}
