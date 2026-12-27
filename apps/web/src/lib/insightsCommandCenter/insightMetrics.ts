import { getPlatformLabel } from '../reportTable';
import type { InsightItem } from '../types';

export function uniqueNonEmptyStrings(values: Array<string | null | undefined>, limit = 4) {
  const seen = new Set<string>();
  const uniqueValues: string[] = [];

  values.forEach((value) => {
    const trimmedValue = value?.trim();
    const key = trimmedValue?.toLowerCase();
    if (!trimmedValue || !key || seen.has(key)) {
      return;
    }

    seen.add(key);
    uniqueValues.push(trimmedValue);
  });

  return uniqueValues.slice(0, limit);
}

export function formatItemCount(count: number, singularLabel: string, pluralLabel = `${singularLabel}s`) {
  return count === 1 ? `1 ${singularLabel}` : `${count} ${pluralLabel}`;
}

type InsightMetricName = keyof NonNullable<InsightItem['metrics']>;

export const trafficProblemTypes = new Set<InsightItem['type']>([
  'cost_increase',
  'engagement_drop',
  'traffic_quality_issue',
  'traffic_without_results',
]);

export function metricCurrent(insight: InsightItem, metricName: InsightMetricName) {
  const value = insight.metrics?.[metricName]?.current;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function metricDelta(insight: InsightItem, metricName: InsightMetricName) {
  const value = insight.metrics?.[metricName]?.deltaPercentage;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function metricBaseline(insight: InsightItem, metricName: InsightMetricName) {
  const value = insight.metrics?.[metricName]?.baseline;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function shortenVisibleText(value: string | null | undefined, fallback: string, maxLength = 60) {
  const normalized = (value || fallback).replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, Math.max(0, maxLength - 3)).trimEnd()}...`;
}

export function firstNonEmpty(values: Array<string | null | undefined>) {
  return values.find((value) => value?.trim())?.trim() || null;
}

export function getInsightPlatformLabel(insight: InsightItem) {
  return insight.platform ? getPlatformLabel(insight.platform) : undefined;
}

export function getInsightCurrency(insight: InsightItem) {
  return insight.currency || 'EUR';
}

type RuntimeMetricChange = {
  baseline?: unknown;
  current?: unknown;
  deltaPercentage?: unknown;
};

function runtimeMetric(insight: InsightItem, metricName: string) {
  const metrics = insight.metrics as Record<string, RuntimeMetricChange> | undefined;
  return metrics?.[metricName] || null;
}

function runtimeMetricCurrent(insight: InsightItem, metricName: string) {
  const value = runtimeMetric(insight, metricName)?.current;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function runtimeMetricBaseline(insight: InsightItem, metricName: string) {
  const value = runtimeMetric(insight, metricName)?.baseline;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function runtimeMetricDelta(insight: InsightItem, metricName: string) {
  const value = runtimeMetric(insight, metricName)?.deltaPercentage;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function firstRuntimeMetricCurrent(insight: InsightItem, metricNames: string[]) {
  for (const metricName of metricNames) {
    const value = runtimeMetricCurrent(insight, metricName);
    if (value !== null) {
      return value;
    }
  }

  return null;
}

export function firstRuntimeMetricBaseline(insight: InsightItem, metricNames: string[]) {
  for (const metricName of metricNames) {
    const value = runtimeMetricBaseline(insight, metricName);
    if (value !== null) {
      return value;
    }
  }

  return null;
}

export function firstRuntimeMetricDelta(insight: InsightItem, metricNames: string[]) {
  for (const metricName of metricNames) {
    const value = runtimeMetricDelta(insight, metricName);
    if (value !== null) {
      return value;
    }
  }

  return null;
}

export function hasMessageMetric(insight: InsightItem) {
  return firstRuntimeMetricCurrent(insight, ['messages', 'conversations', 'messengerConversations', 'messageConversations']) !== null;
}

export function isLearningInsight(insight: InsightItem) {
  return insight.type === 'early_learning'
    || insight.priorityGroup === 'learning'
    || insight.priority?.tier === 'learning'
    || insight.comparativeState === 'learning_low_volume'
    || insight.isProvisional;
}
