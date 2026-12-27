import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { registerApiWorkspaceIdProvider, workspaceApi } from '../lib/api';
import type { WorkspaceSummary } from '../lib/types';
import { useAuth } from './AuthContext';

const LEGACY_WORKSPACE_STORAGE_KEY = 'ad-pulse-workspace-id';

function getWorkspaceStorageKey(userId: string | null | undefined) {
  return userId ? `${LEGACY_WORKSPACE_STORAGE_KEY}:${userId}` : LEGACY_WORKSPACE_STORAGE_KEY;
}

interface WorkspaceContextValue {
  workspaces: WorkspaceSummary[];
  selectedWorkspace: WorkspaceSummary | null;
  selectedWorkspaceId: string | null;
  loading: boolean;
  error: string | null;
  canWrite: boolean;
  createWorkspace: (name: string) => Promise<void>;
  selectWorkspace: (workspaceId: string) => void;
  refreshWorkspaces: (preferredWorkspaceId?: string) => Promise<void>;
  registerWorkspaceChangeGuard: (guard: () => Promise<boolean>) => () => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function readStoredWorkspaceId(userId: string | null | undefined) {
  try {
    const storedWorkspaceId = window.localStorage.getItem(getWorkspaceStorageKey(userId));
    return storedWorkspaceId || (userId ? window.localStorage.getItem(LEGACY_WORKSPACE_STORAGE_KEY) : null);
  } catch {
    return null;
  }
}

function storeWorkspaceId(userId: string | null | undefined, workspaceId: string | null) {
  try {
    const storageKey = getWorkspaceStorageKey(userId);
    if (workspaceId) {
      window.localStorage.setItem(storageKey, workspaceId);
      if (userId) {
        window.localStorage.removeItem(LEGACY_WORKSPACE_STORAGE_KEY);
      }
    } else {
      window.localStorage.removeItem(storageKey);
      window.localStorage.removeItem(LEGACY_WORKSPACE_STORAGE_KEY);
      if (!userId) {
        for (let index = window.localStorage.length - 1; index >= 0; index -= 1) {
          const key = window.localStorage.key(index);
          if (key?.startsWith(`${LEGACY_WORKSPACE_STORAGE_KEY}:`)) {
            window.localStorage.removeItem(key);
          }
        }
      }
    }
  } catch {
    // Storage can be unavailable in private contexts; the in-memory state is enough.
  }
}

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { token, user } = useAuth();
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectedWorkspaceIdRef = useRef<string | null>(null);
  const refreshRequestIdRef = useRef(0);
  const loadedUserIdRef = useRef<string | null>(null);
  const creationIntent = useRef<{ userId: string; name: string; key: string } | null>(null);
  const workspaceChangeGuard = useRef<(() => Promise<boolean>) | null>(null);
  const currentUserId = useRef(user?.id);
  currentUserId.current = user?.id;

  useEffect(() => {
    selectedWorkspaceIdRef.current = selectedWorkspaceId;
  }, [selectedWorkspaceId]);

  useEffect(() => {
    registerApiWorkspaceIdProvider(() => selectedWorkspaceIdRef.current);
    return () => registerApiWorkspaceIdProvider(null);
  }, []);

  const refreshWorkspaces = useCallback(async (preferredWorkspaceId?: string) => {
    const requestId = refreshRequestIdRef.current + 1;
    refreshRequestIdRef.current = requestId;

    if (!token) {
      loadedUserIdRef.current = null;
      setWorkspaces([]);
      setSelectedWorkspaceId(null);
      selectedWorkspaceIdRef.current = null;
      storeWorkspaceId(user?.id, null);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(loadedUserIdRef.current !== user?.id);
    setError(null);

    try {
      const nextWorkspaces = await workspaceApi.list(token);
      if (requestId !== refreshRequestIdRef.current || currentUserId.current !== user?.id) {
        return;
      }

      const storedWorkspaceId = readStoredWorkspaceId(user?.id);
      const nextSelectedWorkspace = nextWorkspaces.find((workspace) => workspace.id === preferredWorkspaceId)
        || nextWorkspaces.find((workspace) => workspace.id === selectedWorkspaceIdRef.current)
        || nextWorkspaces.find((workspace) => workspace.id === storedWorkspaceId)
        || nextWorkspaces[0]
        || null;
      const nextSelectedWorkspaceId = nextSelectedWorkspace?.id || null;

      loadedUserIdRef.current = user?.id || null;
      setWorkspaces(nextWorkspaces);
      selectedWorkspaceIdRef.current = nextSelectedWorkspaceId;
      setSelectedWorkspaceId(nextSelectedWorkspaceId);
      storeWorkspaceId(user?.id, nextSelectedWorkspaceId);
    } catch (loadError) {
      if (requestId !== refreshRequestIdRef.current || currentUserId.current !== user?.id) {
        return;
      }

      const normalizedError = loadError instanceof Error ? loadError : new Error('Unable to load workspaces');
      setError(normalizedError.message);
      if (loadedUserIdRef.current !== user?.id) {
        setWorkspaces([]);
        selectedWorkspaceIdRef.current = null;
        setSelectedWorkspaceId(null);
      }
      throw normalizedError;
    } finally {
      if (requestId === refreshRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, [token, user?.id]);

  useEffect(() => {
    // A refreshed token of the same person does not change their workspaces. Loading them again would unmount the page.
    if (token && user?.id && loadedUserIdRef.current === user.id) return;
    void refreshWorkspaces().catch(() => undefined);
  }, [refreshWorkspaces, token, user?.id]);

  const registerWorkspaceChangeGuard = useCallback((guard: () => Promise<boolean>) => {
    workspaceChangeGuard.current = guard;
    return () => {
      if (workspaceChangeGuard.current === guard) workspaceChangeGuard.current = null;
    };
  }, []);

  const selectWorkspace = useCallback((workspaceId: string) => {
    const nextWorkspaceId = workspaceId.trim();
    if (!nextWorkspaceId || nextWorkspaceId === selectedWorkspaceIdRef.current) {
      return;
    }

    if (workspaces.length > 0 && !workspaces.some((workspace) => workspace.id === nextWorkspaceId)) {
      return;
    }

    const select = () => {
      if (currentUserId.current !== user?.id) return;
      selectedWorkspaceIdRef.current = nextWorkspaceId;
      setSelectedWorkspaceId(nextWorkspaceId);
      storeWorkspaceId(user?.id, nextWorkspaceId);
    };
    const guard = workspaceChangeGuard.current;
    if (guard) void guard().then((allowed) => { if (allowed) select(); });
    else select();
  }, [user?.id, workspaces]);

  const createWorkspace = useCallback(async (name: string) => {
    if (!token || !user?.id) throw new Error('Sign in before creating a workspace');
    const guard = workspaceChangeGuard.current;
    if (guard && !await guard()) return;
    if (currentUserId.current !== user.id) return;

    if (creationIntent.current?.name !== name || creationIntent.current.userId !== user.id) {
      creationIntent.current = { userId: user.id, name, key: crypto.randomUUID() };
    }
    const intent = creationIntent.current;
    const workspace = await workspaceApi.create(token, name, intent.key);
    if (currentUserId.current !== intent.userId) return;
    if (creationIntent.current === intent) creationIntent.current = null;

    loadedUserIdRef.current = user.id;
    setWorkspaces((current) => [...current.filter(({ id }) => id !== workspace.id), workspace]);
    selectedWorkspaceIdRef.current = workspace.id;
    setSelectedWorkspaceId(workspace.id);
    storeWorkspaceId(user.id, workspace.id);
    void refreshWorkspaces().catch(() => undefined);
  }, [refreshWorkspaces, token, user?.id]);

  const selectedWorkspace = useMemo(
    () => workspaces.find((workspace) => workspace.id === selectedWorkspaceId) || null,
    [selectedWorkspaceId, workspaces],
  );

  const value = useMemo<WorkspaceContextValue>(() => ({
    workspaces,
    selectedWorkspace,
    selectedWorkspaceId,
    loading,
    error,
    canWrite: selectedWorkspace?.canWrite === true,
    createWorkspace,
    selectWorkspace,
    refreshWorkspaces,
    registerWorkspaceChangeGuard,
  }), [createWorkspace, error, loading, refreshWorkspaces, registerWorkspaceChangeGuard, selectWorkspace, selectedWorkspace, selectedWorkspaceId, workspaces]);

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error('useWorkspace must be used within WorkspaceProvider');
  }
  return context;
}
