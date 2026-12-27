import type { ReportingProvenance, ReportRunKind, ReportRunState } from './types';

const sourceLabels: Record<NonNullable<ReportingProvenance['source']>, string> = {
  live_provider: 'Ad platform data',
  saved_report_runs: 'Saved daily reports',
  synthetic: 'Synthetic demo data',
};

const completenessLabels: Record<ReportingProvenance['completeness'], string> = {
  complete: 'Complete',
  partial: 'Partial data',
  unavailable: 'Data unavailable',
  unknown: 'Completeness not recorded',
};

const finalityLabels: Record<NonNullable<ReportingProvenance['finality']>, string> = {
  open: 'Can still change',
  settled: 'Settled',
};

const kindLabels: Record<ReportRunKind, string> = {
  preview: 'Preview',
  daily_snapshot: 'Daily snapshot',
  manual_delivery: 'Sent manually',
  scheduled_delivery: 'Scheduled delivery',
};

/** Only complete figures need this. Anything less already says that data is missing. */
export function describeFinality(provenance: ReportingProvenance | null | undefined) {
  if (provenance?.completeness !== 'complete' || !provenance.finality) return null;
  // A saved or sent report never changes itself. Only the source can move on.
  const isFixed = provenance.kind === 'preview' || provenance.kind === 'manual_delivery' || provenance.kind === 'scheduled_delivery';
  return isFixed && provenance.finality === 'open' ? 'Made before the figures settled' : finalityLabels[provenance.finality];
}

/** Where the figures come from and how much of the scope they cover. */
export function describeReportDataSource(provenance: ReportingProvenance | null | undefined) {
  if (!provenance) return null;
  return [provenance.source ? sourceLabels[provenance.source] : null, completenessLabels[provenance.completeness], describeFinality(provenance)].filter(Boolean).join(' · ');
}

export function describeReportRun(run: ReportRunState) {
  return [
    run.kind ? kindLabels[run.kind] : 'Kind not recorded',
    run.status?.toLowerCase() === 'failed' ? 'Failed' : completenessLabels[run.dataCompleteness || 'unknown'],
  ].join(' · ');
}
