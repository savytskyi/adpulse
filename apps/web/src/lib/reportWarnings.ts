import type { ReportDataWarning } from './types';

type WarningCarrier = {
  warnings?: ReportDataWarning[];
} | null | undefined;

export function collectReportWarningMessages(sources: WarningCarrier[]) {
  return Array.from(new Set(
    sources.flatMap((source) => source?.warnings?.map((warning) => warning.message) || []),
  ));
}
