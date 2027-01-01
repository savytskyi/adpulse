import { notifyWorkspaceAccessDenied } from './workspaceAccess';
import { browserRoute } from './browserRoutes';
import type {
  AccessRevocation,
  AppleIapConnectionInput,
  AttributionConnectionInput,
  AttributionConnectionsOverview,
  AttributionSyncResponse,
  AudienceConnectionStatus,
  AudienceConnectionsOverview,
  AudienceEventsResponse,
  AudienceOverviewResponse,
  AudiencePeopleResponse,
  AudiencePersonDetailResponse,
  AudienceSourcesResponse,
  AudienceWebhookSetupResponse,
  AttributionContext,
  AttributionData,
  AuthResponse,
  AuthTokensResponse,
  ChangeMarker,
  ChangeMarkerCampaignOption,
  ChangeMarkerInput,
  ChangeMarkerListOptions,
  ConversationEventsResponse,
  ConversationSummaryResponse,
  ConversationTimelineResponse,
  DiscordTrackedLinkInput,
  DiscordTrackedLinkResponse,
  FrontendUser,
  GooglePlayConnectionInput,
  IntegrationItem,
  InsightsResponse,
  LatestReport,
  MetaMessagingAccountsResponse,
  MetaMessagingManualConnectInput,
  MetaMessagingProvider,
  MessagingIntegrationsOverview,
  OrganicSocialProvider,
  OrganicSocialConnectionsOverviewResponse,
  PaddleConnectionInput,
  PaymentConnectionsOverview,
  ReportConfig,
  ReportBreakdownOptions,
  ReportDistributionResponse,
  ReportGenerationOptions,
  SettingsProfile,
  SmartLinkEventName,
  SmartLinkPageEvent,
  SmartLinkPageExperiment,
  SmartLinkPageInsight,
  CreateSmartLinkPageInput,
  SaveSmartLinkPageInput,
  ShopifyConnectionInput,
  ShopifyOAuthCompleteInput,
  SlackTrackedLinkInput,
  SlackTrackedLinkResponse,
  TelegramCustomerBotSenderSettings,
  TelegramCustomerBotSenderSettingsUpdate,
  TelegramTrackedLink,
  TelegramTrackedLinkInput,
  TelegramTrackedLinkUpdate,
  TelegramTrackingSettings,
  TelegramTrackingSettingsUpdate,
  TrackingProfile,
  TrackingProvider,
  WayForPayConnectionInput,
  WhatsAppMessagingAccountsResponse,
  WhatsAppMessagingManualConnectInput,
  SocialAuthProvider,
  WorkspaceInvitation,
  WorkspaceInvitationPreview,
  WorkspaceMembersResponse,
  WorkspaceAccess,
  WorkspaceSettingsResponse,
  WorkspaceSummary,
  ProviderDataSummary,
} from './types';
import {
  readAudienceGrowthReport,
  readConversionBreakdown,
  readCoreFunnelDashboard,
  readDomainRatingReport,
  readIntegrationSelection,
  readMobileAttributionReport,
  readOrganicSocialReport,
  readPaymentsReport,
  readReportBreakdown,
  readReportHourly,
  readReportTrend,
  readReportRunList,
  readReportSummary,
  readTelegramReport,
} from './reportResponseChecks';
import {
  readSmartPageAnalytics, readSmartPageArchive, readSmartPageDetail, readSmartPageList, readSmartPageRender, readSmartPageTemplates,
} from './smartPageResponseChecks';
import { isSupportedIntegrationPlatform } from './platformCatalog';

const LOCAL_DEVELOPMENT_API_BASE_URL = 'http://localhost:3000/api';

function encodeIntegrationPlatformPath(platform: string) {
  const normalizedPlatform = platform.trim();
  if (!isSupportedIntegrationPlatform(normalizedPlatform)) {
    throw new Error('Unsupported integration platform');
  }

  return encodeURIComponent(normalizedPlatform);
}
const localDevelopmentHostnames = new Set(['localhost', '127.0.0.1', '0.0.0.0']);

function normalizeApiBaseUrl(value: string | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed.replace(/\/+$/, '') : null;
}

export function resolveApiBaseUrl(locationLike: Pick<Location, 'hostname'> | null = typeof window !== 'undefined' ? window.location : null) {
  const configuredApiBaseUrl = normalizeApiBaseUrl(import.meta.env.VITE_API_BASE_URL);
  if (configuredApiBaseUrl) {
    return configuredApiBaseUrl;
  }

  if (import.meta.env.MODE === 'test') {
    return LOCAL_DEVELOPMENT_API_BASE_URL;
  }

  if (locationLike && localDevelopmentHostnames.has(locationLike.hostname)) {
    return LOCAL_DEVELOPMENT_API_BASE_URL;
  }

  throw new Error('VITE_API_BASE_URL must be configured outside local development.');
}

function resolveApiBaseUrlSafely() {
  try {
    return resolveApiBaseUrl();
  } catch (_error) {
    return '';
  }
}

function requireApiBaseUrl() {
  if (!API_BASE_URL) {
    throw new Error('VITE_API_BASE_URL must be configured outside local development.');
  }

  return API_BASE_URL;
}

export const API_BASE_URL = resolveApiBaseUrlSafely();
const CLIENT_APP_HEADER = 'frontend';
const WORKSPACE_HEADER = 'X-Ad-Pulse-Workspace-Id';

type ApiTokenRefreshHandler = (failedToken: string) => Promise<string | null>;
type ApiWorkspaceIdProvider = () => string | null;

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  token?: string | null;
  body?: unknown;
  signal?: AbortSignal;
};

type InternalRequestOptions = RequestOptions & {
  skipAuthRetry?: boolean;
  workspaceId?: string | null;
};

type QueryParamValue = string | number | boolean | null | undefined | Array<string | number | boolean>;

let apiTokenRefreshHandler: ApiTokenRefreshHandler | null = null;
let apiWorkspaceIdProvider: ApiWorkspaceIdProvider | null = null;

export function registerApiTokenRefresh(handler: ApiTokenRefreshHandler | null) {
  apiTokenRefreshHandler = handler;
}

export function registerApiWorkspaceIdProvider(handler: ApiWorkspaceIdProvider | null) {
  apiWorkspaceIdProvider = handler;
}

function isWorkspaceUnscopedPath(path: string) {
  const pathname = path.split('?')[0];
  const isSettingsAccountPath = pathname.startsWith('/settings') && pathname !== '/settings/profile';

  return pathname.startsWith('/auth')
    || pathname.startsWith('/users')
    || isSettingsAccountPath
    || pathname === '/workspaces'
    || pathname.startsWith('/workspaces/invitations/');
}

function resolveWorkspaceId(path: string, token?: string | null) {
  return token && !isWorkspaceUnscopedPath(path) ? apiWorkspaceIdProvider?.() || null : null;
}

function getWorkspaceHeaders(workspaceId?: string | null): Record<string, string> {
  return workspaceId ? { [WORKSPACE_HEADER]: workspaceId } : {};
}

function buildQueryString(params: Record<string, QueryParamValue>) {
  const searchParams = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      value.forEach((item) => {
        if (item === null || item === undefined || item === '') {
          return;
        }

        searchParams.append(key, String(item));
      });
      return;
    }

    if (value === null || value === undefined || value === '') {
      return;
    }

    searchParams.set(key, String(value));
  });

  const queryString = searchParams.toString();
  return queryString ? `?${queryString}` : '';
}

const diagnosticApiPaths = new Set([
  '/auth/login', '/auth/register', '/auth/refresh', '/auth/logout', '/auth/google', '/auth/apple',
  '/auth/facebook', '/auth/verify-email', '/auth/password-reset', '/auth/resend-verification',
  '/ad-pulse/reporting/payments', '/ad-pulse/reporting/payments/export.csv',
]);

function sanitizeRequestPath(path: string) {
  const pathname = path.split(/[?#]/, 1)[0];
  if (diagnosticApiPaths.has(pathname)) return pathname;
  if (/^\/ad-pulse\/reports\/[^/]+\/export\.csv$/.test(pathname)) return '/ad-pulse/reports/:runId/export.csv';
  return browserRoute(pathname);
}

function buildRequestError(path: string, method: NonNullable<RequestOptions['method']>, status: number, payload: unknown) {
  const payloadRecord = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : undefined;
  // A 503 can name a service that is not set up, such as email. Other server errors carry no detail.
  const hidesDetail = status >= 500 && (status !== 503 || payloadRecord?.error === 'Internal server error');
  const message = hidesDetail ? 'Request failed'
    : typeof payloadRecord?.error === 'string' ? payloadRecord.error
      : typeof payloadRecord?.message === 'string' ? payloadRecord.message
        : 'Request failed';

  return Object.assign(new Error(message), {
    name: 'ApiRequestError',
    method,
    path: sanitizeRequestPath(path),
    status,
    ...(typeof payloadRecord?.code === 'string' ? { code: payloadRecord.code } : {}),
  });
}

const pendingReads = new Map<string, Promise<unknown>>();

/**
 * The app shell and the open page both need the connection overviews. They share one request while it is pending.
 * A write drops the pending reads, because their answer may be older than the change.
 */
function sharedRead<T>(path: string, token: string, requestedWorkspaceId?: string | null): Promise<T> {
  const workspaceId = requestedWorkspaceId === undefined ? resolveWorkspaceId(path, token) : requestedWorkspaceId;
  const key = JSON.stringify([path, token, workspaceId]);
  const pending = pendingReads.get(key);
  if (pending) return pending as Promise<T>;

  const read = request<T>(path, { token, workspaceId }).finally(() => {
    if (pendingReads.get(key) === read) pendingReads.delete(key);
  });
  pendingReads.set(key, read);
  return read;
}

async function requestResponse<T>(path: string, options: InternalRequestOptions, read: (response: Response) => Promise<T>): Promise<T> {
  if (!options.method || options.method === 'GET') return send(path, options, read);

  pendingReads.clear();
  try {
    return await send(path, options, read);
  } finally {
    pendingReads.clear();
  }
}

async function readJsonBody(response: Response): Promise<unknown> {
  const body = await response.text();
  if (!body.trim()) throw new Error('Expected a JSON response body');
  return JSON.parse(body);
}

export function request<T>(path: string, options: InternalRequestOptions = {}): Promise<T> {
  // Callers with a decoder request unknown and validate it before using the payload.
  return requestResponse(path, options, readJsonBody) as Promise<T>;
}

export function requestEmpty(path: string, options: InternalRequestOptions = {}): Promise<void> {
  return requestResponse(path, options, async (response) => {
    if ((await response.text()).trim()) throw new Error('Expected an empty response body');
  });
}

async function send<T>(path: string, options: InternalRequestOptions, read: (response: Response) => Promise<T>): Promise<T> {
  const method = options.method || 'GET';
  const workspaceId = options.workspaceId === undefined ? resolveWorkspaceId(path, options.token) : options.workspaceId;
  const response = await fetch(`${requireApiBaseUrl()}${path}`, {
    cache: method === 'GET' ? 'no-store' : undefined,
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Client-App': CLIENT_APP_HEADER,
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...getWorkspaceHeaders(workspaceId),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    credentials: 'include',
    signal: options.signal,
  });

  if (!response.ok) {
    if (response.status === 401 && options.token && !options.skipAuthRetry && apiTokenRefreshHandler) {
      const refreshedToken = await apiTokenRefreshHandler(options.token).catch(() => null);
      if (refreshedToken) {
        return send(path, {
          ...options,
          token: refreshedToken,
          workspaceId,
          skipAuthRetry: true,
        }, read);
      }
    }

    const contentType = response.headers.get('content-type') || '';
    const payload = contentType.includes('application/json')
      ? await response.json().catch(() => null)
      : await response.text().catch(() => null);
    const error = buildRequestError(path, method, response.status, payload);
    notifyWorkspaceAccessDenied(workspaceId, error);
    throw error;
  }

  return read(response);
}

async function download(path: string, token: string, skipAuthRetry = false, workspaceId?: string | null) {
  const resolvedWorkspaceId = workspaceId === undefined ? resolveWorkspaceId(path, token) : workspaceId;
  const response = await fetch(`${requireApiBaseUrl()}${path}`, {
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${token}`,
      ...getWorkspaceHeaders(resolvedWorkspaceId),
    },
  });

  if (!response.ok) {
    if (response.status === 401 && !skipAuthRetry && apiTokenRefreshHandler) {
      const refreshedToken = await apiTokenRefreshHandler(token).catch(() => null);
      if (refreshedToken) {
        return download(path, refreshedToken, true, resolvedWorkspaceId);
      }
    }

    const payload = response.headers.get('content-type')?.includes('application/json')
      ? await response.json().catch(() => null)
      : await response.text().catch(() => null);
    throw buildRequestError(path, 'GET', response.status, payload || 'Download failed');
  }

  return response.blob();
}

/** Saves an answer of the API under this name. */
export async function downloadFile(path: string, fileName: string, token: string, workspaceId?: string | null) {
  const url = URL.createObjectURL(await download(path, token, false, workspaceId));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

export const authApi = {
  capabilities() {
    return request<{ emailAuth: boolean }>('/auth/capabilities');
  },
  login(email: string, password: string, attribution?: AttributionData | null, attributionContext?: AttributionContext | null) {
    return request<AuthResponse>('/auth/login', {
      method: 'POST',
      body: { email, password, attribution: attribution || undefined, attributionContext: attributionContext || undefined },
    });
  },
  register(name: string, email: string, password: string) {
    return request<AuthResponse>('/auth/register', {
      method: 'POST',
      body: { name, email, password },
    });
  },
  registerWithAttribution(name: string, email: string, password: string, attribution: AttributionData | null, attributionContext?: AttributionContext | null) {
    return request<AuthResponse>('/auth/register', {
      method: 'POST',
      body: { name, email, password, attribution: attribution || undefined, attributionContext: attributionContext || undefined },
    });
  },
  socialLogin(provider: SocialAuthProvider, authToken: string, name?: string, attribution?: AttributionData | null, attributionContext?: AttributionContext | null) {
    return request<AuthResponse>(`/auth/${provider}`, {
      method: 'POST',
      body: { authToken, name: name || undefined, attribution: attribution || undefined, attributionContext: attributionContext || undefined },
    });
  },
  refresh() {
    return requestResponse('/auth/refresh', { method: 'POST' }, async (response): Promise<AuthTokensResponse | null> => {
      const body = await response.text();
      if (!body.trim()) return null;
      const tokens: unknown = JSON.parse(body);
      if (typeof tokens !== 'object' || tokens === null || !('access' in tokens) || typeof tokens.access !== 'string') {
        throw new Error('Invalid session refresh response');
      }
      return { access: tokens.access };
    });
  },
  logout(token?: string | null) {
    return requestEmpty('/auth/logout', {
      method: 'POST',
      token,
    });
  },
  getProfile(token: string) {
    return request<FrontendUser>('/users/me', { token });
  },
  getEmailVerificationStatus(token: string) {
    return request<{ emailVerified: boolean; emailVerifiedAt: string | null; email: string | null }>('/auth/email-verification-status', { token });
  },
  resendVerificationEmail(token: string) {
    return request('/auth/resend-verification', { token, method: 'POST', body: {} });
  },
  requestPasswordReset(email: string) {
    return request<{ message: string }>('/auth/password-reset', {
      method: 'POST',
      body: { email },
    });
  },
  confirmPasswordReset(uidb64: string, token: string, password: string) {
    return request<{ message: string }>(`/auth/password-reset/confirm/${uidb64}/${token}`, {
      method: 'POST',
      body: { password },
    });
  },
};

export const workspaceApi = {
  list(token: string) {
    return request<{ workspaces: WorkspaceSummary[] }>('/workspaces', { token }).then((response) => response.workspaces);
  },
  create(token: string, name: string, creationKey: string) {
    return request<WorkspaceSummary>('/workspaces', {
      token,
      method: 'POST',
      body: { name, creationKey },
    });
  },
  listMembers(token: string) {
    return request<WorkspaceMembersResponse>('/workspaces/current/members', { token });
  },
  inviteMember(token: string, email: string) {
    return request<WorkspaceInvitation>('/workspaces/current/invitations', {
      token,
      method: 'POST',
      body: { email },
    });
  },
  revokeInvitation(token: string, invitationId: string) {
    return requestEmpty(`/workspaces/current/invitations/${encodeURIComponent(invitationId)}`, {
      token,
      method: 'DELETE',
    });
  },
  removeMember(token: string, memberId: string) {
    return requestEmpty(`/workspaces/current/members/${encodeURIComponent(memberId)}`, {
      token,
      method: 'DELETE',
    });
  },
  /** Always for the workspace that the person confirmed, even if another one is selected meanwhile. */
  deleteWorkspace(token: string, workspaceId: string, input: { name: string; password?: string }) {
    return request<{ revocations: AccessRevocation[] }>('/workspaces/current', { token, workspaceId, method: 'DELETE', body: input });
  },
  listProviderData(token: string, workspaceId: string) {
    return request<{ providers: ProviderDataSummary[] }>('/workspaces/current/data', { token, workspaceId }).then((response) => response.providers);
  },
  deleteProviderData(token: string, workspaceId: string, provider: string) {
    return request<{ message: string }>(`/workspaces/current/data/${encodeURIComponent(provider)}`, { token, workspaceId, method: 'DELETE' });
  },
  updateSettings(token: string, input: { name?: string; domainRatingTarget?: string | null }) {
    return request<WorkspaceSettingsResponse>('/workspaces/current/settings', {
      token,
      method: 'PATCH',
      body: input,
    });
  },
  previewInvitation(token: string, invitationToken: string) {
    return request<WorkspaceInvitationPreview>('/workspaces/invitations/open', {
      token,
      method: 'POST',
      body: { token: invitationToken },
    });
  },
  acceptInvitation(token: string, invitationToken: string) {
    return request<WorkspaceAccess>('/workspaces/invitations/accept', {
      token,
      method: 'POST',
      body: { token: invitationToken },
    });
  },
};

export const audienceApi = {
  getOverview(token: string) {
    return request<AudienceOverviewResponse>('/audience/overview', { token });
  },
  listPeople(token: string, params?: {
    search?: string;
    provider?: string;
    source?: string;
    hasPurchase?: boolean;
    joinedAfter?: string;
    joinedBefore?: string;
    firstSeenAfter?: string;
    firstSeenBefore?: string;
    cursor?: string;
    minLtv?: number | string;
    maxLtv?: number | string;
  }) {
    return request<AudiencePeopleResponse>(`/audience/people${buildQueryString((params || {}) as Record<string, QueryParamValue>)}`, { token });
  },
  getPerson(token: string, personId: string) {
    return request<AudiencePersonDetailResponse>(`/audience/people/${personId}`, { token });
  },
  listSources(token: string) {
    return request<AudienceSourcesResponse>('/audience/sources', { token });
  },
  listEvents(token: string) {
    return request<AudienceEventsResponse>('/audience/events', { token });
  },
  getWebhookSetup(token: string) {
    return request<AudienceWebhookSetupResponse>('/audience/webhook', { token });
  },
  rotateWebhookSecret(token: string) {
    return request<AudienceWebhookSetupResponse>('/audience/webhook/rotate', {
      token,
      method: 'POST',
      body: {},
    });
  },
};

export const adPulseApi = {
  getSmartLinkPageTemplates(token: string, workspaceId?: string | null) {
    return request<unknown>('/ad-pulse/smart-pages/templates', { token, workspaceId }).then(readSmartPageTemplates);
  },
  listTrackingProfiles(token: string, workspaceId?: string | null) {
    return request<TrackingProfile[]>('/ad-pulse/tracking-profiles', { token, workspaceId });
  },
  createTrackingProfile(token: string, input: { name: string; description?: string | null; isDefault?: boolean }, workspaceId?: string | null) {
    return request<TrackingProfile>('/ad-pulse/tracking-profiles', {
      token,
      workspaceId,
      method: 'POST',
      body: input,
    });
  },
  updateTrackingProfile(token: string, profileId: string, input: { name?: string | null; description?: string | null; isDefault?: boolean }) {
    return request<TrackingProfile>(`/ad-pulse/tracking-profiles/${profileId}`, {
      token,
      method: 'PATCH',
      body: input,
    });
  },
  deleteTrackingProfile(token: string, profileId: string) {
    return request<{ success: boolean }>(`/ad-pulse/tracking-profiles/${profileId}`, {
      token,
      method: 'DELETE',
    });
  },
  createTrackingProviderConfig(token: string, profileId: string, input: { provider: TrackingProvider; name?: string | null; enabled?: boolean; config: Record<string, unknown> }, workspaceId?: string | null) {
    return request<TrackingProfile>(`/ad-pulse/tracking-profiles/${profileId}/providers`, {
      token,
      workspaceId,
      method: 'POST',
      body: input,
    });
  },
  updateTrackingProviderConfig(token: string, providerConfigId: string, input: { provider?: TrackingProvider; name?: string | null; enabled?: boolean; config?: Record<string, unknown> | null }, workspaceId?: string | null) {
    return request<TrackingProfile>(`/ad-pulse/tracking-provider-configs/${providerConfigId}`, {
      token,
      workspaceId,
      method: 'PATCH',
      body: input,
    });
  },
  deleteTrackingProviderConfig(token: string, providerConfigId: string, workspaceId?: string | null) {
    return request<TrackingProfile>(`/ad-pulse/tracking-provider-configs/${providerConfigId}`, {
      token,
      workspaceId,
      method: 'DELETE',
    });
  },
  listSmartLinkPages(token: string, workspaceId?: string | null) {
    return request<unknown>('/ad-pulse/smart-pages', { token, workspaceId }).then(readSmartPageList);
  },
  createSmartLinkPage(token: string, input: CreateSmartLinkPageInput, workspaceId?: string | null) {
    return request<unknown>('/ad-pulse/smart-pages', {
      token,
      workspaceId,
      method: 'POST',
      body: input,
    }).then(readSmartPageDetail);
  },
  getSmartLinkPage(token: string, pageId: string, workspaceId?: string | null) {
    return request<unknown>(`/ad-pulse/smart-pages/${pageId}`, { token, workspaceId }).then(readSmartPageDetail);
  },
  saveSmartLinkPage(token: string, pageId: string, input: SaveSmartLinkPageInput, workspaceId?: string | null) {
    return request<unknown>(`/ad-pulse/smart-pages/${pageId}`, {
      token,
      workspaceId,
      method: 'PUT',
      body: input,
    }).then(readSmartPageDetail);
  },
  duplicateSmartLinkPage(token: string, pageId: string, workspaceId?: string | null, revision?: number) {
    return request<unknown>(`/ad-pulse/smart-pages/${pageId}/duplicate`, {
      token,
      workspaceId,
      method: 'POST',
      body: { revision },
    }).then(readSmartPageDetail);
  },
  archiveSmartLinkPage(token: string, pageId: string, revision: number, workspaceId?: string | null) {
    return request<unknown>(`/ad-pulse/smart-pages/${pageId}`, {
      token,
      workspaceId,
      method: 'DELETE',
      body: { revision },
    }).then(readSmartPageArchive);
  },
  getSmartLinkPageAnalytics(token: string, pageId: string, workspaceId?: string | null) {
    return request<unknown>(`/ad-pulse/smart-pages/${pageId}/analytics`, { token, workspaceId }).then((value) => readSmartPageAnalytics(value, pageId));
  },
  getSmartLinkPageEvents(token: string, pageId: string, workspaceId?: string | null) {
    return request<SmartLinkPageEvent[]>(`/ad-pulse/smart-pages/${pageId}/events`, { token, workspaceId });
  },
  getSmartLinkPageInsights(token: string, pageId: string, workspaceId?: string | null) {
    return request<SmartLinkPageInsight[]>(`/ad-pulse/smart-pages/${pageId}/insights`, { token, workspaceId });
  },
  getCurrentSmartLinkPageExperiment(token: string, pageId: string, workspaceId?: string | null) {
    return request<SmartLinkPageExperiment | null>(`/ad-pulse/smart-pages/${pageId}/experiments/current`, { token, workspaceId });
  },
  renderPublicSmartLinkPage(pageSlug: string, input: {
    visitorId: string;
    sessionId?: string | null;
    selectedVariantId?: string | null;
    currentUrl: string;
    referrer?: string | null;
  }) {
    return request<unknown>(`/ad-pulse/public/pages/${encodeURIComponent(pageSlug)}/render`, {
      method: 'POST',
      body: input,
    }).then(readSmartPageRender);
  },
  recordPublicSmartLinkPageEvent(pageSlug: string, input: {
    visitorId: string;
    sessionId?: string | null;
    visitId?: string | null;
    visitProof?: string | null;
    variantId?: string | null;
    clickId?: string | null;
    eventName: SmartLinkEventName;
    currentUrl?: string | null;
    referrer?: string | null;
    providerDispatchStatus?: Record<string, unknown> | null;
    metadata?: Record<string, unknown> | null;
  }) {
    return request<{ handled: boolean }>(`/ad-pulse/public/pages/${encodeURIComponent(pageSlug)}/events`, {
      method: 'POST',
      body: input,
    });
  },
  listChangeMarkers(token: string, params?: ChangeMarkerListOptions, workspaceId?: string | null, signal?: AbortSignal) {
    return request<ChangeMarker[]>(`/ad-pulse/changes${buildQueryString((params || {}) as Record<string, QueryParamValue>)}`, { token, workspaceId, signal });
  },
  listChangeMarkerCampaigns(token: string, workspaceId?: string | null) {
    return request<ChangeMarkerCampaignOption[]>('/ad-pulse/changes/campaigns', { token, workspaceId });
  },
  createChangeMarker(token: string, input: ChangeMarkerInput, workspaceId?: string | null) {
    return request<ChangeMarker>('/ad-pulse/changes', {
      token,
      workspaceId,
      method: 'POST',
      body: input,
    });
  },
  updateChangeMarker(token: string, markerId: string, input: Partial<ChangeMarkerInput>, workspaceId?: string | null) {
    return request<ChangeMarker>(`/ad-pulse/changes/${markerId}`, {
      token,
      workspaceId,
      method: 'PATCH',
      body: input,
    });
  },
  deleteChangeMarker(token: string, markerId: string, workspaceId?: string | null) {
    return requestEmpty(`/ad-pulse/changes/${markerId}`, {
      token,
      workspaceId,
      method: 'DELETE',
    });
  },
  getInsights(token: string, params?: {
    startDate?: string;
    endDate?: string;
    accountId?: string;
    accountIds?: string[];
    accountScopeKeys?: string[];
    platform?: string;
    limit?: number;
    forceFresh?: boolean;
  }, workspaceId?: string | null) {
    return request<InsightsResponse>(`/ad-pulse/insights${buildQueryString(params || {})}`, { token, workspaceId });
  },
  getIntegrations(token: string, workspaceId?: string | null) {
    return sharedRead<IntegrationItem[]>('/ad-pulse/integrations', token, workspaceId);
  },
  getAudienceConnectionsOverview(token: string, workspaceId?: string | null) {
    return sharedRead<AudienceConnectionsOverview>('/ad-pulse/integrations/audience/overview', token, workspaceId);
  },
  getPaymentConnectionsOverview(token: string, workspaceId?: string | null) {
    return sharedRead<PaymentConnectionsOverview>('/ad-pulse/integrations/payments/overview', token, workspaceId);
  },
  getMessagingIntegrationsOverview(token: string, workspaceId?: string | null) {
    return request<MessagingIntegrationsOverview>('/ad-pulse/integrations/messaging/overview', { token, workspaceId });
  },
  startMetaMessagingConnection(token: string, provider: MetaMessagingProvider) {
    return request<{ mode: 'oauth'; authUrl: string; state: string }>('/ad-pulse/integrations/meta-messaging/start', {
      token,
      method: 'POST',
      body: { provider },
    });
  },
  completeMetaMessagingConnection(token: string, provider: MetaMessagingProvider, code: string, state: string, workspaceId?: string | null) {
    return request<MetaMessagingAccountsResponse>('/ad-pulse/integrations/meta-messaging/token', {
      token,
      workspaceId,
      method: 'POST',
      body: { provider, code, state },
    });
  },
  listMetaMessagingAccounts(token: string, provider: MetaMessagingProvider) {
    return request<MetaMessagingAccountsResponse>(`/ad-pulse/integrations/meta-messaging/available${buildQueryString({ provider })}`, { token });
  },
  selectMetaMessagingAccounts(token: string, provider: MetaMessagingProvider, accountIds: string[]) {
    return request<MetaMessagingAccountsResponse>('/ad-pulse/integrations/meta-messaging/select', {
      token,
      method: 'POST',
      body: { provider, accountIds },
    });
  },
  startWhatsAppMessagingConnection(token: string) {
    return request<{ mode: 'oauth'; authUrl: string; state: string }>('/ad-pulse/integrations/whatsapp-messaging/start', {
      token,
      method: 'POST',
      body: {},
    });
  },
  completeWhatsAppMessagingConnection(token: string, code: string, state: string, workspaceId?: string | null) {
    return request<WhatsAppMessagingAccountsResponse>('/ad-pulse/integrations/whatsapp-messaging/token', {
      token,
      workspaceId,
      method: 'POST',
      body: { code, state },
    });
  },
  listWhatsAppMessagingAccounts(token: string) {
    return request<WhatsAppMessagingAccountsResponse>('/ad-pulse/integrations/whatsapp-messaging/available', { token });
  },
  selectWhatsAppMessagingAccounts(token: string, accountIds: string[]) {
    return request<WhatsAppMessagingAccountsResponse>('/ad-pulse/integrations/whatsapp-messaging/select', {
      token,
      method: 'POST',
      body: { accountIds },
    });
  },
  connectWhatsAppMessaging(token: string, input: WhatsAppMessagingManualConnectInput) {
    return request<MessagingIntegrationsOverview>('/ad-pulse/integrations/whatsapp-messaging/manual-connect', {
      token,
      method: 'POST',
      body: input,
    });
  },
  connectMetaMessaging(token: string, input: MetaMessagingManualConnectInput) {
    return request<MessagingIntegrationsOverview>('/ad-pulse/integrations/meta-messaging/manual-connect', {
      token,
      method: 'POST',
      body: input,
    });
  },
  disconnectMessagingProvider(token: string, provider: string) {
    return request<MessagingIntegrationsOverview>(`/ad-pulse/integrations/messaging/${encodeURIComponent(provider)}/disconnect`, {
      token,
      method: 'POST',
      body: {},
    });
  },
  getAttributionConnectionsOverview(token: string, workspaceId?: string | null) {
    return sharedRead<AttributionConnectionsOverview>('/ad-pulse/integrations/attribution/overview', token, workspaceId);
  },
  getConversationSummary(token: string, params?: { provider?: string; providerAccountId?: string; source?: string; startDate?: string; endDate?: string; convertedOnly?: boolean }, signal?: AbortSignal) {
    return request<ConversationSummaryResponse>(`/ad-pulse/conversations/summary${buildQueryString((params || {}) as Record<string, QueryParamValue>)}`, { token, signal });
  },
  getConversationEvents(token: string, limit?: number, params?: { provider?: string; providerAccountId?: string; source?: string; startDate?: string; endDate?: string; convertedOnly?: boolean }, signal?: AbortSignal) {
    return request<ConversationEventsResponse>(`/ad-pulse/conversations/events${buildQueryString({ limit, ...params })}`, { token, signal });
  },
  getConversationTimeline(token: string, personId: string) {
    return request<ConversationTimelineResponse>(`/ad-pulse/conversations/timeline${buildQueryString({ personId })}`, { token });
  },
  connectAttributionProvider(token: string, provider: string, input: AttributionConnectionInput) {
    return request<AttributionConnectionsOverview>(`/ad-pulse/integrations/attribution/${provider}/connect`, {
      token,
      method: 'POST',
      body: input,
    });
  },
  syncAttributionProvider(token: string, provider: string, input?: {
    startDate?: string;
    endDate?: string;
    pullEvents?: boolean;
    pullCohorts?: boolean;
    pullLinks?: boolean;
  }) {
    return request<AttributionSyncResponse>(`/ad-pulse/integrations/attribution/${provider}/sync`, {
      token,
      method: 'POST',
      body: input || {},
    });
  },
  disconnectAttributionProvider(token: string, provider: string) {
    return request<AttributionConnectionsOverview>(`/ad-pulse/integrations/attribution/${provider}/disconnect`, {
      token,
      method: 'POST',
      body: {},
    });
  },
  connectStripePayments(token: string, apiKey: string) {
    return request<PaymentConnectionsOverview>('/ad-pulse/integrations/payments/stripe/connect', {
      token,
      method: 'POST',
      body: { apiKey },
    });
  },
  connectAppleIapPayments(token: string, input: AppleIapConnectionInput) {
    return request<PaymentConnectionsOverview>('/ad-pulse/integrations/payments/apple-iap/connect', {
      token,
      method: 'POST',
      body: input,
    });
  },
  connectGooglePlayPayments(token: string, input: GooglePlayConnectionInput) {
    return request<PaymentConnectionsOverview>('/ad-pulse/integrations/payments/google-play/connect', {
      token,
      method: 'POST',
      body: input,
    });
  },
  connectWayForPayPayments(token: string, input: WayForPayConnectionInput) {
    return request<PaymentConnectionsOverview>('/ad-pulse/integrations/payments/wayforpay/connect', {
      token,
      method: 'POST',
      body: input,
    });
  },
  connectPaddlePayments(token: string, input: PaddleConnectionInput) {
    return request<PaymentConnectionsOverview>('/ad-pulse/integrations/payments/paddle/connect', {
      token,
      method: 'POST',
      body: input,
    });
  },
  startShopifyPayments(token: string, input: ShopifyConnectionInput) {
    return request<{ mode: 'oauth'; authUrl: string; state: string }>('/ad-pulse/integrations/payments/shopify/start', {
      token,
      method: 'POST',
      body: input,
    });
  },
  completeShopifyPayments(token: string, input: ShopifyOAuthCompleteInput, workspaceId?: string | null) {
    return request<PaymentConnectionsOverview>('/ad-pulse/integrations/payments/shopify/complete', {
      token,
      workspaceId,
      method: 'POST',
      body: input,
    });
  },
  syncStripePayments(token: string) {
    return request<{ dateFrom: string; dateTo: string; storedPaymentCount: number; storedRefundCount: number }>('/ad-pulse/integrations/payments/stripe/sync', {
      token,
      method: 'POST',
    });
  },
  syncWayForPayPayments(token: string) {
    return request<{ dateFrom: string; dateTo: string; storedPaymentCount: number; storedRefundCount: number }>('/ad-pulse/integrations/payments/wayforpay/sync', {
      token,
      method: 'POST',
    });
  },
  syncShopifyPayments(token: string) {
    return request<{ dateFrom: string; dateTo: string; storedPaymentCount: number; storedRefundCount: number }>('/ad-pulse/integrations/payments/shopify/sync', {
      token,
      method: 'POST',
    });
  },
  syncPaddlePayments(token: string) {
    return request<{ dateFrom: string; dateTo: string; storedPaymentCount: number; storedRefundCount: number }>('/ad-pulse/integrations/payments/paddle/sync', {
      token,
      method: 'POST',
    });
  },
  disconnectStripePayments(token: string) {
    return request<PaymentConnectionsOverview>('/ad-pulse/integrations/payments/stripe/disconnect', {
      token,
      method: 'POST',
      body: {},
    });
  },
  disconnectAppleIapPayments(token: string) {
    return request<PaymentConnectionsOverview>('/ad-pulse/integrations/payments/apple-iap/disconnect', {
      token,
      method: 'POST',
      body: {},
    });
  },
  disconnectGooglePlayPayments(token: string) {
    return request<PaymentConnectionsOverview>('/ad-pulse/integrations/payments/google-play/disconnect', {
      token,
      method: 'POST',
      body: {},
    });
  },
  disconnectWayForPayPayments(token: string) {
    return request<PaymentConnectionsOverview>('/ad-pulse/integrations/payments/wayforpay/disconnect', {
      token,
      method: 'POST',
      body: {},
    });
  },
  disconnectShopifyPayments(token: string) {
    return request<PaymentConnectionsOverview>('/ad-pulse/integrations/payments/shopify/disconnect', {
      token,
      method: 'POST',
      body: {},
    });
  },
  disconnectPaddlePayments(token: string) {
    return request<PaymentConnectionsOverview>('/ad-pulse/integrations/payments/paddle/disconnect', {
      token,
      method: 'POST',
      body: {},
    });
  },
  startInstagramConnection(token: string, workspaceId?: string | null) {
    return request<{ mode: 'oauth'; authUrl: string; state: string }>('/ad-pulse/integrations/instagram/start', {
      token,
      workspaceId,
      method: 'POST',
      body: {},
    });
  },
  completeInstagramConnection(token: string, code: string, state: string, workspaceId?: string | null) {
    return request<AudienceConnectionsOverview>('/ad-pulse/integrations/instagram/token', {
      token,
      workspaceId,
      method: 'POST',
      body: { code, state },
    });
  },
  selectInstagramSources(token: string, connectionIds: string[], workspaceId?: string | null) {
    return request<AudienceConnectionsOverview>('/ad-pulse/integrations/instagram/select', {
      token,
      workspaceId,
      method: 'POST',
      body: { connectionIds },
    });
  },
  syncInstagram(token: string, days: 30 | 90, workspaceId?: string | null) {
    return request<AudienceConnectionStatus & { dateFrom: string; dateTo: string; syncedSourceCount: number; syncedDays: number }>('/ad-pulse/integrations/instagram/sync', {
      token,
      workspaceId,
      method: 'POST',
      body: { days },
    });
  },
  disconnectInstagram(token: string, workspaceId?: string | null) {
    return request<AudienceConnectionsOverview>('/ad-pulse/integrations/instagram/disconnect', {
      token,
      workspaceId,
      method: 'POST',
      body: {},
    });
  },
  startFacebookPagesConnection(token: string, workspaceId?: string | null) {
    return request<{ mode: 'oauth'; authUrl: string; state: string }>('/ad-pulse/integrations/facebook-pages/start', {
      token,
      workspaceId,
      method: 'POST',
      body: {},
    });
  },
  completeFacebookPagesConnection(token: string, code: string, state: string, workspaceId?: string | null) {
    return request<AudienceConnectionsOverview>('/ad-pulse/integrations/facebook-pages/token', {
      token,
      workspaceId,
      method: 'POST',
      body: { code, state },
    });
  },
  selectFacebookPages(token: string, connectionIds: string[], workspaceId?: string | null) {
    return request<AudienceConnectionsOverview>('/ad-pulse/integrations/facebook-pages/select', {
      token,
      workspaceId,
      method: 'POST',
      body: { connectionIds },
    });
  },
  syncFacebookPages(token: string, days: 30 | 90, workspaceId?: string | null) {
    return request<AudienceConnectionStatus & { dateFrom: string; dateTo: string; syncedSourceCount: number; syncedDays: number }>('/ad-pulse/integrations/facebook-pages/sync', {
      token,
      workspaceId,
      method: 'POST',
      body: { days },
    });
  },
  disconnectFacebookPages(token: string, workspaceId?: string | null) {
    return request<AudienceConnectionsOverview>('/ad-pulse/integrations/facebook-pages/disconnect', {
      token,
      workspaceId,
      method: 'POST',
      body: {},
    });
  },
  startSlackConnection(token: string) {
    return request<{ mode: 'oauth'; authUrl: string; state: string }>('/ad-pulse/integrations/slack/start', {
      token,
      method: 'POST',
      body: {},
    });
  },
  completeSlackConnection(token: string, code: string, state: string, workspaceId?: string | null) {
    return request<AudienceConnectionsOverview>('/ad-pulse/integrations/slack/token', {
      token,
      workspaceId,
      method: 'POST',
      body: { code, state },
    });
  },
  selectSlackChannels(token: string, connectionIds: string[]) {
    return request<AudienceConnectionsOverview>('/ad-pulse/integrations/slack/select', {
      token,
      method: 'POST',
      body: { connectionIds },
    });
  },
  syncSlack(token: string) {
    return request<AudienceConnectionStatus & { dateFrom: string; dateTo: string; syncedSourceCount: number; syncedDays: number }>('/ad-pulse/integrations/slack/sync', {
      token,
      method: 'POST',
    });
  },
  disconnectSlack(token: string) {
    return request<AudienceConnectionsOverview>('/ad-pulse/integrations/slack/disconnect', {
      token,
      method: 'POST',
      body: {},
    });
  },
  createSlackTrackedLink(token: string, input: SlackTrackedLinkInput) {
    return request<SlackTrackedLinkResponse>('/ad-pulse/integrations/slack/tracked-link', {
      token,
      method: 'POST',
      body: input,
    });
  },
  startDiscordConnection(token: string) {
    return request<{ mode: 'oauth'; authUrl: string; state: string }>('/ad-pulse/integrations/discord/start', {
      token,
      method: 'POST',
      body: {},
    });
  },
  completeDiscordConnection(token: string, code: string, state: string, workspaceId?: string | null) {
    return request<AudienceConnectionsOverview>('/ad-pulse/integrations/discord/token', {
      token,
      workspaceId,
      method: 'POST',
      body: { code, state },
    });
  },
  selectDiscordServers(token: string, connectionIds: string[]) {
    return request<AudienceConnectionsOverview>('/ad-pulse/integrations/discord/select', {
      token,
      method: 'POST',
      body: { connectionIds },
    });
  },
  syncDiscord(token: string) {
    return request<AudienceConnectionStatus & { dateFrom: string; dateTo: string; syncedSourceCount: number; syncedDays: number }>('/ad-pulse/integrations/discord/sync', {
      token,
      method: 'POST',
    });
  },
  disconnectDiscord(token: string) {
    return request<AudienceConnectionsOverview>('/ad-pulse/integrations/discord/disconnect', {
      token,
      method: 'POST',
      body: {},
    });
  },
  createDiscordTrackedLink(token: string, input: DiscordTrackedLinkInput) {
    return request<DiscordTrackedLinkResponse>('/ad-pulse/integrations/discord/tracked-link', {
      token,
      method: 'POST',
      body: input,
    });
  },
  startYouTubeConnection(token: string) {
    return request<{ mode: 'oauth'; authUrl: string; state: string }>('/ad-pulse/integrations/youtube/start', {
      token,
      method: 'POST',
      body: {},
    });
  },
  completeYouTubeConnection(token: string, code: string, state: string, workspaceId?: string | null) {
    return request<AudienceConnectionsOverview>('/ad-pulse/integrations/youtube/token', {
      token,
      workspaceId,
      method: 'POST',
      body: { code, state },
    });
  },
  selectYouTubeChannels(token: string, connectionIds: string[]) {
    return request<AudienceConnectionsOverview>('/ad-pulse/integrations/youtube/select', {
      token,
      method: 'POST',
      body: { connectionIds },
    });
  },
  syncYouTube(token: string, days: 30 | 90) {
    return request<AudienceConnectionStatus & { dateFrom: string; dateTo: string; syncedSourceCount: number; syncedDays: number }>('/ad-pulse/integrations/youtube/sync', {
      token,
      method: 'POST',
      body: { days },
    });
  },
  disconnectYouTube(token: string) {
    return request<AudienceConnectionsOverview>('/ad-pulse/integrations/youtube/disconnect', {
      token,
      method: 'POST',
      body: {},
    });
  },
  getOrganicSocialConnections(token: string, workspaceId?: string | null) {
    return sharedRead<OrganicSocialConnectionsOverviewResponse>('/ad-pulse/integrations/organic-social/overview', token, workspaceId);
  },
  startOrganicSocialConnection(token: string, provider: OrganicSocialProvider, workspaceId?: string | null) {
    return request<{ mode: 'oauth'; authUrl: string; state: string }>(`/ad-pulse/integrations/organic-social/${encodeURIComponent(provider)}/start`, {
      token,
      workspaceId,
      method: 'POST',
      body: {},
    });
  },
  completeOrganicSocialConnection(token: string, provider: OrganicSocialProvider, code: string, state: string, workspaceId?: string | null) {
    return request<OrganicSocialConnectionsOverviewResponse>(`/ad-pulse/integrations/organic-social/${encodeURIComponent(provider)}/token`, {
      token,
      workspaceId,
      method: 'POST',
      body: { code, state },
    });
  },
  disconnectOrganicSocialConnection(token: string, provider: OrganicSocialProvider, workspaceId?: string | null) {
    return request<OrganicSocialConnectionsOverviewResponse>(`/ad-pulse/integrations/organic-social/${encodeURIComponent(provider)}/disconnect`, {
      token,
      workspaceId,
      method: 'POST',
      body: {},
    });
  },
  syncOrganicSocialConnection(token: string, provider: OrganicSocialProvider, days: 30 | 90, workspaceId?: string | null) {
    return request<{ provider: OrganicSocialProvider; dateFrom: string; dateTo: string; syncedAccountCount: number; syncedDays: number; failedAccountCount: number }>(`/ad-pulse/integrations/organic-social/${encodeURIComponent(provider)}/sync`, {
      token,
      workspaceId,
      method: 'POST',
      body: { days },
    });
  },
  startIntegration(token: string, platform: string, redirectUri: string) {
    const encodedPlatform = encodeIntegrationPlatformPath(platform);
    return request<{ mode: 'oauth'; authUrl: string; state: string } | { mode: 'mock'; integration: { platform: string; status: string } }>(`/ad-pulse/integrations/${encodedPlatform}/connect/start`, {
      token,
      method: 'POST',
      body: { redirectUri },
    });
  },
  completeIntegration(token: string, platform: string, code: string, state: string | null, redirectUri: string, workspaceId?: string | null) {
    const encodedPlatform = encodeIntegrationPlatformPath(platform);
    return request(`/ad-pulse/integrations/${encodedPlatform}/connect/callback`, {
      token,
      workspaceId,
      method: 'POST',
      body: { code, state, redirectUri },
    });
  },
  disconnectIntegration(token: string, platform: string) {
    const encodedPlatform = encodeIntegrationPlatformPath(platform);
    return request<IntegrationItem[]>(`/ad-pulse/integrations/${encodedPlatform}/disconnect`, {
      token,
      method: 'POST',
      body: {},
    });
  },
  syncIntegrationAccounts(token: string, platform: string) {
    const encodedPlatform = encodeIntegrationPlatformPath(platform);
    return request(`/ad-pulse/integrations/${encodedPlatform}/accounts/sync`, {
      token,
      method: 'POST',
    });
  },
  selectIntegrationAccounts(token: string, platform: string, accountIds: string[]) {
    const encodedPlatform = encodeIntegrationPlatformPath(platform);
    return request<unknown>(`/ad-pulse/integrations/${encodedPlatform}/accounts/select`, {
      token,
      method: 'POST',
      body: { accountIds },
    }).then(readIntegrationSelection);
  },
  connectTelegram(token: string, workspaceId?: string | null) {
    return request<{ deepLink: string; status: 'pending' | 'connected' }>('/ad-pulse/telegram/connect', {
      token,
      workspaceId,
      method: 'POST',
    });
  },
  getTelegramTrackingSettings(token: string, workspaceId?: string | null) {
    return request<TelegramTrackingSettings>('/ad-pulse/telegram/settings', { token, workspaceId });
  },
  updateTelegramTrackingSettings(token: string, input: TelegramTrackingSettingsUpdate, workspaceId?: string | null) {
    return request<TelegramTrackingSettings>('/ad-pulse/telegram/settings', {
      token,
      workspaceId,
      method: 'PATCH',
      body: input,
    });
  },
  getTelegramCustomerBotSenderSettings(token: string, workspaceId?: string | null) {
    return request<TelegramCustomerBotSenderSettings>('/ad-pulse/telegram/customer-bot-sender', { token, workspaceId });
  },
  updateTelegramCustomerBotSenderSettings(token: string, input: TelegramCustomerBotSenderSettingsUpdate, workspaceId?: string | null) {
    return request<TelegramCustomerBotSenderSettings>('/ad-pulse/telegram/customer-bot-sender', {
      token,
      workspaceId,
      method: 'PATCH',
      body: input,
    });
  },
  testTelegramCustomerBotSender(token: string, workspaceId?: string | null) {
    return request<{ delivered: boolean }>('/ad-pulse/telegram/customer-bot-sender/test', {
      token,
      workspaceId,
      method: 'POST',
    });
  },
  disconnectTelegramCustomerBotSender(token: string, workspaceId?: string | null) {
    return request<TelegramCustomerBotSenderSettings>('/ad-pulse/telegram/customer-bot-sender/disconnect', {
      token,
      workspaceId,
      method: 'POST',
      body: {},
    });
  },
  connectTelegramChannel(token: string, channelUsername: string, workspaceId?: string | null) {
    return request<TelegramTrackingSettings>('/ad-pulse/telegram/channels', {
      token,
      workspaceId,
      method: 'POST',
      body: { channelUsername },
    });
  },
  getTelegramTrackedLinks(token: string, workspaceId?: string | null) {
    return request<TelegramTrackedLink[]>('/ad-pulse/telegram/links', { token, workspaceId });
  },
  createTelegramTrackedLink(token: string, input: TelegramTrackedLinkInput, workspaceId?: string | null) {
    return request<TelegramTrackedLink>('/ad-pulse/telegram/links', {
      token,
      workspaceId,
      method: 'POST',
      body: input,
    });
  },
  updateTelegramTrackedLink(token: string, linkId: string, input: TelegramTrackedLinkUpdate, workspaceId?: string | null) {
    return request<TelegramTrackedLink>(`/ad-pulse/telegram/links/${linkId}`, {
      token,
      workspaceId,
      method: 'PATCH',
      body: input,
    });
  },
  updateTelegram(token: string, isEnabled: boolean, workspaceId?: string | null) {
    return request('/ad-pulse/telegram', {
      token,
      workspaceId,
      method: 'PATCH',
      body: { isEnabled },
    });
  },
  testTelegram(token: string, workspaceId?: string | null) {
    return request('/ad-pulse/telegram/test', {
      token,
      workspaceId,
      method: 'POST',
    });
  },
  getReportConfig(token: string, workspaceId?: string | null) {
    return request<ReportConfig>('/ad-pulse/reports/config', { token, workspaceId });
  },
  updateReportConfig(token: string, config: ReportConfig, workspaceId?: string | null) {
    const { id: _id, scopeStatus: _scopeStatus, ...body } = config;

    return request('/ad-pulse/reports/config', {
      token,
      workspaceId,
      method: 'PUT',
      body,
    });
  },
  getLatestReport(token: string, workspaceId?: string | null) {
    return request<LatestReport | null>('/ad-pulse/reports/latest', { token, workspaceId });
  },
  getReportRun(token: string, runId: string, workspaceId?: string | null) {
    return request<LatestReport>('/ad-pulse/reports/' + runId, { token, workspaceId });
  },
  getReportAdStatus(token: string, workspaceId?: string | null, signal?: AbortSignal) {
    return request<{ selectedAccountCount: number; lastSyncedAt: string | null }>('/ad-pulse/reports/status', { token, workspaceId, signal });
  },
  listReportRuns(token: string, workspaceId?: string | null, signal?: AbortSignal) {
    return request<unknown>('/ad-pulse/reports/runs', { token, workspaceId, signal }).then(readReportRunList);
  },
  previewReport(token: string, options?: ReportGenerationOptions, workspaceId?: string | null) {
    return request<LatestReport & { runId: string }>('/ad-pulse/reports/preview', {
      token,
      workspaceId,
      method: 'POST',
      body: options || {},
    });
  },
  getReportTrend(token: string, options?: ReportGenerationOptions, workspaceId?: string | null, signal?: AbortSignal) {
    return request<unknown>('/ad-pulse/reports/trend', {
      token,
      workspaceId,
      signal,
      method: 'POST',
      body: options || {},
    }).then(readReportTrend);
  },
  getReportHourly(token: string, options?: ReportGenerationOptions, workspaceId?: string | null, signal?: AbortSignal) {
    return request<unknown>('/ad-pulse/reports/hourly', {
      token,
      workspaceId,
      signal,
      method: 'POST',
      body: options || {},
    }).then(readReportHourly);
  },
  getAudienceGrowthVsSpend(token: string, params: {
    dateFrom: string;
    dateTo: string;
    spendProviders?: string[];
    adAccountIds?: string[];
    campaignIds?: string[];
    audienceProviders?: string[];
    audienceSourceIds?: string[];
    audienceScopeMode?: 'auto' | 'all' | 'custom';
    paymentProviders?: string[];
    audienceMetric?: 'growth' | 'total';
    groupBy?: 'day';
    aggregateSpend?: boolean;
    aggregateAudience?: boolean;
  }, workspaceId?: string | null, signal?: AbortSignal) {
    return request<unknown>(`/ad-pulse/reporting/audience-growth-vs-spend${buildQueryString(params)}`, { token, workspaceId, signal })
      .then(readAudienceGrowthReport);
  },
  getPaymentsReport(token: string, params: {
    startDate?: string;
    endDate?: string;
    paymentProviders?: string[];
  }, workspaceId?: string | null, signal?: AbortSignal) {
    return request<unknown>(`/ad-pulse/reporting/payments${buildQueryString(params)}`, { token, workspaceId, signal }).then(readPaymentsReport);
  },
  async downloadPaymentsCsv(token: string, params: {
    startDate: string;
    endDate: string;
    paymentProviders?: string[];
    readRevision?: string;
  }, workspaceId?: string | null) {
    await downloadFile(`/ad-pulse/reporting/payments/export.csv${buildQueryString(params)}`,
      `adpulse-payments-${params.startDate}-${params.endDate}.csv`, token, workspaceId);
  },
  getOrganicSocialReport(token: string, params: {
    dateFrom: string;
    dateTo?: string;
    providers?: OrganicSocialProvider[];
    sourceIds?: string[];
    sourceKeys?: string[];
  }, workspaceId?: string | null, signal?: AbortSignal) {
    return request<unknown>(`/ad-pulse/reporting/organic-social${buildQueryString(params)}`, { token, workspaceId, signal }).then(readOrganicSocialReport);
  },
  getDomainRatingReport(token: string, params: {
    startDate: string;
    endDate: string;
  }, workspaceId?: string | null, signal?: AbortSignal) {
    return request<unknown>(`/ad-pulse/reporting/domain-rating${buildQueryString(params)}`, { token, workspaceId, signal }).then(readDomainRatingReport);
  },
  getCoreFunnelDashboard(token: string, params: {
    accountId?: string;
    accountIds?: string[];
    accountScopeKeys?: string[];
    audienceProviders?: string[];
    audienceSourceIds?: string[];
    comparisonMode?: ReportConfig['comparisonMode'];
    startDate?: string;
    endDate?: string;
    groupBy?: 'day' | 'week' | 'month';
    paymentProviders?: string[];
    platform?: string;
    platforms?: string[];
  }, workspaceId?: string | null, signal?: AbortSignal) {
    return request<unknown>(`/ad-pulse/dashboard/core-funnel${buildQueryString(params)}`, { token, workspaceId, signal }).then(readCoreFunnelDashboard);
  },
  getMobileAttributionReport(token: string, params: {
    startDate?: string;
    endDate?: string;
    providers?: string[];
    appIds?: string[];
    mediaSources?: string[];
    campaignIds?: string[];
    maxRetentionDay?: number;
  }, workspaceId?: string | null, signal?: AbortSignal) {
    return request<unknown>(`/ad-pulse/reporting/mobile-attribution${buildQueryString(params)}`, { token, workspaceId, signal }).then(readMobileAttributionReport);
  },
  getReportSummary(token: string, options?: ReportGenerationOptions, workspaceId?: string | null) {
    return request<unknown>('/ad-pulse/reports/summary', {
      token,
      workspaceId,
      method: 'POST',
      body: options || {},
    }).then(readReportSummary);
  },
  getReportDistribution(token: string, options?: ReportGenerationOptions, workspaceId?: string | null) {
    return request<ReportDistributionResponse>('/ad-pulse/reports/distribution', {
      token,
      workspaceId,
      method: 'POST',
      body: options || {},
    });
  },
  getReportConversionBreakdown(token: string, options?: ReportGenerationOptions, workspaceId?: string | null, signal?: AbortSignal) {
    return request<unknown>('/ad-pulse/reports/conversion-breakdown', {
      token,
      workspaceId,
      signal,
      method: 'POST',
      body: options || {},
    }).then(readConversionBreakdown);
  },
  getReportBreakdown(token: string, options?: ReportBreakdownOptions, workspaceId?: string | null, signal?: AbortSignal) {
    return request<unknown>('/ad-pulse/reports/breakdown', {
      token,
      workspaceId,
      signal,
      method: 'POST',
      body: options || {},
    }).then(readReportBreakdown);
  },
  getTelegramTrackingReport(token: string, params: {
    dateFrom: string;
    dateTo: string;
    chatConnectionIds?: string[];
    sources?: string[];
    adPlatforms?: string[];
    aggregateChats?: boolean;
  }, workspaceId?: string | null, signal?: AbortSignal) {
    return request<unknown>(`/ad-pulse/reports/telegram${buildQueryString(params)}`, { token, workspaceId, signal }).then(readTelegramReport);
  },
  sendReportNow(token: string, options?: ReportGenerationOptions, workspaceId?: string | null) {
    return request<LatestReport & { runId: string; deliveryChannels?: string[]; deliveredChannels?: string[] }>('/ad-pulse/reports/send-now', {
      token,
      workspaceId,
      method: 'POST',
      body: options || {},
    });
  },
  resendLatestReport(token: string, workspaceId?: string | null) {
    return request<{ runId: string; deliveredChannels: string[]; message: string | null }>('/ad-pulse/reports/resend-last', {
      token,
      workspaceId,
      method: 'POST',
      body: {},
    });
  },
  async downloadReportCsv(token: string, runId: string, workspaceId?: string | null) {
    await downloadFile(`/ad-pulse/reports/${runId}/export.csv`, `ad-pulse-${runId}.csv`, token, workspaceId);
  },
  runScheduler(token: string, workspaceId?: string | null) {
    return request('/ad-pulse/scheduler/run', { token, workspaceId, method: 'POST', body: {} });
  },
};

export const settingsApi = {
  getProfile(token: string, workspaceId?: string | null) {
    return request<SettingsProfile>('/settings/profile', { token, workspaceId });
  },
  updateProfile(token: string, payload: { name: string; bio: string; birthdate: string | null; preferredCurrency?: string }, workspaceId?: string | null) {
    return request('/settings/profile', {
      token,
      workspaceId,
      method: 'PUT',
      body: payload,
    });
  },
  requestEmailUpdate(token: string, newEmail: string) {
    return request('/settings/email/request-update', {
      token,
      method: 'POST',
      body: { newEmail },
    });
  },
  deleteAccount(token: string, password?: string) {
    return request<{ revocations?: AccessRevocation[] }>('/settings/account', {
      token,
      method: 'DELETE',
      body: { password },
    });
  },
};

/** What the API still answers for a workspace whose access is limited to stored data. */
export const storedReportsApi = {
  list: adPulseApi.listReportRuns,
  downloadCsv: adPulseApi.downloadReportCsv,
  downloadPaymentsCsv: adPulseApi.downloadPaymentsCsv,
};
