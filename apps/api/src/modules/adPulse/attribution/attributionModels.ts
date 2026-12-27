export const DEFAULT_ATTRIBUTION_WINDOW_DAYS = 30;
export const CANONICAL_ATTRIBUTION_MODEL = 'last_click';
/**
 * v2: last_click needs click evidence, and every conversion has explicit credits that add up to it.
 * v1 rows stay in the database unchanged and are never mixed with v2. See docs/attribution-models.md.
 */
export const CANONICAL_ATTRIBUTION_MODEL_VERSION = 'v2';
/** Answers "where did this customer come from", including joins and visits. */
export const SOURCE_ATTRIBUTION_MODEL = 'last_touch';

export const SUPPORTED_ATTRIBUTION_MODELS = [
  'last_click',
  'first_touch',
  'last_touch',
  'linear',
  'community_aware',
] as const;

export type AttributionModel = typeof SUPPORTED_ATTRIBUTION_MODELS[number];
