import { useId, useMemo, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { appDataTypePalette } from '../../../lib/dataTypePalette';
import { formatNumber } from '../../../lib/formatters';

export type FlowColumn = 'campaign' | 'channel' | 'payment';

export interface FlowDatum {
  source: string;
  target: string;
  value: number;
  widthValue?: number;
}

export interface FlowGraphNode {
  id: string;
  label: string;
  column: FlowColumn;
  value: number;
  valueLabel: string;
  detailLabel?: string;
  eyebrow?: string;
  icon?: ReactNode;
  shareLabel?: string;
}

type FlowMetricDeltaDirection = 'higher_is_better' | 'lower_is_better' | 'directional';

export interface FlowGraphMetric {
  id: string;
  label: string;
  value: string;
  change?: {
    direction?: FlowMetricDeltaDirection;
    label: string;
    value: number;
  };
  detail?: string;
  icon?: ReactNode;
  subtitle?: string;
  tone?: 'blue' | 'orange' | 'green' | 'purple';
  trendValues?: Array<number | null | undefined>;
}

export interface FlowColumnSummary {
  column: FlowColumn;
  title: string;
  subtitle: string;
  value: string;
}

interface FlowGraphProps {
  flows: FlowDatum[];
  nodes?: FlowGraphNode[];
  metrics?: FlowGraphMetric[];
  columnSummaries?: FlowColumnSummary[];
  controls?: ReactNode;
  note?: string;
}

interface PositionedFlowNode extends FlowGraphNode {
  x: number;
  y: number;
  width: number;
  height: number;
  centerY: number;
  color: string;
  intensity: number;
}

interface PositionedFlowLink {
  id: string;
  source: PositionedFlowNode;
  target: PositionedFlowNode;
  sourceY: number;
  targetY: number;
  value: number;
  shareOfSegment: number;
  strokeWidth: number;
  widthValue: number;
  intensity: number;
}

interface FlowLayout {
  height: number;
  links: PositionedFlowLink[];
  nodes: PositionedFlowNode[];
}

interface FlowTooltipState {
  x: number;
  y: number;
  source: string;
  target: string;
  value: number;
  shareOfSegment: number;
}

interface FlowLinkLayerIds {
  fill: string;
  glow: string;
  softGlow: string;
}

interface LinkWidthExtent {
  count: number;
  max: number;
  min: number;
}

const viewBoxWidth = 1180;
const minViewBoxHeight = 520;
const nodeAreaTop = 112;
const nodeAreaBottomPadding = 38;
const minLinkStrokeWidth = 0.75;
const maxLinkStrokeWidth = 2.2;

const columnOrder: FlowColumn[] = ['campaign', 'channel', 'payment'];
const columnIndex: Record<FlowColumn, number> = {
  campaign: 0,
  channel: 1,
  payment: 2,
};

const columnMeta: Record<FlowColumn, {
  color: string;
  glow: string;
  glowColor: string;
  headerAnchor: 'start' | 'middle' | 'end';
  headerX: number;
  width: number;
  x: number;
}> = {
  campaign: {
    color: `var(--palette-ad-spend, ${appDataTypePalette.adSpend.base})`,
    glow: `var(--palette-ad-spend-glow, ${appDataTypePalette.adSpend.glow})`,
    glowColor: `var(--palette-ad-spend-glow-color, ${appDataTypePalette.adSpend.glowColor})`,
    headerAnchor: 'start',
    headerX: 38,
    width: 292,
    x: 38,
  },
  channel: {
    color: `var(--palette-leads, ${appDataTypePalette.leads.base})`,
    glow: `var(--palette-leads-glow, ${appDataTypePalette.leads.glow})`,
    glowColor: `var(--palette-leads-glow-color, ${appDataTypePalette.leads.glowColor})`,
    headerAnchor: 'middle',
    headerX: 590,
    width: 250,
    x: 465,
  },
  payment: {
    color: `var(--palette-sales, ${appDataTypePalette.sales.base})`,
    glow: `var(--palette-sales-glow, ${appDataTypePalette.sales.glow})`,
    glowColor: `var(--palette-sales-glow-color, ${appDataTypePalette.sales.glowColor})`,
    headerAnchor: 'end',
    headerX: 1142,
    width: 292,
    x: 850,
  },
};

const fallbackColumnSummaries: FlowColumnSummary[] = [
  { column: 'campaign', title: 'Campaigns', subtitle: 'Ad Spend', value: 'n/a' },
  { column: 'channel', title: 'Channels', subtitle: 'Channel activity', value: 'n/a' },
  { column: 'payment', title: 'Payments', subtitle: 'Revenue', value: 'n/a' },
];

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function formatSvgNumber(value: number) {
  return Number(value.toFixed(2)).toString();
}

function formatTooltipValue(value: number) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value);
}

function buildSmoothFlowMetricTrendPath(points: Array<{ x: number; y: number }>) {
  return points.reduce((path, point, index) => {
    if (index === 0) {
      return `M ${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
    }

    const previous = points[index - 1];
    const controlX = previous.x + (point.x - previous.x) / 2;
    return `${path} C ${controlX.toFixed(1)} ${previous.y.toFixed(1)}, ${controlX.toFixed(1)} ${point.y.toFixed(1)}, ${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
  }, '');
}

function buildFlowMetricTrendPaths(values: Array<number | null | undefined>) {
  const finiteValues = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  if (finiteValues.length < 2) {
    return null;
  }

  const width = 180;
  const height = 82;
  const padding = 0;
  const minValue = Math.min(...finiteValues);
  const maxValue = Math.max(...finiteValues);
  const range = maxValue - minValue || 1;
  const points = values
    .map((value, index) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return null;
      }

      return {
        x: padding + (index / Math.max(values.length - 1, 1)) * (width - padding * 2),
        y: height - padding - ((value - minValue) / range) * (height - padding * 2),
      };
    })
    .filter((point): point is { x: number; y: number } => point !== null);

  if (points.length < 2) {
    return null;
  }

  const linePath = buildSmoothFlowMetricTrendPath(points);
  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];
  const baseline = height - padding;

  return {
    areaPath: `${linePath} L ${lastPoint.x.toFixed(1)} ${baseline} L ${firstPoint.x.toFixed(1)} ${baseline} Z`,
    linePath,
    viewBox: `0 0 ${width} ${height}`,
  };
}

function FlowMetricSparkline({ values }: { values: Array<number | null | undefined> }) {
  const paths = buildFlowMetricTrendPaths(values);
  if (!paths) {
    return null;
  }

  return (
    <svg aria-hidden="true" className="adpulse-flow-metric__trend" focusable="false" preserveAspectRatio="none" viewBox={paths.viewBox}>
      <path className="adpulse-flow-metric__trend-fill" d={paths.areaPath} />
      <path className="adpulse-flow-metric__trend-glow" d={paths.linePath} />
      <path className="adpulse-flow-metric__trend-line" d={paths.linePath} />
    </svg>
  );
}

function getFlowMetricChangeTone(value: number, direction: FlowMetricDeltaDirection) {
  if (value === 0 || direction === 'directional') {
    return 'neutral';
  }

  if (direction === 'lower_is_better') {
    return value < 0 ? 'positive' : 'negative';
  }

  return value > 0 ? 'positive' : 'negative';
}

function FlowMetricChange({ change }: { change: NonNullable<FlowGraphMetric['change']> }) {
  const tone = getFlowMetricChangeTone(change.value, change.direction || 'higher_is_better');

  return (
    <span className={`adpulse-flow-metric__change adpulse-flow-metric__change--${tone}`}>
      <span>{change.value > 0 ? '+' : ''}{formatNumber(change.value, 1)}%</span>
      <em>{change.label}</em>
    </span>
  );
}

function DefaultFlowMetricIcon() {
  return (
    <svg aria-hidden="true" fill="none" focusable="false" viewBox="0 0 24 24">
      <path d="M5 17.5 9.3 13l3.6 2.8L19 7" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
      <path d="M5 7h5" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
    </svg>
  );
}

function getFlowWidthValue(flow: FlowDatum) {
  return Number.isFinite(flow.widthValue) && flow.widthValue !== undefined ? Math.max(0, flow.widthValue) : flow.value;
}

function inferColumn(id: string, sourceIds: Set<string>, targetIds: Set<string>): FlowColumn {
  if (id.startsWith('campaign:')) {
    return 'campaign';
  }

  if (id.startsWith('channel:')) {
    return 'channel';
  }

  if (id.startsWith('payment:')) {
    return 'payment';
  }

  if (sourceIds.has(id) && !targetIds.has(id)) {
    return 'campaign';
  }

  if (targetIds.has(id) && !sourceIds.has(id)) {
    return 'payment';
  }

  return 'channel';
}

function normalizeFlows(flows: FlowDatum[]) {
  const grouped = new Map<string, FlowDatum>();

  flows.forEach((flow) => {
    if (!flow.source || !flow.target || flow.source === flow.target || !Number.isFinite(flow.value) || flow.value <= 0) {
      return;
    }

    const key = `${flow.source}\u0000${flow.target}`;
    const widthValue = getFlowWidthValue(flow);
    const current = grouped.get(key);

    if (current) {
      current.value += flow.value;
      current.widthValue = (current.widthValue || 0) + widthValue;
    } else {
      grouped.set(key, { ...flow, widthValue });
    }
  });

  return Array.from(grouped.values());
}

function buildNodes(flows: FlowDatum[], providedNodes: FlowGraphNode[] | undefined) {
  const sourceIds = new Set(flows.map((flow) => flow.source));
  const targetIds = new Set(flows.map((flow) => flow.target));
  const ids = new Set([...(providedNodes || []).map((node) => node.id), ...sourceIds, ...targetIds]);
  const providedById = new Map((providedNodes || []).map((node) => [node.id, node]));
  const incoming = new Map<string, number>();
  const outgoing = new Map<string, number>();

  flows.forEach((flow) => {
    outgoing.set(flow.source, (outgoing.get(flow.source) || 0) + flow.value);
    incoming.set(flow.target, (incoming.get(flow.target) || 0) + flow.value);
  });

  return Array.from(ids).map((id) => {
    const provided = providedById.get(id);
    if (provided) {
      return provided;
    }

    const column = inferColumn(id, sourceIds, targetIds);
    const value = column === 'campaign' ? outgoing.get(id) || 0 : column === 'payment' ? incoming.get(id) || 0 : Math.max(incoming.get(id) || 0, outgoing.get(id) || 0);

    return {
      id,
      label: id,
      column,
      value,
      valueLabel: formatTooltipValue(value),
    } satisfies FlowGraphNode;
  });
}

function compareNodeValueThenLabel(a: FlowGraphNode, b: FlowGraphNode) {
  const leftIsOtherCampaign = a.column === 'campaign' && a.label.toLowerCase() === 'other campaigns';
  const rightIsOtherCampaign = b.column === 'campaign' && b.label.toLowerCase() === 'other campaigns';

  if (leftIsOtherCampaign !== rightIsOtherCampaign) {
    return leftIsOtherCampaign ? 1 : -1;
  }

  return b.value - a.value || a.label.localeCompare(b.label);
}

function isNotAttributedNode(node: FlowGraphNode) {
  const text = `${node.id} ${node.label}`.toLowerCase();
  return text.includes('not_attributed') || text.includes('not attributed');
}

function compareNotAttributedLast(a: FlowGraphNode, b: FlowGraphNode) {
  const leftIsNotAttributed = isNotAttributedNode(a);
  const rightIsNotAttributed = isNotAttributedNode(b);

  if (leftIsNotAttributed === rightIsNotAttributed) {
    return 0;
  }

  return leftIsNotAttributed ? 1 : -1;
}

function getWeightedIncomingOrder(
  nodeId: string,
  flows: FlowDatum[],
  nodeById: Map<string, FlowGraphNode>,
  sourceOrder: Map<string, number>,
  sourceColumn: FlowColumn,
) {
  let total = 0;
  let weighted = 0;

  flows.forEach((flow) => {
    if (flow.target !== nodeId || nodeById.get(flow.source)?.column !== sourceColumn) {
      return;
    }

    const order = sourceOrder.get(flow.source);
    if (order === undefined) {
      return;
    }

    total += flow.value;
    weighted += order * flow.value;
  });

  return total > 0 ? weighted / total : Number.POSITIVE_INFINITY;
}

function orderNodes(nodes: FlowGraphNode[], flows: FlowDatum[]) {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const campaigns = nodes
    .filter((node) => node.column === 'campaign')
    .sort((a, b) => compareNotAttributedLast(a, b) || compareNodeValueThenLabel(a, b));
  const channels = nodes
    .filter((node) => node.column === 'channel')
    .sort((a, b) => compareNotAttributedLast(a, b) || compareNodeValueThenLabel(a, b));
  const channelOrder = new Map(channels.map((node, index) => [node.id, index]));
  const payments = nodes
    .filter((node) => node.column === 'payment')
    .sort((a, b) => {
      const attributionOrder = compareNotAttributedLast(a, b);
      if (attributionOrder !== 0) {
        return attributionOrder;
      }

      const leftOrder = getWeightedIncomingOrder(a.id, flows, nodeById, channelOrder, 'channel');
      const rightOrder = getWeightedIncomingOrder(b.id, flows, nodeById, channelOrder, 'channel');

      return leftOrder - rightOrder || compareNodeValueThenLabel(a, b);
    });

  return { campaign: campaigns, channel: channels, payment: payments } satisfies Record<FlowColumn, FlowGraphNode[]>;
}

function getNodeGap(count: number) {
  if (count > 18) return 7;
  if (count > 11) return 9;
  if (count > 6) return 11;
  return 14;
}

function getNodeHeight(node: FlowGraphNode, columnCount: number) {
  const dense = columnCount > 12;
  const base = dense ? 48 : node.column === 'campaign' ? 58 : 64;
  const labelAllowance = !dense && node.label.length > 34 ? 8 : 0;
  const detailAllowance = !dense && node.detailLabel ? 13 : 0;

  return base + labelAllowance + detailAllowance;
}

function getColumnStackHeight(nodes: FlowGraphNode[]) {
  const gap = getNodeGap(nodes.length);
  return nodes.reduce((sum, node) => sum + getNodeHeight(node, nodes.length), 0) + Math.max(0, nodes.length - 1) * gap;
}

function getLayoutHeight(orderedNodes: Record<FlowColumn, FlowGraphNode[]>) {
  const maxColumnHeight = Math.max(...columnOrder.map((column) => getColumnStackHeight(orderedNodes[column])), 0);
  return Math.max(minViewBoxHeight, nodeAreaTop + maxColumnHeight + nodeAreaBottomPadding);
}

function distributeColumnNodes(orderedNodes: Record<FlowColumn, FlowGraphNode[]>, height: number) {
  const positioned = new Map<string, PositionedFlowNode>();
  const available = Math.max(0, height - nodeAreaTop - nodeAreaBottomPadding);

  columnOrder.forEach((column) => {
    const columnNodes = orderedNodes[column];
    const meta = columnMeta[column];
    const gap = getNodeGap(columnNodes.length);
    const totalHeight = getColumnStackHeight(columnNodes);
    const valueExtent = getValueExtent(columnNodes.map((node) => node.value));
    let y = nodeAreaTop + Math.max(0, (available - totalHeight) / 2);

    columnNodes.forEach((node) => {
      const nodeHeight = getNodeHeight(node, columnNodes.length);
      positioned.set(node.id, {
        ...node,
        x: meta.x,
        y,
        width: meta.width,
        height: nodeHeight,
        centerY: y + nodeHeight / 2,
        color: meta.color,
        intensity: getValueIntensity(node.value, valueExtent),
      });
      y += nodeHeight + gap;
    });
  });

  return positioned;
}

function getValueExtent(values: number[]): LinkWidthExtent {
  const validValues = values.filter((value) => Number.isFinite(value) && value >= 0);

  if (validValues.length === 0) {
    return { count: 0, max: 0, min: 0 };
  }

  return {
    count: validValues.length,
    max: Math.max(...validValues),
    min: Math.min(...validValues),
  };
}

function getValueIntensity(value: number, extent: LinkWidthExtent) {
  if (extent.max <= 0) {
    return 0.18;
  }

  if (extent.max <= extent.min) {
    return extent.count <= 1 ? 0.92 : 0.54;
  }

  const ratio = clamp((value - extent.min) / (extent.max - extent.min), 0, 1);
  return 0.16 + Math.pow(ratio, 0.74) * 0.84;
}

function getLinkStrokeWidth(value: number, extent: LinkWidthExtent) {
  if (extent.max <= 0) {
    return minLinkStrokeWidth;
  }

  if (extent.max <= extent.min) {
    return extent.count <= 1 ? (minLinkStrokeWidth + maxLinkStrokeWidth) / 2 : 1.35;
  }

  const ratio = clamp((value - extent.min) / (extent.max - extent.min), 0, 1);
  return minLinkStrokeWidth + Math.sqrt(ratio) * (maxLinkStrokeWidth - minLinkStrokeWidth);
}

function getSegmentKey(sourceColumn: FlowColumn, targetColumn: FlowColumn) {
  return `${sourceColumn}->${targetColumn}`;
}

function getSegmentWidthExtents(flows: FlowDatum[], positionedNodes: Map<string, PositionedFlowNode>) {
  const valuesBySegment = new Map<string, number[]>();

  flows.forEach((flow) => {
    const source = positionedNodes.get(flow.source);
    const target = positionedNodes.get(flow.target);

    if (!source || !target) {
      return;
    }

    const key = getSegmentKey(source.column, target.column);
    valuesBySegment.set(key, [...(valuesBySegment.get(key) || []), getFlowWidthValue(flow)]);
  });

  return new Map(Array.from(valuesBySegment.entries()).map(([key, values]) => [key, getValueExtent(values)]));
}

function getSegmentValueTotals(flows: FlowDatum[], positionedNodes: Map<string, PositionedFlowNode>) {
  const totals = new Map<string, number>();

  flows.forEach((flow) => {
    const source = positionedNodes.get(flow.source);
    const target = positionedNodes.get(flow.target);

    if (!source || !target) {
      return;
    }

    const key = getSegmentKey(source.column, target.column);
    totals.set(key, (totals.get(key) || 0) + flow.value);
  });

  return totals;
}

function assignLinkAnchors(links: PositionedFlowLink[]) {
  const sourceGroups = new Map<string, PositionedFlowLink[]>();
  const targetGroups = new Map<string, PositionedFlowLink[]>();

  links.forEach((link) => {
    sourceGroups.set(link.source.id, [...(sourceGroups.get(link.source.id) || []), link]);
    targetGroups.set(link.target.id, [...(targetGroups.get(link.target.id) || []), link]);
  });

  sourceGroups.forEach((group) => {
    const sorted = group.sort((a, b) => a.target.centerY - b.target.centerY || a.target.label.localeCompare(b.target.label));
    const node = sorted[0].source;
    const padding = clamp(node.height * 0.22, 10, 17);
    const start = node.y + padding;
    const end = node.y + node.height - padding;

    sorted.forEach((link, index) => {
      link.sourceY = sorted.length === 1 ? node.centerY : start + ((end - start) * index) / (sorted.length - 1);
    });
  });

  targetGroups.forEach((group) => {
    const sorted = group.sort((a, b) => a.source.centerY - b.source.centerY || a.source.label.localeCompare(b.source.label));
    const node = sorted[0].target;
    const padding = clamp(node.height * 0.22, 10, 17);
    const start = node.y + padding;
    const end = node.y + node.height - padding;

    sorted.forEach((link, index) => {
      link.targetY = sorted.length === 1 ? node.centerY : start + ((end - start) * index) / (sorted.length - 1);
    });
  });
}

function buildLayout(flows: FlowDatum[], nodes: FlowGraphNode[]): FlowLayout {
  const orderedNodes = orderNodes(nodes, flows);
  const height = getLayoutHeight(orderedNodes);
  const positionedNodes = distributeColumnNodes(orderedNodes, height);
  const segmentWidthExtents = getSegmentWidthExtents(flows, positionedNodes);
  const segmentTotals = getSegmentValueTotals(flows, positionedNodes);
  const positionedLinks = flows
    .map((flow, index) => {
      const source = positionedNodes.get(flow.source);
      const target = positionedNodes.get(flow.target);

      if (!source || !target || columnIndex[source.column] >= columnIndex[target.column]) {
        return null;
      }

      const widthValue = getFlowWidthValue(flow);
      const segmentKey = getSegmentKey(source.column, target.column);
      const segmentExtent = segmentWidthExtents.get(segmentKey) || getValueExtent([widthValue]);
      const segmentTotal = segmentTotals.get(segmentKey) || 0;

      return {
        id: `flow-${index}`,
        source,
        target,
        sourceY: source.centerY,
        targetY: target.centerY,
        value: flow.value,
        shareOfSegment: segmentTotal > 0 ? flow.value / segmentTotal : 0,
        strokeWidth: getLinkStrokeWidth(widthValue, segmentExtent),
        widthValue,
        intensity: getValueIntensity(widthValue, segmentExtent),
      } satisfies PositionedFlowLink;
    })
    .filter((link): link is PositionedFlowLink => Boolean(link));

  assignLinkAnchors(positionedLinks);

  return {
    height,
    links: positionedLinks,
    nodes: columnOrder.flatMap((column) => orderedNodes[column].map((node) => positionedNodes.get(node.id)).filter((node): node is PositionedFlowNode => Boolean(node))),
  };
}

function getFlowGradientCoordinates() {
  const x0 = columnMeta.campaign.x + columnMeta.campaign.width;
  const channelX = columnMeta.channel.x + columnMeta.channel.width / 2;
  const x1 = columnMeta.payment.x;
  const channelOffset = `${formatSvgNumber(clamp(((channelX - x0) / (x1 - x0)) * 100, 0, 100))}%`;

  return { channelOffset, x0, x1 };
}

function getLinkPath(link: PositionedFlowLink) {
  const x0 = link.source.x + link.source.width;
  const x1 = link.target.x;
  const y0 = link.sourceY;
  const y1 = link.targetY;
  const dx = Math.max(90, x1 - x0);
  const c0 = x0 + dx * 0.48;
  const c1 = x1 - dx * 0.48;

  return `M ${formatSvgNumber(x0)} ${formatSvgNumber(y0)} C ${formatSvgNumber(c0)} ${formatSvgNumber(y0)}, ${formatSvgNumber(c1)} ${formatSvgNumber(y1)}, ${formatSvgNumber(x1)} ${formatSvgNumber(y1)}`;
}

function getFlowLinkClassName(isActive: boolean, isFaded: boolean) {
  return `adpulse-flow-link${isActive ? ' is-active' : ''}${isFaded ? ' is-faded' : ''}`;
}

function buildTraceState(links: PositionedFlowLink[], hoveredNodeId: string | null, hoveredLinkId: string | null) {
  const nodeIds = new Set<string>();
  const linkIds = new Set<string>();

  if (!hoveredNodeId && !hoveredLinkId) {
    return { linkIds, nodeIds };
  }

  const incoming = new Map<string, PositionedFlowLink[]>();
  const outgoing = new Map<string, PositionedFlowLink[]>();
  links.forEach((link) => {
    incoming.set(link.target.id, [...(incoming.get(link.target.id) || []), link]);
    outgoing.set(link.source.id, [...(outgoing.get(link.source.id) || []), link]);
  });

  const seenBack = new Set<string>();
  const seenForward = new Set<string>();

  const walkBackward = (nodeId: string) => {
    if (seenBack.has(nodeId)) return;
    seenBack.add(nodeId);
    nodeIds.add(nodeId);
    (incoming.get(nodeId) || []).forEach((link) => {
      linkIds.add(link.id);
      nodeIds.add(link.source.id);
      walkBackward(link.source.id);
    });
  };

  const walkForward = (nodeId: string) => {
    if (seenForward.has(nodeId)) return;
    seenForward.add(nodeId);
    nodeIds.add(nodeId);
    (outgoing.get(nodeId) || []).forEach((link) => {
      linkIds.add(link.id);
      nodeIds.add(link.target.id);
      walkForward(link.target.id);
    });
  };

  if (hoveredLinkId) {
    const link = links.find((item) => item.id === hoveredLinkId);
    if (link) {
      linkIds.add(link.id);
      nodeIds.add(link.source.id);
      nodeIds.add(link.target.id);
      walkBackward(link.source.id);
      walkForward(link.target.id);
    }
  } else if (hoveredNodeId) {
    walkBackward(hoveredNodeId);
    walkForward(hoveredNodeId);
  }

  return { linkIds, nodeIds };
}

export function FlowLink({
  gradientIds,
  isActive,
  isFaded,
  link,
  onPointerEnter,
  onPointerLeave,
  onPointerMove,
}: {
  gradientIds: FlowLinkLayerIds;
  isActive: boolean;
  isFaded: boolean;
  link: PositionedFlowLink;
  onPointerEnter: (event: PointerEvent<SVGGElement>) => void;
  onPointerLeave: () => void;
  onPointerMove: (event: PointerEvent<SVGGElement>) => void;
}) {
  const path = getLinkPath(link);
  const strokeWidth = isActive ? Math.max(2.8, link.strokeWidth + 1.05) : link.strokeWidth;
  const style = {
    '--flow-link-core-opacity': formatSvgNumber(0.28 + link.intensity * 0.62),
    '--flow-link-glow-opacity': formatSvgNumber(0.04 + link.intensity * 0.52),
    '--flow-link-intensity': formatSvgNumber(link.intensity),
  } as CSSProperties;

  return (
    <g
      className={getFlowLinkClassName(isActive, isFaded)}
      data-intensity={formatSvgNumber(link.intensity)}
      data-source-id={link.source.id}
      data-target-id={link.target.id}
      data-flow-value={link.value}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPointerMove={onPointerMove}
      style={style}
    >
      <path
        className="adpulse-flow-link__glow"
        d={path}
        fill="none"
        filter={`url(#${gradientIds.softGlow})`}
        stroke={`url(#${gradientIds.glow})`}
        strokeWidth={Math.max(3.5, strokeWidth * (2.8 + link.intensity * 5.6))}
      />
      <path
        className="adpulse-flow-link__path"
        d={path}
        fill="none"
        stroke={`url(#${gradientIds.fill})`}
        strokeWidth={strokeWidth}
      />
      <path
        className="adpulse-flow-link__hit-area"
        d={path}
        fill="none"
        pointerEvents="stroke"
        stroke="transparent"
        strokeWidth={18}
      />
    </g>
  );
}

export function FlowNode({
  isActive,
  isFaded,
  node,
  onPointerEnter,
  onPointerLeave,
}: {
  isActive: boolean;
  isFaded: boolean;
  node: PositionedFlowNode;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
}) {
  const ariaLabel = `${node.label}: ${node.valueLabel}${node.shareLabel ? `, ${node.shareLabel}` : ''}${node.detailLabel ? `, ${node.detailLabel}` : ''}`;
  const style = {
    '--flow-node-color': node.color,
    '--flow-node-glow': columnMeta[node.column].glow,
    '--flow-node-glow-opacity': formatSvgNumber(0.12 + node.intensity * 0.56),
    '--flow-node-intensity': formatSvgNumber(node.intensity),
  } as CSSProperties;

  return (
    <>
    <foreignObject height={node.height} width={node.width} x={node.x} y={node.y}>
      <div className="adpulse-flow-node-host">
        <button
          aria-label={ariaLabel}
          className={`adpulse-flow-node adpulse-flow-node--${node.column}${isActive ? ' is-active' : ''}${isFaded ? ' is-faded' : ''}`}
          data-intensity={formatSvgNumber(node.intensity)}
          onBlur={onPointerLeave}
          onFocus={onPointerEnter}
          onPointerEnter={onPointerEnter}
          onPointerLeave={onPointerLeave}
          style={style}
          type="button"
        >
          <span aria-hidden="true" className="adpulse-flow-node__icon">{node.icon || node.label.slice(0, 1).toUpperCase()}</span>
          <span className="adpulse-flow-node__copy">
            {node.eyebrow ? <span className="adpulse-flow-node__eyebrow">{node.eyebrow}</span> : null}
            <strong>{node.label}</strong>
            <span className="adpulse-flow-node__value">
              {node.valueLabel}
              {node.shareLabel ? <span className="adpulse-flow-node__share">{node.shareLabel}</span> : null}
            </span>
            {node.detailLabel ? <span className="adpulse-flow-node__detail">{node.detailLabel}</span> : null}
          </span>
        </button>
      </div>
    </foreignObject>
    {isFaded ? <rect className="adpulse-flow-node-veil" height={node.height} rx={15} width={node.width} x={node.x} y={node.y} /> : null}
    </>
  );
}

function FlowMetricCards({ metrics }: { metrics: FlowGraphMetric[] }) {
  if (metrics.length === 0) {
    return null;
  }

  return (
    <div className="adpulse-flow-metric-row">
      {metrics.map((metric) => {
        const tone = metric.tone || 'blue';
        return (
          <article className={`adpulse-flow-metric adpulse-flow-metric--${tone}`} key={metric.id}>
            {metric.trendValues ? <FlowMetricSparkline values={metric.trendValues} /> : null}
            <div className="adpulse-flow-metric__heading">
              <span aria-hidden="true" className="adpulse-flow-metric__icon">{metric.icon || <DefaultFlowMetricIcon />}</span>
              <div className="adpulse-flow-metric__copy">
                <span className="adpulse-flow-metric__label">{metric.label}</span>
                {metric.subtitle ? <span className="adpulse-flow-metric__subtitle">{metric.subtitle}</span> : null}
              </div>
            </div>
            <strong className="adpulse-flow-metric__value">{metric.value}</strong>
            {metric.change ? <FlowMetricChange change={metric.change} /> : null}
            {metric.detail ? <p className="adpulse-flow-metric__detail">{metric.detail}</p> : null}
          </article>
        );
      })}
    </div>
  );
}

export function FlowGraph({
  columnSummaries,
  controls,
  flows,
  metrics = [],
  nodes,
  note = 'Hover a node or line to isolate the upstream and downstream path. Thin lines represent visible flow value.',
}: FlowGraphProps) {
  const gradientPrefix = useId().replace(/:/g, '');
  const flowGradientId = `${gradientPrefix}-link-flow`;
  const flowGlowGradientId = `${gradientPrefix}-link-glow`;
  const flowSoftGlowId = `${gradientPrefix}-link-soft-glow`;
  const flowLayerIds: FlowLinkLayerIds = {
    fill: flowGradientId,
    glow: flowGlowGradientId,
    softGlow: flowSoftGlowId,
  };
  const flowGradient = getFlowGradientCoordinates();
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredLinkId, setHoveredLinkId] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<FlowTooltipState | null>(null);
  const normalizedFlows = useMemo(() => normalizeFlows(flows), [flows]);
  const graphNodes = useMemo(() => buildNodes(normalizedFlows, nodes), [nodes, normalizedFlows]);
  const layout = useMemo(() => buildLayout(normalizedFlows, graphNodes), [graphNodes, normalizedFlows]);
  const trace = useMemo(() => buildTraceState(layout.links, hoveredNodeId, hoveredLinkId), [hoveredLinkId, hoveredNodeId, layout.links]);
  const summaries = columnSummaries && columnSummaries.length > 0 ? columnSummaries : fallbackColumnSummaries;
  const hasActiveTrace = Boolean(hoveredNodeId || hoveredLinkId);

  const updateTooltipPosition = (event: PointerEvent<SVGGElement>, link: PositionedFlowLink) => {
    const svg = event.currentTarget.ownerSVGElement;
    if (!svg) {
      return;
    }

    const rect = svg.getBoundingClientRect();
    const clientX = Number.isFinite(event.clientX) ? event.clientX : rect.left;
    const clientY = Number.isFinite(event.clientY) ? event.clientY : rect.top;
    setTooltip({
      x: clientX - rect.left,
      y: clientY - rect.top,
      source: link.source.label,
      target: link.target.label,
      value: link.value,
      shareOfSegment: link.shareOfSegment,
    });
  };

  if (normalizedFlows.length === 0 || layout.nodes.length === 0 || layout.links.length === 0) {
    return <div className="adpulse-empty-panel">Flow data is not available for the selected date range.</div>;
  }

  return (
    <div className="adpulse-flow-graph">
      <p className="adpulse-flow-scroll-hint">Swipe the chart sideways to see all of it.</p>
      <div className="adpulse-flow-canvas">
        <svg aria-label="Campaign to channel to payment flow graph" className="adpulse-flow-svg" role="img" viewBox={`0 0 ${viewBoxWidth} ${formatSvgNumber(layout.height)}`}>
          <defs>
            <filter colorInterpolationFilters="sRGB" height="260%" id={flowSoftGlowId} width="260%" x="-80%" y="-80%">
              <feGaussianBlur in="SourceGraphic" result="blur" stdDeviation="4" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <linearGradient gradientUnits="userSpaceOnUse" id={flowGradientId} x1={flowGradient.x0} x2={flowGradient.x1} y1="0" y2="0">
              <stop offset="0%" stopColor={columnMeta.campaign.color} stopOpacity="0.78" />
              <stop offset={flowGradient.channelOffset} stopColor={columnMeta.channel.color} stopOpacity="0.84" />
              <stop offset="100%" stopColor={columnMeta.payment.color} stopOpacity="0.8" />
            </linearGradient>
            <linearGradient gradientUnits="userSpaceOnUse" id={flowGlowGradientId} x1={flowGradient.x0} x2={flowGradient.x1} y1="0" y2="0">
              <stop offset="0%" stopColor={columnMeta.campaign.glowColor} stopOpacity="0.78" />
              <stop offset={flowGradient.channelOffset} stopColor={columnMeta.channel.glowColor} stopOpacity="0.75" />
              <stop offset="100%" stopColor={columnMeta.payment.glowColor} stopOpacity="0.8" />
            </linearGradient>
          </defs>

          <rect className="adpulse-flow-svg__backdrop" height="100%" rx="16" width="100%" x="0" y="0" />

          {summaries.map((summary) => {
            const meta = columnMeta[summary.column];
            return (
              <g className={`adpulse-flow-column-label adpulse-flow-column-label--${summary.column}`} key={summary.column} textAnchor={meta.headerAnchor} transform={`translate(${meta.headerX} 22)`}>
                <text className="adpulse-flow-column-label__title" x="0" y="0">{summary.title}</text>
                <text className="adpulse-flow-column-label__subtitle" x="0" y="26">{summary.subtitle}</text>
                <text className="adpulse-flow-column-label__value" x="0" y="58">{summary.value}</text>
              </g>
            );
          })}

          <g className="adpulse-flow-links">
            <g className="adpulse-flow-link-ribbons">
              {layout.links.map((link) => {
                const isActive = trace.linkIds.has(link.id);
                const isFaded = hasActiveTrace && !isActive;
                return (
                  <FlowLink
                    gradientIds={flowLayerIds}
                    isActive={isActive}
                    isFaded={isFaded}
                    key={link.id}
                    link={link}
                    onPointerEnter={(event) => {
                      setHoveredLinkId(link.id);
                      setHoveredNodeId(null);
                      updateTooltipPosition(event, link);
                    }}
                    onPointerLeave={() => {
                      setHoveredLinkId(null);
                      setTooltip(null);
                    }}
                    onPointerMove={(event) => updateTooltipPosition(event, link)}
                  />
                );
              })}
            </g>
          </g>

          <g className="adpulse-flow-nodes">
            {layout.nodes.map((node) => {
              const isActive = trace.nodeIds.has(node.id);
              const isFaded = hasActiveTrace && !isActive;
              return (
                <FlowNode
                  isActive={isActive}
                  isFaded={isFaded}
                  key={node.id}
                  node={node}
                  onPointerEnter={() => {
                    setHoveredNodeId(node.id);
                    setHoveredLinkId(null);
                    setTooltip(null);
                  }}
                  onPointerLeave={() => setHoveredNodeId(null)}
                />
              );
            })}
          </g>
        </svg>
        {tooltip ? (
          <div className="adpulse-flow-tooltip" style={{ left: tooltip.x, top: tooltip.y } as CSSProperties}>
            <strong>{tooltip.source} -&gt; {tooltip.target}</strong>
            <span>{formatTooltipValue(tooltip.value)} value</span>
            <span>{formatTooltipValue(tooltip.shareOfSegment * 100)}% of this leg</span>
          </div>
        ) : null}
      </div>

      {controls}
      <FlowMetricCards metrics={metrics} />
      <p className="adpulse-flow-note">{note}</p>
    </div>
  );
}
