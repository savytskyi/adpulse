import type { InsightCardViewModel } from './CommandCenter';
import { InsightCard } from './InsightCard';

export function ActionCardsGrid({ cards }: { cards: InsightCardViewModel[] }) {
  if (cards.length === 0) {
    return null;
  }

  return (
    <section className="insights-action-cards" aria-labelledby="insights-action-cards-title">
      <div className="insights-command-section-heading">
        <span className="eyebrow">Decision cards</span>
        <h2 id="insights-action-cards-title">Winners, risks, and waits</h2>
      </div>
      <div className="insights-action-cards__grid">
        {cards.map((card) => <InsightCard card={card} key={card.id} />)}
      </div>
    </section>
  );
}
