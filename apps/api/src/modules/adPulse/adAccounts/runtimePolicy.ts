import type { PlatformConnectionStatus } from '../../../generated/prisma/client';

export function isUsableAdPulseConnectionStatus(status: PlatformConnectionStatus | string): boolean {
  return status === 'CONNECTED';
}

export function getVisibleAdPulseConnectionStatus(status: PlatformConnectionStatus): PlatformConnectionStatus {
  return status;
}
