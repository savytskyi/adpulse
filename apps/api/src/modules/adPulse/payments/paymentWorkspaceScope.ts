import type { PaymentIntegrationProvider } from '../../../generated/prisma/client';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

export type PaymentTenantScope = AdPulseTenantScope;

export function paymentTenantWhere(scope: PaymentTenantScope) {
  return {
    userId: scope.userId,
    workspaceId: scope.workspaceId,
  };
}

export function paymentIntegrationWhere(scope: PaymentTenantScope, provider: PaymentIntegrationProvider) {
  return {
    workspaceId_provider: {
      workspaceId: scope.workspaceId,
      provider,
    },
  };
}
