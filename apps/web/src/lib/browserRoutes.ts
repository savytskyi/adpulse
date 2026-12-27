import { webExtension } from '../webExtension';

const staticRoutes = new Set([
  '/', '/login', '/register', '/forgot-password', '/app',
  '/app/audience', '/app/conversations', '/app/insights', '/app/integrations',
  '/app/overview', '/app/reports', '/app/pages', '/app/settings',
]);

export function browserRoute(value: string) {
  try {
    const route = new URL(value, 'https://adpulse.invalid').pathname.toLowerCase().replace(/\/+$/, '') || '/';
    if (staticRoutes.has(route) || webExtension().appRoutes.some(({ path }) => route === `/app/${path}`)) return route;
    if (route.startsWith('/app/reports/')) return '/app/reports/:tab';
    if (route.startsWith('/app/people/')) return '/app/people/:personId';
    if (route.startsWith('/p/') || route === '/p') return '/p/:pageSlug';
    if (route.startsWith('/s/') || route === '/s') return '/s/:pageSlug';
    if (route.startsWith('/auth/reset-password/') || route.startsWith('/reset-password/')) return '/reset-password/:uidb64/:token';
    if (route.startsWith('/auth/password-reset/confirm/')) return '/auth/password-reset/confirm/:uidb64/:token';
  } catch {
    // Malformed input has no known route.
  }
  return 'unmatched';
}
