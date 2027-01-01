import { nextProviderUrl, requireProviderRows, visitProviderPage } from '../../../lib/providerPagination';
import { providerAxios as axios } from '../../../lib/providerRequests';
import type { Prisma } from '../../../generated/prisma/client';
import { logger } from '../../../lib/logger';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';
import { workspaceTransaction } from '../workspace/workspaceTransaction';
import { assertCurrentAuthConnection, notDisconnected, StaleAudienceConnectionError } from './connectionGuards';
import {
  extractMetricCount,
  readAxiosErrorMessage,
  toNullableJson,
  withRetry,
} from './shared';
import {
  socialAudienceProviderDbToSlug,
  socialAudienceProviderSlugToDb,
} from '../socialAudienceTypes';

export type ManagedFacebookPageCandidate = {
  provider: 'facebook_page';
  externalAccountId: string;
  externalAccountName: string;
  accessToken: string | null;
  metadata: Record<string, unknown>;
};

export type ManagedInstagramCandidate = {
  provider: 'instagram';
  externalAccountId: string;
  externalAccountName: string;
  accessToken: string | null;
  parentExternalAccountId: string | null;
  metadata: Record<string, unknown>;
};

export type ManagedAudienceCandidate = ManagedFacebookPageCandidate | ManagedInstagramCandidate;
type ManagedAudienceDiscoveryProvider = ManagedAudienceCandidate['provider'];
/** The allowed accounts of each provider that has a limit. */
export type ImportLimits = Partial<Record<ManagedAudienceDiscoveryProvider, string[]>>;

type MetaGraphCollectionResponse = {
  data?: unknown;
  paging?: {
    next?: unknown;
  };
};

export type MetaAudienceDiscoveryLogContext = {
  authConnectionId?: string | null;
  externalUserId?: string | null;
  profileName?: string | null;
  userId?: string;
  workspaceId?: string;
};

type MetaGraphRowsResult = {
  hitPageLimit: boolean;
  requestCount: number;
  responseKeys: string[];
  rowCounts: number[];
  rows: Array<Record<string, unknown>>;
};

type MetaGraphRowsProgress = {
  requestCount: number;
  rowCounts: number[];
};

type PageDiscoveryRow = {
  accessTokenFallback: string | null;
  businessId: string | null;
  businessName: string | null;
  discoverySource: string;
  page: Record<string, unknown>;
};

type InstagramDiscoveryRow = {
  accessToken: string | null;
  businessId: string | null;
  businessName: string | null;
  discoverySource: string;
  instagramAccount: Record<string, unknown>;
  parentExternalAccountId: string | null;
};

type BusinessDiscoveryResult = {
  businessCount: number;
  businessEdgeFailures: number;
  businessInstagramRowsReturned: number;
  businessPageRowsReturned: number;
  hitPageLimit: boolean;
  instagramRows: InstagramDiscoveryRow[];
  pageRows: PageDiscoveryRow[];
};

const META_DISCOVERY_PAGE_LIMIT = 100;
const META_DISCOVERY_MAX_PAGES = 50;
const META_AUDIENCE_PAGE_FIELDS = [
  'id',
  'name',
  'access_token',
  'category',
  'followers_count',
  'fan_count',
  'instagram_business_account{id,username,name,followers_count}',
  'connected_instagram_account{id,username,name,followers_count}',
].join(',');
const META_AUDIENCE_INSTAGRAM_FIELDS = 'id,username,name,followers_count';

function readMetaGraphErrorContext(error: unknown) {
  if (!axios.isAxiosError(error)) {
    return {
      message: error instanceof Error ? error.message : String(error),
    };
  }

  const payload = error.response?.data;
  const nestedError = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>).error
    : null;
  const metaError = nestedError && typeof nestedError === 'object' && !Array.isArray(nestedError)
    ? nestedError as Record<string, unknown>
    : null;

  return {
    status: error.response?.status,
    message: readAxiosErrorMessage(error),
    type: typeof metaError?.type === 'string' ? metaError.type : undefined,
    code: typeof metaError?.code === 'number' || typeof metaError?.code === 'string' ? metaError.code : undefined,
    errorSubcode: typeof metaError?.error_subcode === 'number' || typeof metaError?.error_subcode === 'string' ? metaError.error_subcode : undefined,
    fbtraceId: typeof metaError?.fbtrace_id === 'string' ? metaError.fbtrace_id : undefined,
  };
}

async function fetchMetaGraphRows(url: string, params: Record<string, unknown>, progress?: MetaGraphRowsProgress): Promise<MetaGraphRowsResult> {
  const responseKeys = new Set<string>();
  const rowCounts: number[] = [];
  const rows: Array<Record<string, unknown>> = [];
  let nextUrl: string | null = url;
  let nextParams: Record<string, unknown> | undefined = params;
  let requestCount = 0;
  const seen = new Set<string>();

  while (nextUrl && requestCount < META_DISCOVERY_MAX_PAGES) {
    visitProviderPage(seen, nextUrl);
    requestCount += 1;
    if (progress) {
      progress.requestCount = requestCount;
    }
    const response = await withRetry(() => axios.get<MetaGraphCollectionResponse>(nextUrl as string, {
      params: nextParams,
      maxRedirects: 0,
    }));
    const responseRows = requireProviderRows(response.data?.data);

    Object.keys(response.data || {}).forEach((key) => responseKeys.add(key));
    rows.push(...responseRows);
    rowCounts.push(responseRows.length);
    if (progress) {
      progress.rowCounts = [...rowCounts];
    }
    nextUrl = nextProviderUrl(response.data?.paging?.next, url);
    nextParams = undefined;
  }

  return {
    hitPageLimit: Boolean(nextUrl),
    requestCount,
    responseKeys: Array.from(responseKeys).sort(),
    rowCounts,
    rows,
  };
}

async function listBusinessManagedAudienceRows(
  graphVersion: string,
  accessToken: string,
  logContext: MetaAudienceDiscoveryLogContext,
): Promise<BusinessDiscoveryResult> {
  const result: BusinessDiscoveryResult = {
    businessCount: 0,
    businessEdgeFailures: 0,
    businessInstagramRowsReturned: 0,
    businessPageRowsReturned: 0,
    hitPageLimit: false,
    instagramRows: [],
    pageRows: [],
  };

  let businesses: MetaGraphRowsResult;
  try {
    businesses = await fetchMetaGraphRows(`https://graph.facebook.com/${graphVersion}/me/businesses`, {
      access_token: accessToken,
      fields: 'id,name',
      limit: META_DISCOVERY_PAGE_LIMIT,
    });
  } catch (error) {
    logger.warn('meta_audience_business_discovery_failed', {
      ...logContext,
      graphVersion,
      error: readMetaGraphErrorContext(error),
    });
    return result;
  }

  result.businessCount = businesses.rows.length;
  result.hitPageLimit = businesses.hitPageLimit;

  for (const business of businesses.rows) {
    const businessId = String(business.id || '').trim();
    const businessName = String(business.name || '').trim() || businessId;
    if (!businessId) {
      continue;
    }

    const pageEdges = [
      { edge: 'owned_pages', discoverySource: 'business_owned_pages' },
      { edge: 'client_pages', discoverySource: 'business_client_pages' },
    ] as const;
    const instagramEdges = [
      { edge: 'owned_instagram_accounts', discoverySource: 'business_owned_instagram_accounts' },
      { edge: 'client_instagram_accounts', discoverySource: 'business_client_instagram_accounts' },
    ] as const;

    for (const pageEdge of pageEdges) {
      try {
        const pageRows = await fetchMetaGraphRows(`https://graph.facebook.com/${graphVersion}/${businessId}/${pageEdge.edge}`, {
          access_token: accessToken,
          fields: META_AUDIENCE_PAGE_FIELDS,
          limit: META_DISCOVERY_PAGE_LIMIT,
        });

        result.businessPageRowsReturned += pageRows.rows.length;
        result.hitPageLimit = result.hitPageLimit || pageRows.hitPageLimit;
        result.pageRows.push(...pageRows.rows.map((page) => ({
          accessTokenFallback: accessToken,
          businessId,
          businessName,
          discoverySource: pageEdge.discoverySource,
          page,
        })));
      } catch (error) {
        result.businessEdgeFailures += 1;
        logger.warn('meta_audience_business_edge_discovery_failed', {
          ...logContext,
          graphVersion,
          businessId,
          businessName,
          edge: pageEdge.edge,
          error: readMetaGraphErrorContext(error),
        });
      }
    }

    for (const instagramEdge of instagramEdges) {
      try {
        const instagramRows = await fetchMetaGraphRows(`https://graph.facebook.com/${graphVersion}/${businessId}/${instagramEdge.edge}`, {
          access_token: accessToken,
          fields: META_AUDIENCE_INSTAGRAM_FIELDS,
          limit: META_DISCOVERY_PAGE_LIMIT,
        });

        result.businessInstagramRowsReturned += instagramRows.rows.length;
        result.hitPageLimit = result.hitPageLimit || instagramRows.hitPageLimit;
        result.instagramRows.push(...instagramRows.rows.map((instagramAccount) => ({
          accessToken,
          businessId,
          businessName,
          discoverySource: instagramEdge.discoverySource,
          instagramAccount,
          parentExternalAccountId: null,
        })));
      } catch (error) {
        result.businessEdgeFailures += 1;
        logger.warn('meta_audience_business_edge_discovery_failed', {
          ...logContext,
          graphVersion,
          businessId,
          businessName,
          edge: instagramEdge.edge,
          error: readMetaGraphErrorContext(error),
        });
      }
    }
  }

  return result;
}

function buildDiscoveryMetadata(input: {
  businessId: string | null;
  businessName: string | null;
  discoverySource: string;
}) {
  if (input.discoverySource === 'me_accounts') {
    return {};
  }

  return {
    businessId: input.businessId,
    businessName: input.businessName,
    discoverySource: input.discoverySource,
  };
}

export function sanitizeAudienceDiscoveryPayload(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const sanitizedEntries = Object.entries(value as Record<string, unknown>)
    .filter(([key]) => key !== 'access_token')
    .map(([key, entryValue]) => {
      if (entryValue && typeof entryValue === 'object' && !Array.isArray(entryValue)) {
        return [key, sanitizeAudienceDiscoveryPayload(entryValue)] as const;
      }

      return [key, entryValue] as const;
    });

  return sanitizedEntries.length > 0 ? Object.fromEntries(sanitizedEntries) : null;
}

export async function listManagedAudienceCandidates(
  graphVersion: string,
  accessToken: string,
  logContext: MetaAudienceDiscoveryLogContext = {},
): Promise<ManagedAudienceCandidate[]> {
  let directPageResult: MetaGraphRowsResult;
  const directPageProgress: MetaGraphRowsProgress = { requestCount: 0, rowCounts: [] };

  try {
    directPageResult = await fetchMetaGraphRows(`https://graph.facebook.com/${graphVersion}/me/accounts`, {
      access_token: accessToken,
      fields: META_AUDIENCE_PAGE_FIELDS,
      limit: META_DISCOVERY_PAGE_LIMIT,
    }, directPageProgress);
  } catch (error) {
    logger.warn('meta_audience_discovery_failed', {
      ...logContext,
      graphVersion,
      pagesFetched: directPageProgress.requestCount,
      pageRowCounts: directPageProgress.rowCounts,
      error: readMetaGraphErrorContext(error),
    });
    throw error;
  }

  const businessDiscovery = directPageResult.rows.length === 0
    ? await listBusinessManagedAudienceRows(graphVersion, accessToken, logContext)
    : null;
  const pageRows: PageDiscoveryRow[] = [
    ...directPageResult.rows.map((page) => ({
      accessTokenFallback: null,
      businessId: null,
      businessName: null,
      discoverySource: 'me_accounts',
      page,
    })),
    ...(businessDiscovery?.pageRows || []),
  ];

  const pageCandidatesById = new Map<string, ManagedFacebookPageCandidate>();
  const instagramCandidatesById = new Map<string, ManagedInstagramCandidate>();

  pageRows.forEach(({ accessTokenFallback, businessId, businessName, discoverySource, page }) => {
    const pageId = String(page.id || '').trim();
    const pageName = String(page.name || '').trim() || pageId;
    const pageAccessToken = typeof page.access_token === 'string' ? page.access_token : accessTokenFallback;
    if (!pageId) {
      return;
    }

    const pageCandidate = {
      provider: 'facebook_page',
      externalAccountId: pageId,
      externalAccountName: pageName,
      accessToken: pageAccessToken,
      metadata: {
        ...buildDiscoveryMetadata({ businessId, businessName, discoverySource }),
        category: typeof page.category === 'string' ? page.category : null,
        followersCount: extractMetricCount(page.followers_count),
        fanCount: extractMetricCount(page.fan_count),
        rawDiscoveryPayload: sanitizeAudienceDiscoveryPayload(page),
      },
    } satisfies ManagedFacebookPageCandidate;
    const existingPageCandidate = pageCandidatesById.get(pageId);
    if (!existingPageCandidate || (!existingPageCandidate.accessToken && pageCandidate.accessToken)) {
      pageCandidatesById.set(pageId, pageCandidate);
    }

    const instagramAccount = [page.instagram_business_account, page.connected_instagram_account]
      .find((candidate) => candidate && typeof candidate === 'object') as Record<string, unknown> | undefined;
    if (!instagramAccount) {
      return;
    }

    const instagramAccountId = instagramAccount.id ? String(instagramAccount.id).trim() : '';
    if (!instagramAccountId) {
      return;
    }

    const instagramCandidate = {
      provider: 'instagram',
      externalAccountId: instagramAccountId,
      externalAccountName: typeof instagramAccount.username === 'string' && instagramAccount.username.trim()
        ? `@${instagramAccount.username.trim()}`
        : String(instagramAccount.name || instagramAccountId),
      accessToken: pageAccessToken,
      parentExternalAccountId: pageId,
      metadata: {
        ...buildDiscoveryMetadata({ businessId, businessName, discoverySource }),
        username: typeof instagramAccount.username === 'string' ? instagramAccount.username : null,
        linkedPageId: pageId,
        linkedPageName: pageName,
        followersCount: extractMetricCount(instagramAccount.followers_count),
        rawDiscoveryPayload: sanitizeAudienceDiscoveryPayload(instagramAccount),
      },
    } satisfies ManagedInstagramCandidate;
    const existingInstagramCandidate = instagramCandidatesById.get(instagramAccountId);
    if (!existingInstagramCandidate || (!existingInstagramCandidate.accessToken && instagramCandidate.accessToken)) {
      instagramCandidatesById.set(instagramAccountId, instagramCandidate);
    }
  });

  (businessDiscovery?.instagramRows || []).forEach(({ accessToken: instagramAccessToken, businessId, businessName, discoverySource, instagramAccount, parentExternalAccountId }) => {
    const instagramAccountId = instagramAccount.id ? String(instagramAccount.id).trim() : '';
    if (!instagramAccountId) {
      return;
    }

    const instagramCandidate = {
      provider: 'instagram',
      externalAccountId: instagramAccountId,
      externalAccountName: typeof instagramAccount.username === 'string' && instagramAccount.username.trim()
        ? `@${instagramAccount.username.trim()}`
        : String(instagramAccount.name || instagramAccountId),
      accessToken: instagramAccessToken,
      parentExternalAccountId,
      metadata: {
        ...buildDiscoveryMetadata({ businessId, businessName, discoverySource }),
        username: typeof instagramAccount.username === 'string' ? instagramAccount.username : null,
        followersCount: extractMetricCount(instagramAccount.followers_count),
        rawDiscoveryPayload: sanitizeAudienceDiscoveryPayload(instagramAccount),
      },
    } satisfies ManagedInstagramCandidate;
    const existingInstagramCandidate = instagramCandidatesById.get(instagramAccountId);
    if (!existingInstagramCandidate || (!existingInstagramCandidate.accessToken && instagramCandidate.accessToken)) {
      instagramCandidatesById.set(instagramAccountId, instagramCandidate);
    }
  });

  const pageCandidates = Array.from(pageCandidatesById.values());
  const discoveredCandidates = [...pageCandidates, ...Array.from(instagramCandidatesById.values())];
  const discoverySummary = {
    ...logContext,
    graphVersion,
    pagesFetched: directPageResult.requestCount,
    pageRowsReturned: pageRows.length,
    pageRowCounts: directPageResult.rowCounts,
    directPageRowsReturned: directPageResult.rows.length,
    businessDiscoveryAttempted: Boolean(businessDiscovery),
    businessCount: businessDiscovery?.businessCount || 0,
    businessPageRowsReturned: businessDiscovery?.businessPageRowsReturned || 0,
    businessInstagramRowsReturned: businessDiscovery?.businessInstagramRowsReturned || 0,
    businessEdgeFailures: businessDiscovery?.businessEdgeFailures || 0,
    facebookPageCount: pageCandidates.length,
    instagramAccountCount: instagramCandidatesById.size,
    candidateCount: discoveredCandidates.length,
    hitPageLimit: directPageResult.hitPageLimit || Boolean(businessDiscovery?.hitPageLimit),
    responseKeys: directPageResult.responseKeys,
  };

  logger.info('meta_audience_discovery_completed', discoverySummary);

  if (discoveredCandidates.length === 0) {
    logger.warn('meta_audience_discovery_returned_no_sources', discoverySummary);
  }

  return discoveredCandidates;
}

type DiscoveredSourcesInput = {
  authConnectionId: string;
  /** The stored token that the discovery ran with. */
  encryptedAuthToken: string | null;
  /** A refresh keeps connected providers up to date. Only a sign-in may connect one. */
  refresh?: boolean;
  /** Nothing about another account of these providers is stored, and only a person selects one of the allowed ones. */
  importsSelectedOnly?: ImportLimits;
  candidates: ManagedAudienceCandidate[];
  providers?: ManagedAudienceDiscoveryProvider[];
  tokenEncryptionService: Pick<TokenEncryptionService, 'encrypt'>;
  tokenExpiresAt: Date | null;
  userId: string;
  workspaceId: string;
};

export function upsertDiscoveredSources(input: DiscoveredSourcesInput) {
  return workspaceTransaction(input.workspaceId, (tx) => storeDiscoveredSources(tx, input));
}

/** Inside a `workspaceTransaction`. */
export async function storeDiscoveredSources(tx: Prisma.TransactionClient, input: DiscoveredSourcesInput) {
  const workspaceId = input.workspaceId;
  const touchedKeys = new Set<string>();
  const pageConnectionIdByExternalId = new Map<string, string>();
  const providerFilter = input.providers?.length ? new Set(input.providers) : null;
  const providersToRefresh: ManagedAudienceDiscoveryProvider[] = input.providers?.length ? input.providers : ['facebook_page', 'instagram'];
  await assertCurrentAuthConnection(tx, input.authConnectionId, input.encryptedAuthToken);
  if (input.refresh) {
    // Facebook Pages and Instagram share a sign-in, so it can stay valid after one of them was disconnected.
    const connected = await tx.socialAudienceConnection.count({
      where: { workspaceId, provider: { in: providersToRefresh.map((provider) => socialAudienceProviderSlugToDb[provider]) }, ...notDisconnected },
    });
    if (!connected) throw new StaleAudienceConnectionError();
  }
  const candidates = input.candidates.filter(({ provider, externalAccountId }) => (
    (!providerFilter || providerFilter.has(provider)) && (input.importsSelectedOnly?.[provider]?.includes(externalAccountId) ?? true)));
  const pageCandidates = candidates.filter((candidate): candidate is ManagedFacebookPageCandidate => candidate.provider === 'facebook_page');
  const instagramCandidates = candidates.filter((candidate): candidate is ManagedInstagramCandidate => candidate.provider === 'instagram');

  const known = await tx.socialAudienceConnection.findMany({
    where: { workspaceId, provider: { in: providersToRefresh.map((provider) => socialAudienceProviderSlugToDb[provider]) } },
    select: { provider: true, externalAccountId: true, isSelected: true, status: true },
  });
  const isSelected = ({ provider, externalAccountId }: ManagedAudienceCandidate) => {
    const row = known.find((entry) => entry.provider === socialAudienceProviderSlugToDb[provider] && entry.externalAccountId === externalAccountId);
    if (input.importsSelectedOnly?.[provider]) return row?.isSelected ?? false;
    // A refresh runs without anybody there, so it must not select again what somebody has deselected.
    return input.refresh && row && row.status !== 'DISCONNECTED' ? row.isSelected : true;
  };

  for (const candidate of pageCandidates) {
    touchedKeys.add(`${candidate.provider}:${candidate.externalAccountId}`);
    const upserted = await tx.socialAudienceConnection.upsert({
      where: {
        workspaceId_provider_externalAccountId: {
          workspaceId,
          provider: socialAudienceProviderSlugToDb[candidate.provider],
          externalAccountId: candidate.externalAccountId,
        },
      },
      update: {
        authConnectionId: input.authConnectionId,
        externalAccountName: candidate.externalAccountName,
        encryptedAccessToken: input.tokenEncryptionService.encrypt(candidate.accessToken),
        encryptedRefreshToken: null,
        tokenExpiresAt: input.tokenExpiresAt,
        isSelected: isSelected(candidate),
        status: 'CONNECTED',
        reconnectRequiredAt: null,
        metadata: toNullableJson(candidate.metadata),
      },
      create: {
        userId: input.userId,
        workspaceId,
        authConnectionId: input.authConnectionId,
        provider: socialAudienceProviderSlugToDb[candidate.provider],
        externalAccountId: candidate.externalAccountId,
        externalAccountName: candidate.externalAccountName,
        encryptedAccessToken: input.tokenEncryptionService.encrypt(candidate.accessToken),
        encryptedRefreshToken: null,
        tokenExpiresAt: input.tokenExpiresAt,
        isSelected: isSelected(candidate),
        status: 'CONNECTED',
        metadata: toNullableJson(candidate.metadata),
      },
    });

    pageConnectionIdByExternalId.set(candidate.externalAccountId, upserted.id);
  }

  for (const candidate of instagramCandidates) {
    touchedKeys.add(`${candidate.provider}:${candidate.externalAccountId}`);
    await tx.socialAudienceConnection.upsert({
      where: {
        workspaceId_provider_externalAccountId: {
          workspaceId,
          provider: socialAudienceProviderSlugToDb[candidate.provider],
          externalAccountId: candidate.externalAccountId,
        },
      },
      update: {
        authConnectionId: input.authConnectionId,
        parentConnectionId: candidate.parentExternalAccountId ? pageConnectionIdByExternalId.get(candidate.parentExternalAccountId) || null : null,
        externalAccountName: candidate.externalAccountName,
        encryptedAccessToken: input.tokenEncryptionService.encrypt(candidate.accessToken),
        encryptedRefreshToken: null,
        tokenExpiresAt: input.tokenExpiresAt,
        isSelected: isSelected(candidate),
        status: 'CONNECTED',
        reconnectRequiredAt: null,
        metadata: toNullableJson(candidate.metadata),
      },
      create: {
        userId: input.userId,
        workspaceId,
        authConnectionId: input.authConnectionId,
        provider: socialAudienceProviderSlugToDb[candidate.provider],
        parentConnectionId: candidate.parentExternalAccountId ? pageConnectionIdByExternalId.get(candidate.parentExternalAccountId) || null : null,
        externalAccountId: candidate.externalAccountId,
        externalAccountName: candidate.externalAccountName,
        encryptedAccessToken: input.tokenEncryptionService.encrypt(candidate.accessToken),
        encryptedRefreshToken: null,
        tokenExpiresAt: input.tokenExpiresAt,
        isSelected: isSelected(candidate),
        status: 'CONNECTED',
        metadata: toNullableJson(candidate.metadata),
      },
    });
  }

  const existingRows = await tx.socialAudienceConnection.findMany({
    where: {
      userId: input.userId,
      workspaceId,
      provider: {
        in: [
          ...providersToRefresh.map((provider) => socialAudienceProviderSlugToDb[provider]),
        ],
      },
    },
    select: {
      id: true,
      provider: true,
      externalAccountId: true,
    },
  });

  const staleRowIds = existingRows
    .filter((row) => !touchedKeys.has(`${socialAudienceProviderDbToSlug[row.provider]}:${row.externalAccountId}`))
    .map((row) => row.id);

  if (staleRowIds.length > 0) {
    await tx.socialAudienceConnection.updateMany({
      where: { id: { in: staleRowIds } },
      data: {
        isSelected: false,
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        status: 'DISCONNECTED',
        lastSyncedAt: null,
        reconnectRequiredAt: null,
      },
    });
  }

  logger.info('meta_audience_sources_upserted', {
    userId: input.userId,
    authConnectionId: input.authConnectionId,
    candidateCount: candidates.length,
    facebookPageCandidateCount: pageCandidates.length,
    instagramCandidateCount: instagramCandidates.length,
    staleRowCount: staleRowIds.length,
  });
}
