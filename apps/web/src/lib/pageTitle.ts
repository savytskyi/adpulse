const pageTitles: Array<[path: string, title: string]> = [
  ['/login', 'Sign in'],
  ['/register', 'Create account'],
  ['/forgot-password', 'Reset password'],
  ['/reset-password', 'Reset password'],
  ['/auth/reset-password', 'Reset password'],
  ['/app/insights', 'Insights'],
  ['/app/reports', 'Reports'],
  ['/app/audience', 'Audience'],
  ['/app/conversations', 'Conversations'],
  ['/app/pages', 'Smart Pages'],
  ['/app/integrations', 'Integrations'],
  ['/app/settings', 'Settings'],
];

export function getPageTitle(pathname: string) {
  const title = pageTitles.find(([path]) => pathname === path || pathname.startsWith(`${path}/`))?.[1];
  return title ? `${title} · AdPulse` : 'AdPulse';
}
