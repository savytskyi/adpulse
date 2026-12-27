import { humanizeStatus } from '../lib/formatters';

export function StatusBadge({
  status,
  className,
}: {
  status: string;
  className?: string;
}) {
  const normalized = status.toUpperCase();
  const tone =
    normalized === 'CONNECTED'
      || normalized === 'ACTIVE'
      || normalized === 'COMPLIMENTARY'
      || normalized === 'PAID'
      || normalized === 'SUCCEEDED'
      ? 'success'
      : normalized === 'RECONNECT_REQUIRED'
          || normalized === 'PAST_DUE'
          || normalized === 'FAILED'
           || normalized === 'OPEN'
           || normalized === 'UNCOLLECTIBLE'
           || normalized === 'UNPAID'
           || normalized === 'UNKNOWN'
        ? 'warning'
        : 'neutral';
  const label = normalized === 'UNKNOWN' ? 'Needs attention' : humanizeStatus(status);

  return <span className={`status-badge status-badge--${tone}${className ? ` ${className}` : ''}`}>{label}</span>;
}
