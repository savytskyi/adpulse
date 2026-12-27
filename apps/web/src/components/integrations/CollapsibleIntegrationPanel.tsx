import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { LuChevronDown } from 'react-icons/lu';
import { StatusBadge } from '../StatusBadge';

type CollapsiblePanelVariant = 'section' | 'service';

function getServiceGlowTone(status: string) {
  const normalized = status.toUpperCase();

  if (normalized === 'CONNECTED' || normalized === 'ACTIVE' || normalized === 'TRACKING' || normalized === 'SUCCEEDED') {
    return 'success';
  }

  if (normalized === 'ERROR' || normalized === 'FAILED' || normalized === 'UNAVAILABLE' || normalized === 'RECONNECT_REQUIRED') {
    return 'danger';
  }

  return 'neutral';
}

function getPanelClassName({
  className,
  isExpanded,
  status,
  variant,
}: {
  className?: string;
  isExpanded: boolean;
  status: string;
  variant: CollapsiblePanelVariant;
}) {
  const glowTone = variant === 'section' ? 'section' : getServiceGlowTone(status);

  return [
    'panel-card',
    'collapsible-panel',
    `collapsible-panel--${variant}`,
    isExpanded ? 'collapsible-panel--expanded' : null,
    isExpanded ? `collapsible-panel--glow-${glowTone}` : null,
    className,
  ].filter(Boolean).join(' ');
}

function CollapsiblePanelToggle({
  contentId,
  headingId,
  headingLevel,
  icon,
  isExpanded,
  onToggle,
  status,
  subtitle,
  title,
}: {
  contentId: string;
  headingId: string;
  headingLevel: 2 | 3 | 4;
  icon: ReactNode;
  isExpanded: boolean;
  onToggle: () => void;
  status: string;
  subtitle: string;
  title: string;
}) {
  return (
    <button
      aria-controls={contentId}
      aria-expanded={isExpanded}
      aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${title}`}
      className="collapsible-panel__toggle"
      onClick={onToggle}
      type="button"
    >
      <span className="collapsible-panel__summary">
        <span aria-hidden="true" className="collapsible-panel__icon-shell">{icon}</span>
        <span className="collapsible-panel__copy">
          <span aria-level={headingLevel} className="collapsible-panel__title" id={headingId} role="heading">
            {title}
          </span>
          <span className="collapsible-panel__subtitle">{subtitle}</span>
        </span>
      </span>
      <span className="collapsible-panel__meta">
        <StatusBadge className="collapsible-panel__status-badge" status={status} />
        <span aria-hidden="true" className={`collapsible-panel__chevron${isExpanded ? ' collapsible-panel__chevron--expanded' : ''}`}>
          <LuChevronDown />
        </span>
      </span>
    </button>
  );
}

function CollapsibleIntegrationCell({
  as = 'section',
  children,
  className,
  contentClassName,
  defaultExpanded = false,
  expandSignal,
  headingId,
  headingLevel,
  id,
  icon,
  status,
  subtitle,
  title,
  variant,
}: {
  as?: 'article' | 'section' | 'div';
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  defaultExpanded?: boolean;
  expandSignal?: string | null;
  headingId?: string;
  headingLevel: 2 | 3 | 4;
  id?: string;
  icon: ReactNode;
  status: string;
  subtitle: string;
  title: string;
  variant: CollapsiblePanelVariant;
}) {
  const Root = as;
  const contentId = useId();
  const generatedHeadingId = useId();
  const panelHeadingId = headingId || generatedHeadingId;
  const contentBaseClass = variant === 'section' ? 'collapsible-section__content' : 'collapsible-card__content collapsible-service__content';
  const previousExpandSignalRef = useRef<string | null | undefined>(expandSignal);
  const [isExpanded, setIsExpanded] = useState(defaultExpanded || Boolean(expandSignal));

  useEffect(() => {
    if (defaultExpanded) {
      setIsExpanded(true);
    }
  }, [defaultExpanded]);

  useEffect(() => {
    if (expandSignal && previousExpandSignalRef.current !== expandSignal) {
      setIsExpanded(true);
    }

    previousExpandSignalRef.current = expandSignal;
  }, [expandSignal]);

  return (
    <Root aria-labelledby={panelHeadingId} className={getPanelClassName({ className, isExpanded, status, variant })} id={id}>
      <CollapsiblePanelToggle
        contentId={contentId}
        headingId={panelHeadingId}
        headingLevel={headingLevel}
        icon={icon}
        isExpanded={isExpanded}
        onToggle={() => setIsExpanded((current) => !current)}
        status={status}
        subtitle={subtitle}
        title={title}
      />
      <div className={`collapsible-panel__content ${contentBaseClass}${contentClassName ? ` ${contentClassName}` : ''}`} hidden={!isExpanded} id={contentId}>
        {children}
      </div>
    </Root>
  );
}

export function CollapsibleSection({
  cardClassName,
  children,
  contentClassName,
  defaultExpanded = false,
  expandSignal,
  headingId,
  id,
  icon,
  status,
  subtitle,
  title,
}: {
  cardClassName?: string;
  children: ReactNode;
  contentClassName?: string;
  defaultExpanded?: boolean;
  expandSignal?: string | null;
  headingId: string;
  id?: string;
  icon: ReactNode;
  status: string;
  subtitle: string;
  title: string;
}) {
  return (
    <CollapsibleIntegrationCell
      className={`integration-section-card${cardClassName ? ` ${cardClassName}` : ''}`}
      contentClassName={contentClassName}
      defaultExpanded={defaultExpanded}
      expandSignal={expandSignal}
      headingId={headingId}
      headingLevel={2}
      id={id}
      icon={icon}
      status={status}
      subtitle={subtitle}
      title={title}
      variant="section"
    >
      {children}
    </CollapsibleIntegrationCell>
  );
}

export function CollapsibleCard({
  as = 'section',
  children,
  className,
  contentClassName,
  defaultExpanded = false,
  expandSignal,
  id,
  icon,
  status,
  subtitle,
  title,
}: {
  as?: 'article' | 'section' | 'div';
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  defaultExpanded?: boolean;
  expandSignal?: string | null;
  id?: string;
  icon: ReactNode;
  status: string;
  subtitle: string;
  title: string;
}) {
  return (
    <CollapsibleIntegrationCell
      as={as}
      className={`collapsible-card${className ? ` ${className}` : ''}`}
      contentClassName={contentClassName}
      defaultExpanded={defaultExpanded}
      expandSignal={expandSignal}
      headingLevel={3}
      id={id}
      icon={icon}
      status={status}
      subtitle={subtitle}
      title={title}
      variant="service"
    >
      {children}
    </CollapsibleIntegrationCell>
  );
}
