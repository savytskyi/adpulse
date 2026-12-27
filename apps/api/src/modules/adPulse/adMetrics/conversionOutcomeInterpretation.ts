import { resolveAccountInterpretation, type AccountInterpretationSummary } from './accountInterpretation';
import {
  buildConversionOutcomeCardContext as formatCardContext,
  buildConversionOutcomeNarrativeLines as formatNarrativeLines,
  type ConversionOutcomeInterpretation,
} from '../conversionOutcomePolicy';

export {
  buildConversionOutcomeInterpretation,
  classifyConversionOutcome,
  formatOutcomeLabel,
  type ConversionOutcomeCategory,
  type ConversionOutcomeClassification,
  type ConversionOutcomeInterpretation,
  type ConversionOutcomeMode,
  type ConversionOutcomeOptions,
  type ConversionOutcomeOverride,
  type ConversionQualityTier,
  type ConversionStrength,
} from '../conversionOutcomePolicy';

export function buildConversionOutcomeNarrativeLines(
  interpretation: ConversionOutcomeInterpretation | null,
  accountInterpretationInput?: AccountInterpretationSummary | null,
) {
  return formatNarrativeLines(interpretation, resolveAccountInterpretation(accountInterpretationInput || undefined));
}

export function buildConversionOutcomeCardContext(
  interpretation: ConversionOutcomeInterpretation | null,
  accountInterpretationInput?: AccountInterpretationSummary | null,
) {
  return formatCardContext(interpretation, resolveAccountInterpretation(accountInterpretationInput || undefined));
}
