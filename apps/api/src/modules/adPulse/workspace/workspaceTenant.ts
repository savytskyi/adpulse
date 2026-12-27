import { BadRequestError } from '../../../middleware/errorHandler';

export type AdPulseWorkspaceScope = {
  userId: string;
  workspaceId: string;
};

export type AdPulseTenantScope = AdPulseWorkspaceScope;

function assertTenantScope(scope: unknown): AdPulseWorkspaceScope {
  if (!scope || typeof scope !== 'object' || Array.isArray(scope)) {
    throw new BadRequestError('Active workspace selection is required');
  }

  const input = scope as Partial<Record<keyof AdPulseWorkspaceScope, unknown>>;
  const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
  const workspaceId = typeof input.workspaceId === 'string' ? input.workspaceId.trim() : '';

  if (!userId || !workspaceId) {
    throw new BadRequestError('Active workspace selection is required');
  }

  return { userId, workspaceId };
}

export function getTenantUserId(scope: AdPulseTenantScope) {
  return scope.userId;
}

export function getTenantWorkspaceId(scope: AdPulseTenantScope) {
  return scope.workspaceId;
}

export async function resolveTenantWorkspaceScope(scope: AdPulseTenantScope): Promise<AdPulseWorkspaceScope> {
  return assertTenantScope(scope);
}

export function tenantWhere(scope: AdPulseWorkspaceScope): { userId: string; workspaceId: string };
export function tenantWhere(scope: AdPulseTenantScope): { userId: string; workspaceId: string };
export function tenantWhere(scope: AdPulseTenantScope) {
  return assertTenantScope(scope);
}

export function tenantCreate(scope: AdPulseWorkspaceScope): { userId: string; workspaceId: string };
export function tenantCreate(scope: AdPulseTenantScope): { userId: string; workspaceId: string };
export function tenantCreate(scope: AdPulseTenantScope) {
  return tenantWhere(scope);
}
