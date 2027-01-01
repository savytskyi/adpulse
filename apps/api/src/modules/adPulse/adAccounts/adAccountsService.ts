import { getDashboardOverview as getDashboardOverviewForUser } from './adPulseDashboardOverview';
import {
  completePlatformConnection as completePlatformConnectionForUser,
  disconnectPlatform as disconnectPlatformForUser,
  listIntegrations as listIntegrationsForUser,
  selectAccounts as selectAccountsForUser,
  startPlatformConnection as startPlatformConnectionForUser,
  syncPlatformAccounts as syncPlatformAccountsForUser,
} from './adPulseIntegrationLifecycle';
import { connectAuthorizedPlatform as connectAuthorizedPlatformForUser } from './connectAuthorizedPlatform';
import type { ConfirmChoice } from './platformAuthorization';
import type { RequestWorkspaceContext } from '../../../types';
import { DashboardOverview } from '../types';
import type { seedConnectedPlatformReports } from './adPulseReportSeeding';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

/** What this module needs from reporting. It is passed in, because reporting itself depends on the ad accounts. */
type ReportingDependency = Parameters<typeof seedConnectedPlatformReports>[0] & Parameters<typeof getDashboardOverviewForUser>[0];

type DashboardWorkspaceContext = Pick<RequestWorkspaceContext, 'id' | 'ownerUserId' | 'canWrite'>;

export class AdAccountsService {
  constructor(private readonly reportingService: ReportingDependency) {}

  async listIntegrations(scope: AdPulseTenantScope, options: { allowReadMaintenance?: boolean } = {}) {
    return listIntegrationsForUser(scope, options);
  }

  async startPlatformConnection(scope: AdPulseTenantScope, platformValue: string, redirectUri: string) {
    return startPlatformConnectionForUser(this.reportingService, scope, platformValue, redirectUri);
  }

  async completePlatformConnection(
    scope: AdPulseTenantScope,
    platformValue: string,
    code: string,
    redirectUri: string,
    state?: string,
  ) {
    return completePlatformConnectionForUser(this.reportingService, scope, platformValue, code, redirectUri, state);
  }

  async connectAuthorizedPlatform(
    scope: AdPulseTenantScope, platformValue: string, authorization: string, accountIds: string[], confirm: ConfirmChoice,
  ) {
    return connectAuthorizedPlatformForUser(this.reportingService, scope, platformValue, authorization, accountIds, confirm);
  }

  async selectAccounts(scope: AdPulseTenantScope, platformValue: string, accountIds: string[]) {
    return selectAccountsForUser(scope, platformValue, accountIds);
  }

  async syncPlatformAccounts(scope: AdPulseTenantScope, platformValue: string) {
    return syncPlatformAccountsForUser(scope, platformValue);
  }

  async disconnectPlatform(scope: AdPulseTenantScope, platformValue: string) {
    return disconnectPlatformForUser(scope, platformValue);
  }

  async getDashboardOverview(scope: AdPulseTenantScope, workspace?: DashboardWorkspaceContext | null): Promise<DashboardOverview> {
    return getDashboardOverviewForUser(this.reportingService, scope, workspace);
  }
}
