import type { MouseEvent } from 'react';
import type { SmartLinkPageBlock } from '../../lib/types';

type SmartLinkRendererCta = {
  id: string;
  label: string;
  href: string;
  openInNewTab: boolean;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
};

function renderCtaButton(cta: SmartLinkRendererCta | undefined, tone: 'primary' | 'secondary') {
  if (!cta) {
    return null;
  }

  return (
    <a
      className={tone === 'primary' ? 'primary-button smart-link-renderer__cta' : 'secondary-button smart-link-renderer__cta'}
      href={cta.href}
      onClick={cta.onClick || (cta.href.startsWith('#') ? (event) => event.preventDefault() : undefined)}
      rel={cta.openInNewTab ? 'noreferrer' : undefined}
      target={cta.openInNewTab ? '_blank' : undefined}
    >
      {cta.label}
    </a>
  );
}

export function SmartLinkPageRenderer({
  blocks,
  ctasById,
  onSelectBlock,
  selectedBlockId,
}: {
  blocks: SmartLinkPageBlock[];
  ctasById: Map<string, SmartLinkRendererCta>;
  onSelectBlock?: (blockId: string) => void;
  selectedBlockId?: string | null;
}) {
  return (
    <div className="smart-link-renderer">
      {blocks.map((block) => {
        const isSelected = selectedBlockId === block.id;
        const className = `smart-link-renderer__block smart-link-renderer__block--${block.type}${isSelected ? ' is-selected' : ''}`;

        if (block.type === 'hero') {
          return (
            <section className={className} key={block.id} onClick={() => onSelectBlock?.(block.id)}>
              {block.eyebrow ? <p className="eyebrow smart-link-renderer__eyebrow">{block.eyebrow}</p> : null}
              {block.title ? <h1 className="smart-link-renderer__hero-title">{block.title}</h1> : null}
              {block.subtitle ? <p className="smart-link-renderer__hero-subtitle">{block.subtitle}</p> : null}
              <div className="smart-link-renderer__hero-actions">
                {renderCtaButton(block.primaryCtaId ? ctasById.get(block.primaryCtaId) : undefined, 'primary')}
                {renderCtaButton(block.secondaryCtaId ? ctasById.get(block.secondaryCtaId) : undefined, 'secondary')}
              </div>
            </section>
          );
        }

        if (block.type === 'text') {
          return (
            <section className={className} key={block.id} onClick={() => onSelectBlock?.(block.id)}>
              <p className="smart-link-renderer__text">{block.content}</p>
            </section>
          );
        }

        if (block.type === 'image') {
          return (
            <section className={className} key={block.id} onClick={() => onSelectBlock?.(block.id)}>
              {block.url ? <img alt={block.alt || ''} className="smart-link-renderer__image" src={block.url} /> : null}
            </section>
          );
        }

        if (block.type === 'buttonGroup') {
          return (
            <section className={className} key={block.id} onClick={() => onSelectBlock?.(block.id)}>
              <div className="smart-link-renderer__button-group">
                {block.ctaIds.map((ctaId, index) => {
                  const button = renderCtaButton(ctasById.get(ctaId), index === 0 ? 'primary' : 'secondary');
                  return button ? <span key={`${block.id}:${ctaId}`}>{button}</span> : null;
                })}
              </div>
            </section>
          );
        }

        if (block.type === 'socialProof') {
          return (
            <section className={className} key={block.id} onClick={() => onSelectBlock?.(block.id)}>
              <div className="smart-link-renderer__social-proof-grid">
                {block.items.map((item) => (
                  <article className="panel-card smart-link-renderer__social-proof-card" key={`${block.id}:${item.text}`}>
                    <p>{item.text}</p>
                    {item.author ? <strong>{item.author}</strong> : null}
                  </article>
                ))}
              </div>
            </section>
          );
        }

        return (
          <div
            className={`smart-link-renderer__spacer smart-link-renderer__spacer--${block.size}${isSelected ? ' is-selected' : ''}`}
            key={block.id}
            onClick={() => onSelectBlock?.(block.id)}
          />
        );
      })}
    </div>
  );
}
