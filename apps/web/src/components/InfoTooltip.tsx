import { type ReactNode, useId } from 'react';
import { LuInfo } from 'react-icons/lu';

function joinClassNames(...classNames: Array<string | undefined>) {
  return classNames.filter(Boolean).join(' ');
}

export function InfoTooltip({
  label,
  content,
  children,
  className,
  contentClassName,
  iconClassName,
  placement = 'top',
  triggerClassName,
}: {
  label: string;
  content: string;
  children?: ReactNode;
  className?: string;
  contentClassName?: string;
  iconClassName?: string;
  placement?: 'top' | 'bottom';
  triggerClassName?: string;
}) {
  const tooltipId = useId();
  const rootClassName = joinClassNames('info-tooltip', `info-tooltip--${placement}`, children ? 'info-tooltip--label' : 'info-tooltip--icon', className);
  const tooltipClassName = joinClassNames('info-tooltip__content', contentClassName);
  const icon = <LuInfo aria-hidden="true" className={joinClassNames('info-tooltip__icon', iconClassName)} />;

  if (children) {
    return (
      <span aria-describedby={tooltipId} className={rootClassName} tabIndex={0}>
        {children}
        {icon}
        <span className={tooltipClassName} id={tooltipId} role="tooltip">
          {content}
        </span>
      </span>
    );
  }

  return (
    <span className={rootClassName}>
      <span aria-describedby={tooltipId} aria-label={`${label}: ${content}`} className={joinClassNames('info-tooltip__trigger', triggerClassName)} role="img" tabIndex={0}>
        {icon}
      </span>
      <span className={tooltipClassName} id={tooltipId} role="tooltip">
        {content}
      </span>
    </span>
  );
}
