export type AudienceMovementStatus = 'exact' | 'inferred' | 'partial' | 'unavailable';

export type AudienceMovementObservation = {
  date: string;
  source: string;
  sourceKey?: string | null;
  cumulativeValue: number | null;
  deltaValue: number | null;
  newAudience?: number | null;
  audienceLoss?: number | null;
  movementStatus?: AudienceMovementStatus;
};

export function resolveAudienceMovement(row: Pick<AudienceMovementObservation, 'deltaValue' | 'newAudience' | 'audienceLoss' | 'movementStatus'>) {
  const { newAudience, audienceLoss, deltaValue } = row;
  if (row.movementStatus !== 'unavailable' && newAudience != null && audienceLoss != null) {
    return { newAudience, audienceLoss, netAudienceChange: newAudience - audienceLoss, status: row.movementStatus ?? 'exact' as const };
  }
  if (deltaValue == null || row.movementStatus === 'unavailable') {
    return { newAudience: null, audienceLoss: null, netAudienceChange: null, status: 'unavailable' as const };
  }
  const inferredGains = newAudience ?? (audienceLoss == null ? Math.max(deltaValue, 0) : deltaValue + audienceLoss);
  const inferredLosses = audienceLoss ?? inferredGains - deltaValue;
  // A one-sided count that disagrees with the net cannot establish its counterpart.
  if (inferredGains < 0 || inferredLosses < 0) {
    return { newAudience: null, audienceLoss: null, netAudienceChange: deltaValue, status: 'partial' as const };
  }
  return { newAudience: inferredGains, audienceLoss: inferredLosses, netAudienceChange: deltaValue, status: 'inferred' as const };
}

export function summarizeAudienceMovementStatus(statuses: AudienceMovementStatus[]): AudienceMovementStatus {
  if (statuses.length === 0 || statuses.every((status) => status === 'unavailable')) return 'unavailable';
  if (statuses.some((status) => status === 'unavailable' || status === 'partial')) return 'partial';
  return statuses.includes('inferred') ? 'inferred' : 'exact';
}

export function hasCompleteAudienceMovement(status: AudienceMovementStatus) {
  return status === 'exact' || status === 'inferred';
}

export function sumAudienceMovement(rows: ReturnType<typeof resolveAudienceMovement>[]) {
  const status = summarizeAudienceMovementStatus(rows.map((row) => row.status));
  const sum = (key: 'newAudience' | 'audienceLoss' | 'netAudienceChange') => rows.some((row) => row[key] != null)
    ? rows.reduce((total, row) => total + (row[key] ?? 0), 0)
    : null;
  return { status, newAudience: sum('newAudience'), audienceLoss: sum('audienceLoss'), netAudienceChange: sum('netAudienceChange') };
}

export function buildAudienceMovementDays(
  observations: AudienceMovementObservation[],
  dates: string[],
  sources: Map<string, string>,
) {
  const observationsByDay = new Map(observations.map((row) => [`${row.sourceKey ?? row.source}:${row.date}`, row]));
  const countEndingAudience = (rows: (number | null | undefined)[]) => rows.length > 0 && rows.every((value) => value != null)
    ? rows.reduce<number>((total, value) => total + (value ?? 0), 0)
    : null;
  return dates.map((date) => {
    const previousDate = new Date(`${date}T00:00:00Z`);
    previousDate.setUTCDate(previousDate.getUTCDate() - 1);
    const previousDay = previousDate.toISOString().slice(0, 10);
    const rows = [...sources].map(([key, source]) => {
      const row = observationsByDay.get(`${key}:${date}`);
      const previous = observationsByDay.get(`${key}:${previousDay}`)?.cumulativeValue;
      const ending = row?.cumulativeValue ?? null;
      const snapshotDelta = ending != null && previous != null ? ending - previous : null;
      const movement = row?.movementStatus === 'unavailable' && snapshotDelta !== null
        ? resolveAudienceMovement({ deltaValue: snapshotDelta, movementStatus: 'inferred' })
        : resolveAudienceMovement({ ...row, deltaValue: row?.deltaValue ?? snapshotDelta });
      return {
        source, key, ending, previous,
        ...movement,
      };
    });
    return {
      date, rows,
      openingAudience: countEndingAudience(rows.map((row) => row.previous)),
      endingAudience: countEndingAudience(rows.map((row) => row.ending)),
      ...sumAudienceMovement(rows),
    };
  });
}

export function audienceMovementSourceKey(source: { provider: string; sourceId: string }) {
  return `${source.provider}:${source.sourceId}`;
}

export function toAudienceMovementObservation(row: {
  date: string;
  provider: string;
  sourceId: string;
  netNewAudience: number | null;
  audienceCountEndOfDay: number | null;
  newAudience?: number | null;
  audienceLoss?: number | null;
  movementStatus?: AudienceMovementStatus;
}): AudienceMovementObservation {
  return {
    date: row.date,
    source: row.provider,
    sourceKey: audienceMovementSourceKey(row),
    deltaValue: row.netNewAudience,
    cumulativeValue: row.audienceCountEndOfDay,
    newAudience: row.newAudience,
    audienceLoss: row.audienceLoss,
    movementStatus: row.movementStatus,
  };
}
