import { isEmailDeliveryConfigured } from '../../../services/emailService';
import { supportedAdPlatformDbValues } from '../adMetrics/platformCatalog';
import type { FunnelType } from '../adMetrics/accountInterpretation';

type DefaultReportConfigInput = {
  userId: string;
  email?: string | null;
};

/** Email is on by default only where it can be delivered: the owner has an address and the server has an email service. */
export function resolveDefaultReportDeliveryChannels(email?: string | null): string[] {
  return email?.trim() && isEmailDeliveryConfigured() ? ['EMAIL'] : [];
}

export function buildDefaultReportConfigCreateInput(input: DefaultReportConfigInput) {
  const deliveryChannels = resolveDefaultReportDeliveryChannels(input.email);

  return {
    userId: input.userId,
    includedPlatforms: supportedAdPlatformDbValues,
    deliveryChannels,
    funnelType: 'directResponse' satisfies FunnelType,
    primaryKpi: 'auto',
    isEnabled: deliveryChannels.length > 0,
  };
}
