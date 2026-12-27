import { ProviderConfigurationError } from './';

function parseConfiguredUrl(value: string, message: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ProviderConfigurationError(message);
  }

  const allowed = url.protocol === 'https:' || (url.protocol === 'http:' && process.env.NODE_ENV !== 'production');
  if (!allowed) throw new ProviderConfigurationError(message);
  return url;
}

export function getPublicBaseUrl() {
  return (process.env.BACKEND_URL?.trim() || 'http://localhost:3000').replace(/\/+$/, '');
}

/** The page of the web app that receives the result of a provider sign-in. */
export function getIntegrationsPageUrl(message: string) {
  const url = parseConfiguredUrl(process.env.FRONTEND_URL?.trim() || 'http://localhost:5173', message);
  if (url.search || url.hash) throw new ProviderConfigurationError(message);
  return `${url.toString().replace(/\/+$/, '')}/app/integrations`;
}

/** An authorization code may only be sent to our own callback. In production that includes the origin of the API. */
export function assertAllowedRedirectUri(redirectUri: string, callbackPath: string, message: string) {
  const url = parseConfiguredUrl(redirectUri, message);
  if (url.pathname !== callbackPath || url.search || url.hash) throw new ProviderConfigurationError(message);
  if (process.env.NODE_ENV !== 'production') return;

  const backendUrl = parseConfiguredUrl(process.env.BACKEND_URL?.trim() || '', message);
  if (url.origin !== backendUrl.origin) throw new ProviderConfigurationError(message);
}
