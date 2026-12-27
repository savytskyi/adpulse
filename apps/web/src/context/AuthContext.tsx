import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { THEME_STORAGE_KEY } from '../lib/theme';
import { authApi, registerApiTokenRefresh } from '../lib/api';
import { refreshAcrossTabs } from '../lib/sessionRefresh';
import type { AttributionData, AuthResponse, FrontendUser, SocialAuthProvider } from '../lib/types';
import { getStoredAttributionContext } from '../lib/attribution';
import { clearTelemetryUser, identifyUserInTelemetry, trackEvent } from '../lib/telemetry';

interface AuthContextValue {
  token: string | null;
  user: FrontendUser | null;
  loading: boolean;
  loadingMessage: string;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  socialLogin: (provider: SocialAuthProvider, authToken: string, name?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const DEFAULT_LOADING_MESSAGE = 'Loading workspace...';
const RECONNECTING_MESSAGE = 'Reconnecting to server...';
const BOOTSTRAP_RETRY_DELAY_MS = 1000;
const BOOTSTRAP_RETRY_LIMIT = 5;
const APP_STORAGE_KEY_PREFIX = 'ad-pulse-';

const AuthContext = createContext<AuthContextValue | null>(null);

function getErrorStatus(error: unknown) {
  const status = error && typeof error === 'object' ? Reflect.get(error, 'status') : null;
  return typeof status === 'number' ? status : null;
}

function isUnauthorizedError(error: unknown) {
  const status = getErrorStatus(error);
  return status === 401 || status === 403;
}

function isRetryableBootstrapError(error: unknown) {
  const status = getErrorStatus(error);
  return status === null || status >= 500;
}

/** Belongs to the browser, not to the account. */
const KEPT_AFTER_SIGN_OUT = new Set([THEME_STORAGE_KEY]);

function clearAppStorage(storage: Storage) {
  const keysToRemove = new Set<string>();

  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key?.startsWith(APP_STORAGE_KEY_PREFIX)) {
      keysToRemove.add(key);
    }
  }

  Object.keys(storage).forEach((key) => {
    if (key.startsWith(APP_STORAGE_KEY_PREFIX)) {
      keysToRemove.add(key);
    }
  });

  keysToRemove.forEach((key) => {
    if (KEPT_AFTER_SIGN_OUT.has(key)) return;
    storage.removeItem(key);
  });
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<FrontendUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMessage, setLoadingMessage] = useState(DEFAULT_LOADING_MESSAGE);
  const refreshPromiseRef = useRef<Promise<string | null> | null>(null);
  const hasBootstrappedSessionRef = useRef(false);
  const hasLoadedUserRef = useRef(false);

  useEffect(() => {
    hasLoadedUserRef.current = user !== null;
  }, [user]);

  const clearAuthState = useCallback(() => {
    setToken(null);
    setUser(null);
    setLoadingMessage(DEFAULT_LOADING_MESSAGE);
    clearTelemetryUser();
  }, []);

  const clearSession = useCallback(() => {
    clearAppStorage(window.localStorage);
    clearAppStorage(window.sessionStorage);
    clearAuthState();
  }, [clearAuthState]);

  const applySession = useCallback((accessToken: string) => {
    setToken(accessToken);
  }, []);

  const loadProfile = useCallback(async (accessToken: string) => {
    const profile = await authApi.getProfile(accessToken);
    setUser(profile);
    identifyUserInTelemetry(profile);
    return profile;
  }, []);

  const applyAuthResponse = useCallback((response: AuthResponse, attribution: AttributionData | null, eventName: 'auth_login' | 'auth_register', properties: Record<string, unknown>) => {
    applySession(response.access);
    setUser(response.user);
    setLoading(false);
    setLoadingMessage(DEFAULT_LOADING_MESSAGE);
    identifyUserInTelemetry(response.user);
    trackEvent(eventName, properties);
  }, [applySession]);

  const refreshSession = useCallback(async (): Promise<string | null> => {
    if (refreshPromiseRef.current) {
      return refreshPromiseRef.current;
    }

    refreshPromiseRef.current = (async () => {
      try {
        const tokens = await refreshAcrossTabs(() => authApi.refresh());
        if (!tokens) {
          clearAuthState();
          return null;
        }

        applySession(tokens.access);
        return tokens.access;
      } catch (error) {
        // A network failure or a busy server says nothing about the session, so an open app keeps it.
        if (isUnauthorizedError(error) || !hasLoadedUserRef.current) {
          clearAuthState();
        }
        return null;
      } finally {
        refreshPromiseRef.current = null;
      }
    })();

    return refreshPromiseRef.current;
  }, [applySession, clearAuthState]);

  useEffect(() => {
    registerApiTokenRefresh(async (failedToken) => {
      const currentToken = token;
      if (currentToken && currentToken !== failedToken) {
        return currentToken;
      }

      return refreshSession();
    });

    return () => {
      registerApiTokenRefresh(null);
    };
  }, [refreshSession, token]);

  useEffect(() => {
    let cancelled = false;

    if (token) {
      return () => {
        cancelled = true;
      };
    }

    const finishBootstrap = (nextToken: string | null) => {
      if (!cancelled && !nextToken) {
        setLoading(false);
      }
    };

    if (hasBootstrappedSessionRef.current) {
      if (refreshPromiseRef.current) {
        void refreshPromiseRef.current.then(finishBootstrap);
      } else {
        setLoading(false);
      }

      return () => {
        cancelled = true;
      };
    }

    hasBootstrappedSessionRef.current = true;
    setLoading(true);
    setLoadingMessage(DEFAULT_LOADING_MESSAGE);

    void (async () => {
      const nextToken = await refreshSession();
      finishBootstrap(nextToken);
    })();

    return () => {
      cancelled = true;
    };
  }, [refreshSession, token]);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | null = null;

    if (!token) {
      setUser(null);
      clearTelemetryUser();
      setLoadingMessage(DEFAULT_LOADING_MESSAGE);
      if (hasBootstrappedSessionRef.current && !refreshPromiseRef.current) {
        setLoading(false);
      }
      return () => {
        if (retryTimer !== null) {
          window.clearTimeout(retryTimer);
        }
      };
    }

    const bootstrapSession = async (attempt: number, accessToken: string) => {
      // A refreshed token of a signed-in person is checked in the background. The loading screen would unmount the
      // page and drop unsaved input.
      setLoading(!hasLoadedUserRef.current);
      setLoadingMessage(attempt === 0 ? DEFAULT_LOADING_MESSAGE : RECONNECTING_MESSAGE);

      try {
        await loadProfile(accessToken);

        if (cancelled) {
          return;
        }

        setLoadingMessage(DEFAULT_LOADING_MESSAGE);
        setLoading(false);
      } catch (error) {
        if (cancelled) {
          return;
        }

        if (isUnauthorizedError(error)) {
          const nextToken = await refreshSession();

          if (cancelled) {
            return;
          }

          if (!nextToken) {
            setLoading(false);
          }
          return;
        }

        if (isRetryableBootstrapError(error) && attempt < BOOTSTRAP_RETRY_LIMIT) {
          setLoadingMessage(RECONNECTING_MESSAGE);
          retryTimer = window.setTimeout(() => {
            void bootstrapSession(attempt + 1, accessToken);
          }, BOOTSTRAP_RETRY_DELAY_MS);
          return;
        }

        setLoadingMessage(DEFAULT_LOADING_MESSAGE);
        setLoading(false);
      }
    };

    void bootstrapSession(0, token);

    return () => {
      cancelled = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
    };
  }, [loadProfile, refreshSession, token]);

  const value = useMemo<AuthContextValue>(
    () => ({
      token,
      user,
      loading,
      loadingMessage,
      async login(email, password) {
        const attributionContext = getStoredAttributionContext();
        const attribution = attributionContext?.firstTouch || null;
        const response = await authApi.login(email, password, attribution, attributionContext);
        applyAuthResponse(response, attribution, 'auth_login', { method: 'password' });
      },
      async register(name, email, password) {
        const attributionContext = getStoredAttributionContext();
        const attribution = attributionContext?.firstTouch || null;
        const response = await authApi.registerWithAttribution(name, email, password, attribution, attributionContext);
        applyAuthResponse(response, attribution, 'auth_register', {
          method: 'password',
          source: attribution?.source,
          medium: attribution?.medium,
          campaign: attribution?.campaign,
        });
      },
      async socialLogin(provider, authToken, name) {
        const attributionContext = getStoredAttributionContext();
        const attribution = attributionContext?.firstTouch || null;
        const response = await authApi.socialLogin(provider, authToken, name, attribution, attributionContext);
        const eventName = response.isNewUser ? 'auth_register' : 'auth_login';
        applyAuthResponse(response, attribution, eventName, {
          method: provider,
          source: attribution?.source,
          medium: attribution?.medium,
          campaign: attribution?.campaign,
        });
      },
      async logout() {
        try {
          await authApi.logout(token);
        } catch {
          // Clear local state even if the logout request fails.
        } finally {
          clearSession();
        }
      },
      async refreshProfile() {
        const activeToken = token;

        if (!activeToken) {
          return;
        }

        try {
          await loadProfile(activeToken);
        } catch (error) {
          if (!isUnauthorizedError(error)) {
            throw error;
          }

          const nextToken = await refreshSession();

          if (!nextToken) {
            return;
          }

          await loadProfile(nextToken);
        }
      },
    }),
    [applyAuthResponse, clearSession, loadProfile, loading, loadingMessage, refreshSession, token, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}
