import { describe, expect, it } from 'vitest';
import { describeReportDataSource, describeReportRun } from './reportDataSource';
import type { ReportingProvenance } from './types';

const provenance: ReportingProvenance = {
  workspaceId: 'w', accountScopeKeys: [], range: { start: '2026-04-01', end: '2026-04-01' }, currency: 'EUR', timezone: 'UTC',
  generatedAt: '2026-04-02T00:00:00.000Z', completeness: 'complete', warnings: [],
};

describe('report data source labels', () => {
  it('names synthetic data and the coverage', () => {
    expect(describeReportDataSource({ ...provenance, source: 'synthetic' })).toBe('Synthetic demo data · Complete');
    expect(describeReportDataSource({ ...provenance, source: 'live_provider', completeness: 'unavailable' })).toBe('Ad platform data · Data unavailable');
    expect(describeReportDataSource(null)).toBeNull();
  });

  it('says whether complete figures can still change', () => {
    const live = { ...provenance, source: 'live_provider' as const, kind: 'live' as const };
    expect(describeReportDataSource({ ...live, finality: 'open' })).toBe('Ad platform data · Complete · Can still change');
    expect(describeReportDataSource({ ...live, finality: 'settled' })).toBe('Ad platform data · Complete · Settled');
    expect(describeReportDataSource({ ...live, kind: 'scheduled_delivery', finality: 'open' })).toBe('Ad platform data · Complete · Made before the figures settled');
    expect(describeReportDataSource({ ...live, completeness: 'partial', finality: 'open' })).toBe('Ad platform data · Partial data');
  });

  it('separates previews, snapshots and failed deliveries, and does not guess for old runs', () => {
    expect(describeReportRun({ kind: 'preview', status: 'partial', dataCompleteness: 'partial' })).toBe('Preview · Partial data');
    expect(describeReportRun({ kind: 'daily_snapshot', status: 'success', dataCompleteness: 'complete' })).toBe('Daily snapshot · Complete');
    expect(describeReportRun({ kind: 'scheduled_delivery', status: 'failed', dataCompleteness: 'complete' })).toBe('Scheduled delivery · Failed');
    expect(describeReportRun({ kind: null, status: 'success' })).toBe('Kind not recorded · Completeness not recorded');
  });
});
