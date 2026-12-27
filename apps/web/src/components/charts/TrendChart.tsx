import { useRef, type CSSProperties, type HTMLAttributes, type MouseEvent as ReactMouseEvent, type ReactNode, type SVGProps } from 'react';
import type { ReportChartChangeMarkerGroup } from '../../lib/changeMarkers';
import { formatReportDateLabel } from '../../lib/reportDateRange';

export type TrendChartPadding = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

export function getTrendChartPointX(index: number, count: number, width: number, left: number, right: number) {
  const innerWidth = width - left - right;

  if (count <= 1) {
    return left + innerWidth / 2;
  }

  return left + (innerWidth / (count - 1)) * index;
}

export function getTrendChartBucketRect(index: number, count: number, width: number, left: number, right: number) {
  if (count <= 1) {
    return { x: 0, width };
  }

  const currentX = getTrendChartPointX(index, count, width, left, right);
  const previousX = index > 0 ? getTrendChartPointX(index - 1, count, width, left, right) : left;
  const nextX = index < count - 1 ? getTrendChartPointX(index + 1, count, width, left, right) : width - right;
  const start = index === 0 ? 0 : (previousX + currentX) / 2;
  const end = index === count - 1 ? width : (currentX + nextX) / 2;

  return { x: start, width: end - start };
}

export function getTrendChartBucketIndex(relativeX: number, count: number, width: number, left: number, right: number) {
  if (count <= 1) {
    return 0;
  }

  const x = Math.max(0, Math.min(width, relativeX));

  for (let index = 0; index < count; index += 1) {
    const bucket = getTrendChartBucketRect(index, count, width, left, right);
    const isLastBucket = index === count - 1;
    if (x >= bucket.x && (x < bucket.x + bucket.width || isLastBucket)) {
      return index;
    }
  }

  return count - 1;
}

export function getTrendChartSvgRelativeX(clientX: number, svg: SVGSVGElement, width: number, height: number) {
  const rect = svg.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }

  const createSvgPoint = svg.createSVGPoint?.bind(svg);
  const screenMatrix = svg.getScreenCTM?.();
  if (createSvgPoint && screenMatrix) {
    const point = createSvgPoint();
    point.x = clientX;
    point.y = rect.top;
    const svgPoint = point.matrixTransform(screenMatrix.inverse());

    if (Number.isFinite(svgPoint.x)) {
      return Math.max(0, Math.min(width, svgPoint.x));
    }
  }

  if (svg.getAttribute('preserveAspectRatio')?.includes('none')) {
    return Math.max(0, Math.min(width, ((clientX - rect.left) / rect.width) * width));
  }

  const viewBoxRatio = width / height;
  const viewportRatio = rect.width / rect.height;
  const renderedWidth = viewportRatio > viewBoxRatio ? rect.height * viewBoxRatio : rect.width;
  const renderedLeft = viewportRatio > viewBoxRatio ? rect.left + (rect.width - renderedWidth) / 2 : rect.left;

  return Math.max(0, Math.min(width, ((clientX - renderedLeft) / renderedWidth) * width));
}

export function getTrendChartGroupedBarLayout(
  bucketWidth: number,
  barCount: number,
  {
    fillRatio = 0.7,
    maxBarWidth = 36,
    maxGroupWidth = 76,
    maxSlotFill = 0.9,
    minGroupWidth = 28,
    preferredGap = 6,
  }: {
    fillRatio?: number;
    maxBarWidth?: number;
    maxGroupWidth?: number;
    maxSlotFill?: number;
    minGroupWidth?: number;
    preferredGap?: number;
  } = {},
) {
  if (barCount <= 0) {
    return { barGap: 0, barGroupWidth: 0, barWidth: 0 };
  }

  const safeBucketWidth = Math.max(1, bucketWidth);
  const targetGroupWidth = Math.max(1, Math.min(
    maxGroupWidth,
    Math.max(minGroupWidth, safeBucketWidth * fillRatio),
    safeBucketWidth * maxSlotFill,
  ));
  const barGap = barCount <= 1 ? 0 : Math.min(preferredGap, targetGroupWidth / (barCount * 3));
  const totalGap = Math.max(barCount - 1, 0) * barGap;
  const barWidth = Math.max(0, Math.min(maxBarWidth, (targetGroupWidth - totalGap) / barCount));
  const barGroupWidth = barCount * barWidth + totalGap;

  return { barGap, barGroupWidth, barWidth };
}

export function buildTrendChartLinePath(points: Array<{ x: number; y: number } | null>) {
  return points.reduce((path, point, index) => {
    if (!point) {
      return path;
    }

    if (!path || points[index - 1] === null) {
      return `${path}M ${point.x} ${point.y}`.trim();
    }

    return `${path} L ${point.x} ${point.y}`;
  }, '');
}

export function getTrendChartLabelIndices(count: number, maxLabels = 5) {
  if (count <= maxLabels) {
    return Array.from({ length: count }, (_, index) => index);
  }

  const step = (count - 1) / (maxLabels - 1);
  return Array.from(new Set(Array.from({ length: maxLabels }, (_, index) => Math.round(index * step)))).sort((left, right) => left - right);
}

function getTrendChartBucketBounds(index: number, count: number, width: number, left: number, right: number) {
  const bucket = getTrendChartBucketRect(index, count, width, left, right);

  return {
    left: `${(bucket.x / width) * 100}%`,
    width: `${(bucket.width / width) * 100}%`,
  } satisfies CSSProperties;
}

function getTrendChartMarkerLeftPercent(
  bucketIndex: number,
  bucketCount: number,
  width: number,
  left: number,
  right: number,
  positionRatio: number,
) {
  if (bucketCount <= 1) {
    return 50;
  }

  const currentX = getTrendChartPointX(bucketIndex, bucketCount, width, left, right);
  const previousX = bucketIndex > 0 ? getTrendChartPointX(bucketIndex - 1, bucketCount, width, left, right) : left;
  const nextX = bucketIndex < bucketCount - 1 ? getTrendChartPointX(bucketIndex + 1, bucketCount, width, left, right) : width - right;
  const start = bucketIndex === 0 ? left : (previousX + currentX) / 2;
  const end = bucketIndex === bucketCount - 1 ? width - right : (currentX + nextX) / 2;
  const safeRatio = Math.min(1, Math.max(0, positionRatio));

  return ((start + (end - start) * safeRatio) / width) * 100;
}

function buildTrendChartMarkerAriaLabel(group: ReportChartChangeMarkerGroup, fallbackLabel: string) {
  const markerDateLabel = group.markers[0]?.date ? formatReportDateLabel(group.markers[0].date) : fallbackLabel;
  return group.count === 1
    ? `Open change marker for ${markerDateLabel}`
    : `Open ${group.count} change markers for ${markerDateLabel}`;
}

export function TrendChartCanvas({
  activeMarkerId = null,
  children,
  containerProps,
  containerClassName,
  height,
  labels,
  markerGroups = [],
  onBucketHover,
  onBucketSelect,
  onMarkerSelect,
  padding,
  svgClassName,
  svgProps,
  width,
}: {
  activeMarkerId?: string | null;
  children: ReactNode;
  containerProps?: Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'className'>;
  containerClassName?: string;
  height: number;
  labels: string[];
  markerGroups?: ReportChartChangeMarkerGroup[];
  onBucketHover?: (bucketIndex: number) => void;
  onBucketSelect?: (bucketIndex: number) => void;
  onMarkerSelect?: (groupId: string) => void;
  padding: TrendChartPadding;
  svgClassName?: string;
  svgProps?: SVGProps<SVGSVGElement>;
  width: number;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const restContainerProps = containerProps || {};
  const containerClasses = ['trend-chart__canvas', containerClassName].filter(Boolean).join(' ');
  const svgClasses = ['trend-chart__svg', svgClassName].filter(Boolean).join(' ');
  const interactiveVerticalBounds = {
    bottom: `${(padding.bottom / height) * 100}%`,
    top: `${(padding.top / height) * 100}%`,
  } satisfies CSSProperties;
  const getBucketIndexFromClientX = (clientX: number, fallbackIndex: number | null = null) => {
    const svg = svgRef.current;
    if (!svg) {
      return fallbackIndex;
    }

    const relativeX = getTrendChartSvgRelativeX(clientX, svg, width, height);
    if (relativeX === null) {
      return fallbackIndex;
    }

    return getTrendChartBucketIndex(relativeX, labels.length, width, padding.left, padding.right);
  };
  const handleCanvasMouseMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    restContainerProps.onMouseMove?.(event);

    if (!onBucketHover) {
      return;
    }

    const bucketIndex = getBucketIndexFromClientX(event.clientX);
    if (bucketIndex !== null) {
      onBucketHover(bucketIndex);
    }
  };

  return (
    <div {...restContainerProps} className={containerClasses} onMouseMove={handleCanvasMouseMove}>
      <svg className={svgClasses} ref={svgRef} viewBox={`0 0 ${width} ${height}`} {...svgProps}>
        {children}
      </svg>
      {onBucketHover || onBucketSelect ? labels.map((label, index) => (
        <button
          aria-label={`Inspect ${label}`}
          className="trend-chart__bucket-hitbox"
          key={`${label}-${index}`}
          onFocus={() => onBucketHover?.(index)}
          onMouseEnter={(event) => onBucketHover?.(getBucketIndexFromClientX(event.clientX, index) ?? index)}
          onMouseMove={(event) => onBucketHover?.(getBucketIndexFromClientX(event.clientX, index) ?? index)}
          onClick={(event) => {
            const bucketIndex = event.detail === 0 ? index : getBucketIndexFromClientX(event.clientX, index) ?? index;
            onBucketHover?.(bucketIndex);
            onBucketSelect?.(bucketIndex);
          }}
          style={{ ...getTrendChartBucketBounds(index, labels.length, width, padding.left, padding.right), ...interactiveVerticalBounds }}
          type="button"
        />
      )) : null}
      {markerGroups.map((group) => {
        const isActive = group.markers.some((marker) => marker.id === activeMarkerId);
        const markerClasses = ['trend-chart__marker', isActive ? 'trend-chart__marker--active' : null].filter(Boolean).join(' ');
        const markerStyle = {
          ...interactiveVerticalBounds,
          left: `${getTrendChartMarkerLeftPercent(group.bucketIndex, labels.length, width, padding.left, padding.right, group.positionRatio)}%`,
        } satisfies CSSProperties;

        if (!onMarkerSelect) {
          return (
            <div
              aria-hidden="true"
              className={markerClasses}
              key={group.id}
              style={markerStyle}
              title={group.title}
            >
              <span className="trend-chart__marker-line" />
              <span className="trend-chart__marker-dot">{group.count > 1 ? group.count : ''}</span>
            </div>
          );
        }

        return (
          <button
            aria-label={buildTrendChartMarkerAriaLabel(group, labels[group.bucketIndex] || 'selected date')}
            className={markerClasses}
            key={group.id}
            onClick={() => onMarkerSelect(group.id)}
            style={markerStyle}
            title={group.title}
            type="button"
          >
            <span className="trend-chart__marker-line" />
            <span className="trend-chart__marker-dot">{group.count > 1 ? group.count : ''}</span>
          </button>
        );
      })}
    </div>
  );
}
