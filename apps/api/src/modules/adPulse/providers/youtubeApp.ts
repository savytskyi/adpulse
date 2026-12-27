import { isYouTubeEnabled } from '../../../config/deployment';

export const YOUTUBE_AUTH_PROVIDER = 'youtube';

export function getYouTubeClientId() {
  return process.env.AD_PULSE_YOUTUBE_CLIENT_ID?.trim()
    || process.env.GOOGLE_CLIENT_ID_WEB?.trim()
    || '';
}

export function getYouTubeClientSecret() {
  return process.env.AD_PULSE_YOUTUBE_CLIENT_SECRET?.trim()
    || process.env.GOOGLE_CLIENT_SECRET?.trim()
    || '';
}

export function isYouTubeConfigured() {
  return Boolean(isYouTubeEnabled() && getYouTubeClientId() && getYouTubeClientSecret());
}

export function getYouTubePublicBaseUrl() {
  return (process.env.BACKEND_URL || process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

export function getYouTubeFrontendIntegrationsUrl() {
  return `${process.env.FRONTEND_URL || 'http://localhost:5173'}/app/integrations`;
}

export function getYouTubeRedirectUri() {
  return process.env.AD_PULSE_YOUTUBE_REDIRECT_URI
    || `${getYouTubePublicBaseUrl()}/api/ad-pulse/integrations/youtube/callback`;
}
