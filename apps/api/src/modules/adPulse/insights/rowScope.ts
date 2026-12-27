import type { DateRange } from '../types';
import type { DailyInsight, DailyMetricRow } from './types';

/** The ad set or ad group of a row. Meta reports ads, which count toward their ad set. */
export function resolveLowerLevel(row: DailyMetricRow) {
  const usesParentAdSet = row.entityLevel === 'subcampaign' && row.entityType === 'meta_ad' && row.adSetId;

  return {
    id: usesParentAdSet
      ? row.adSetId || null
      : row.entityLevel === 'subcampaign'
        ? row.entityId || null
        : row.adSetId || null,
    name: usesParentAdSet
      ? row.adSetName || null
      : row.entityLevel === 'subcampaign'
        ? row.entityName || null
        : row.adSetName || null,
  };
}

type RowScope = Pick<DailyInsight, 'platform' | 'accountId' | 'entityLevel' | 'entityId'>;
type RangeIndex = {
  rows: DailyMetricRow[];
  byCampaignId: Map<string, DailyMetricRow[]>;
  byLowerLevelId: Map<string, DailyMetricRow[]>;
};

// Every insight and entity asks for its own rows. Without the index each question would scan the whole history.
const indexesByRows = new WeakMap<DailyMetricRow[], Map<string, RangeIndex>>();

function append(target: Map<string, DailyMetricRow[]>, key: string, row: DailyMetricRow) {
  const rows = target.get(key);
  if (rows) rows.push(row);
  else target.set(key, [row]);
}

function indexRange(rows: DailyMetricRow[], range: DateRange): RangeIndex {
  const indexes = indexesByRows.get(rows) ?? new Map<string, RangeIndex>();
  indexesByRows.set(rows, indexes);
  const key = `${range.start}:${range.end}`;
  let index = indexes.get(key);
  if (!index) {
    index = { rows: rows.filter((row) => row.date >= range.start && row.date <= range.end), byCampaignId: new Map(), byLowerLevelId: new Map() };
    for (const row of index.rows) {
      append(index.byCampaignId, row.campaignId, row);
      const lowerLevelId = resolveLowerLevel(row).id;
      if (lowerLevelId) append(index.byLowerLevelId, lowerLevelId, row);
    }
    indexes.set(key, index);
  }
  return index;
}

/** The rows of one account, campaign or ad set in a range, in their original order. Do not change `rows` afterwards. */
export function selectScopeRows(rows: DailyMetricRow[], range: DateRange, scope: RowScope): DailyMetricRow[] {
  const index = indexRange(rows, range);
  const candidates = scope.entityLevel === 'campaign' ? index.byCampaignId.get(scope.entityId)
    : scope.entityLevel === 'adset' ? index.byLowerLevelId.get(scope.entityId)
    : index.rows;
  return (candidates ?? []).filter((row) => (
    (!scope.platform || row.platform === scope.platform) && (!scope.accountId || row.accountId === scope.accountId)
  ));
}
