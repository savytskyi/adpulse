import { defaultAudienceCalculationMode, isAudienceCalculationMode } from '../services/reports/funnelAudienceCalculation';
import type { AudienceCalculationMode } from '../services/reports/funnelImpactModels';
import { readStoredJson, writeStoredJson } from './localStorage';

export const AUDIENCE_CALCULATION_STORAGE_KEY = 'ad-pulse-audience-calculation-mode';

export function readStoredAudienceCalculationMode(fallback: AudienceCalculationMode = defaultAudienceCalculationMode) {
  const storedValue = readStoredJson<unknown>(AUDIENCE_CALCULATION_STORAGE_KEY);

  return typeof storedValue === 'string' && isAudienceCalculationMode(storedValue) ? storedValue : fallback;
}

export function writeStoredAudienceCalculationMode(mode: AudienceCalculationMode) {
  writeStoredJson(AUDIENCE_CALCULATION_STORAGE_KEY, mode);
}
