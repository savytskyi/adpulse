export const supportedIntegrationPlatforms = ['meta', 'google', 'linkedin', 'tiktok', 'reddit'] as const;

export type SupportedIntegrationPlatform = (typeof supportedIntegrationPlatforms)[number];

export function isSupportedIntegrationPlatform(value: string): value is SupportedIntegrationPlatform {
  return supportedIntegrationPlatforms.includes(value as SupportedIntegrationPlatform);
}
