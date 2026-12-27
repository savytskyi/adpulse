export const defaultReportAttributionModel = 'last_click';

export const reportAttributionModelOptions = [
  { value: 'last_click', label: 'Last click', description: 'Credit the latest ad or link click. Later visits and joins are ignored.' },
  { value: 'first_touch', label: 'First touch', description: 'Credit the first eligible touch in the lookback window.' },
  { value: 'last_touch', label: 'Last touch', description: 'Credit the latest touch of any kind, including community joins.' },
  { value: 'linear', label: 'Linear', description: 'Split each sale equally between all touches in the lookback window.' },
  { value: 'community_aware', label: 'Community aware', description: 'Prefer the latest community join before falling back to the last click.' },
] as const;

export type ReportAttributionModel = typeof reportAttributionModelOptions[number]['value'];

const reportAttributionModels = new Set<string>(reportAttributionModelOptions.map((option) => option.value));

export function isReportAttributionModel(value: unknown): value is ReportAttributionModel {
  return typeof value === 'string' && reportAttributionModels.has(value);
}

export function getReportAttributionModelLabel(value: ReportAttributionModel) {
  return reportAttributionModelOptions.find((option) => option.value === value)?.label || value;
}
