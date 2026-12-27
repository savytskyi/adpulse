import { buildOperationalAnomalyWarnings } from './reportDataWarnings';
import type { OperationalAnomaly } from '../insights/anomalyDetection';

function anomaly(overrides: Partial<OperationalAnomaly>): OperationalAnomaly {
  return {
    type: 'budget_reset',
    entityId: 'campaign-1',
    entityLevel: 'campaign',
    entityName: 'Main Campaign',
    platform: 'meta',
    accountId: 'account-1',
    accountName: 'Growth',
    severity: 'high',
    confidence: 0.9,
    detectedAt: '2026-04-10',
    window: { current: { start: '2026-04-10', end: '2026-04-10' }, baseline: null, comparison: null },
    explanation: 'Main Campaign budget changed.',
    suggestedAction: 'Confirm the change was intentional.',
    relatedMetrics: {},
    ...overrides,
  };
}

describe('report data anomaly warnings', () => {
  it('turns operational anomalies into conservative report diagnostics', () => {
    const warnings = buildOperationalAnomalyWarnings([
      anomaly({ type: 'budget_reset', severity: 'high' }),
      anomaly({ type: 'attribution_lag', severity: 'low', explanation: 'Late conversions may still land.' }),
    ]);

    expect(warnings).toEqual([{
      code: 'operational_anomaly',
      message: 'Operational diagnostic: Main Campaign budget changed. Confirm the change was intentional.',
      affectedAccounts: [],
    }]);
  });
});
