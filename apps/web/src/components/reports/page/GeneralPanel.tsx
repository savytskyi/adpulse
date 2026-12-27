import type { ReactNode } from 'react';

export function GeneralPanel({
  children,
  className = '',
  description,
  title,
}: {
  children: ReactNode;
  className?: string;
  description: string;
  title: string;
}) {
  return (
    <section className={`adpulse-card adpulse-general-panel ${className}`.trim()}>
      <div className="adpulse-section-header">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </div>
      {children}
    </section>
  );
}
