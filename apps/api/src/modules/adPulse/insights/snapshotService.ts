import { makeGroupedInsights } from './ruleUtils';
import { buildInsightSnapshotScopeKey, type InsightSnapshotScopeInput } from './snapshotScope';
import {
  PrismaDailyInsightSnapshotRepository,
  type DailyInsightSnapshotRepository,
  type StoredDailyInsightsPayload,
} from './snapshotRepository';
import type { DateRange } from '../types';
import type { DailyInsightsResponse } from './types';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

function stripGroupedInsights(response: DailyInsightsResponse): StoredDailyInsightsPayload {
  const { groupedBySeverity: _groupedBySeverity, ...payload } = response;
  return payload;
}

function hydrateGroupedInsights(payload: StoredDailyInsightsPayload): DailyInsightsResponse {
  const { sourceRevision: _sourceRevision, ...response } = payload;
  return {
    ...response,
    groupedBySeverity: makeGroupedInsights(payload.insights),
  };
}

export class DailyInsightSnapshotService {
  constructor(private readonly repository: DailyInsightSnapshotRepository = new PrismaDailyInsightSnapshotRepository()) {}

  async get(tenantScope: AdPulseTenantScope, range: DateRange, scope: InsightSnapshotScopeInput = {}, sourceRevision?: string) {
    const snapshot = await this.repository.findByScope(tenantScope, buildInsightSnapshotScopeKey(scope), range);
    if (!snapshot || snapshot.payload.sourceRevision !== sourceRevision) {
      return null;
    }
    return hydrateGroupedInsights(snapshot.payload);
  }

  async upsert(tenantScope: AdPulseTenantScope, range: DateRange, scope: InsightSnapshotScopeInput, response: DailyInsightsResponse, sourceRevision?: string) {
    await this.repository.upsert(
      tenantScope,
      buildInsightSnapshotScopeKey(scope),
      range,
      { ...stripGroupedInsights(response), ...(sourceRevision ? { sourceRevision } : {}) },
    );
  }
}

export const dailyInsightSnapshotTestUtils = {
  hydrateGroupedInsights,
  stripGroupedInsights,
};
