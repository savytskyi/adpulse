import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

const INTEGRATION_OAUTH_WORKSPACE_STORAGE_KEY = 'ad-pulse-integration-oauth-workspace';
const MAX_STORED_WORKSPACE_HINTS = 20;
const MAX_HINT_AGE_MS = 60 * 60 * 1000;

function digestState(state: string) {
  return bytesToHex(sha256(utf8ToBytes(state)));
}

export function clearLegacyIntegrationOAuthWorkspace() {
  try {
    window.localStorage.removeItem(INTEGRATION_OAUTH_WORKSPACE_STORAGE_KEY);
  } catch {
    // Browser storage can be unavailable.
  }
}

type StoredIntegrationOAuthWorkspace = {
  platform: string;
  stateDigest?: string;
  workspaceId: string;
  createdAt?: number;
};

function isStoredIntegrationOAuthWorkspace(value: Partial<StoredIntegrationOAuthWorkspace>): value is StoredIntegrationOAuthWorkspace {
  return typeof value.platform === 'string'
    && typeof value.workspaceId === 'string'
    && (value.stateDigest === undefined || /^[a-f0-9]{64}$/.test(value.stateDigest))
    && typeof value.createdAt === 'number' && Date.now() - value.createdAt <= MAX_HINT_AGE_MS;
}

function readStoredValues(): StoredIntegrationOAuthWorkspace[] {
  try {
    clearLegacyIntegrationOAuthWorkspace();
    const rawValue = window.sessionStorage.getItem(INTEGRATION_OAUTH_WORKSPACE_STORAGE_KEY);
    if (!rawValue) {
      return [];
    }

    const parsed = JSON.parse(rawValue) as Partial<StoredIntegrationOAuthWorkspace> | Array<Partial<StoredIntegrationOAuthWorkspace>>;
    const values = Array.isArray(parsed) ? parsed : [parsed];
    return values
      .filter(isStoredIntegrationOAuthWorkspace)
      .map((value) => ({
        platform: value.platform,
        workspaceId: value.workspaceId,
        ...(value.stateDigest ? { stateDigest: value.stateDigest } : {}),
        ...(typeof value.createdAt === 'number' ? { createdAt: value.createdAt } : {}),
      }));
  } catch {
    return [];
  }
}

function writeStoredValues(values: StoredIntegrationOAuthWorkspace[]) {
  const nextValues = values.slice(-MAX_STORED_WORKSPACE_HINTS);
  if (nextValues.length === 0) {
    window.sessionStorage.removeItem(INTEGRATION_OAUTH_WORKSPACE_STORAGE_KEY);
    return;
  }

  window.sessionStorage.setItem(INTEGRATION_OAUTH_WORKSPACE_STORAGE_KEY, JSON.stringify(nextValues));
}

export function storeIntegrationOAuthWorkspace(platform: string, workspaceId: string | null | undefined, state?: string | null) {
  if (!workspaceId) {
    return;
  }

  try {
    const stateDigest = state ? digestState(state) : undefined;
    const values = readStoredValues().filter((value) => !(value.platform === platform && value.stateDigest === stateDigest));
    values.push({ platform, workspaceId, ...(stateDigest ? { stateDigest } : {}), createdAt: Date.now() });
    writeStoredValues(values);
  } catch {
    // OAuth can still complete using the currently selected workspace.
  }
}

export function readIntegrationOAuthWorkspace(platform: string, state?: string | null) {
  const values = readStoredValues();
  const matchingValues = values.filter((value) => value.platform === platform);
  if (state) {
    return matchingValues.find((value) => value.stateDigest === digestState(state))?.workspaceId
      || matchingValues.find((value) => !value.stateDigest)?.workspaceId
      || null;
  }

  return matchingValues[matchingValues.length - 1]?.workspaceId || null;
}

export function clearIntegrationOAuthWorkspace(platform: string, state?: string | null) {
  try {
    const values = readStoredValues().filter((value) => {
      if (value.platform !== platform) {
        return true;
      }

      return state ? Boolean(value.stateDigest && value.stateDigest !== digestState(state)) : false;
    });
    writeStoredValues(values);
  } catch {
    // Ignore storage failures; the stored value is only a callback hint.
  }
}
