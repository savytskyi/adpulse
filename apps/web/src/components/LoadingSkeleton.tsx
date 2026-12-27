type SkeletonGridProps = {
  className?: string;
  count?: number;
};

type TableSkeletonProps = {
  className?: string;
  columns?: number;
  rows?: number;
  tableClassName?: string;
};

type ChartSkeletonProps = {
  ariaLabel?: string;
  className?: string;
};

function skeletonItems(count: number) {
  return Array.from({ length: count }, (_, index) => index);
}

export function MetricCardSkeleton() {
  return (
    <article aria-hidden="true" className="metric-card metric-card-skeleton">
      <div className="loading-skeleton loading-skeleton--label" />
      <div className="loading-skeleton loading-skeleton--value" />
      <div className="loading-skeleton loading-skeleton--detail" />
    </article>
  );
}

export function MetricCardSkeletonGrid({ className = 'metric-card-grid metric-card-grid--compact', count = 4 }: SkeletonGridProps) {
  return (
    <div aria-hidden="true" className={className}>
      {skeletonItems(count).map((index) => <MetricCardSkeleton key={index} />)}
    </div>
  );
}

export function CardSkeleton({ className = '' }: { className?: string }) {
  return (
    <article aria-hidden="true" className={`loading-card-skeleton ${className}`.trim()}>
      <div className="loading-skeleton loading-skeleton--label" />
      <div className="loading-skeleton loading-skeleton--title" />
      <div className="loading-skeleton loading-skeleton--line" />
      <div className="loading-skeleton loading-skeleton--line loading-skeleton--line-medium" />
      <div className="loading-skeleton loading-skeleton--button" />
    </article>
  );
}


export function RowSkeletonList({ className = 'loading-row-skeleton-list', rows = 3 }: { className?: string; rows?: number }) {
  return (
    <div aria-hidden="true" className={className}>
      {skeletonItems(rows).map((index) => (
        <div className="loading-row-skeleton" key={index}>
          <div>
            <div className="loading-skeleton loading-skeleton--line loading-skeleton--line-medium" />
            <div className="loading-skeleton loading-skeleton--detail" />
          </div>
          <div className="loading-skeleton loading-skeleton--pill" />
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({ className = 'table-shell', columns = 4, rows = 4, tableClassName = 'campaign-table' }: TableSkeletonProps) {
  return (
    <div aria-hidden="true" className={`${className} table-skeleton`.trim()}>
      <div className="table-shell__scroll">
        <table className={tableClassName}>
          <thead>
            <tr>
              {skeletonItems(columns).map((column) => (
                <th key={column} scope="col">
                  <div className="loading-skeleton loading-skeleton--label" />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {skeletonItems(rows).map((row) => (
              <tr key={row}>
                {skeletonItems(columns).map((column) => (
                  <td key={column}>
                    <div className={`loading-skeleton loading-skeleton--line ${column === 0 ? '' : 'loading-skeleton--line-short'}`.trim()} />
                    {column === 0 ? <div className="loading-skeleton loading-skeleton--detail" /> : null}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ChartSkeleton({ ariaLabel, className = '' }: ChartSkeletonProps = {}) {
  return (
    <div
      aria-busy={ariaLabel ? true : undefined}
      aria-hidden={ariaLabel ? undefined : true}
      aria-label={ariaLabel}
      className={`overview-chart-shell overview-chart-shell--loading chart-skeleton ${className}`.trim()}
      role={ariaLabel ? 'status' : undefined}
    >
      <svg aria-hidden="true" className="overview-chart overview-chart--skeleton" focusable="false" viewBox="0 0 960 320">
        {[72, 136, 200, 264].map((y) => (
          <line className="overview-chart__grid" key={y} x1="24" x2="936" y1={y} y2={y} />
        ))}
        <line className="overview-chart__axis" x1="24" x2="936" y1="264" y2="264" />
        <path className="overview-chart-loading__line overview-chart-loading__line--primary" d="M 32 218 C 112 204, 194 186, 276 164 S 438 118, 530 146 S 702 208, 786 170 S 890 112, 928 92" />
        <path className="overview-chart-loading__line overview-chart-loading__line--secondary" d="M 32 142 C 110 130, 188 110, 270 118 S 432 188, 516 178 S 702 102, 812 138 S 894 202, 928 214" />
        {[92, 212, 332, 452, 572, 692, 812, 932].map((x) => (
          <line className="overview-chart-loading__tick" key={x} x1={x} x2={x} y1="270" y2="284" />
        ))}
      </svg>
    </div>
  );
}
