import type { Prisma, ReportDataCompleteness, ReportRunKind } from '../../../generated/prisma/client';
import type { ReportingCompleteness, ReportRunKindSlug } from '../types';

export const reportRunKindToDb: Record<ReportRunKindSlug, ReportRunKind> = {
  preview: 'PREVIEW',
  daily_snapshot: 'DAILY_SNAPSHOT',
  manual_delivery: 'MANUAL_DELIVERY',
  scheduled_delivery: 'SCHEDULED_DELIVERY',
};

export const reportRunKindDbToSlug: Record<ReportRunKind, ReportRunKindSlug> = {
  PREVIEW: 'preview',
  DAILY_SNAPSHOT: 'daily_snapshot',
  MANUAL_DELIVERY: 'manual_delivery',
  SCHEDULED_DELIVERY: 'scheduled_delivery',
};

export function completenessToDb(completeness: ReportingCompleteness): ReportDataCompleteness | null {
  switch (completeness) {
    case 'complete': return 'COMPLETE';
    case 'partial': return 'PARTIAL';
    case 'unavailable': return 'UNAVAILABLE';
    default: return null;
  }
}

export function completenessFromDb(value: ReportDataCompleteness | null | undefined): ReportingCompleteness {
  return value ? value.toLowerCase() as ReportingCompleteness : 'unknown';
}

export function isPublishedReportRun({ status }: { status?: string | null }) {
  return status !== 'PENDING' && status !== 'RUNNING' && status !== 'INTERRUPTED';
}

/** A run that failed, was filtered, was a preview or lacks part of its data never matches. Neither does a run without a recorded kind. */
export const completeDailySnapshotWhere = {
  status: 'SUCCESS',
  kind: 'DAILY_SNAPSHOT',
  dataCompleteness: 'COMPLETE',
} satisfies Prisma.ReportRunWhereInput;
