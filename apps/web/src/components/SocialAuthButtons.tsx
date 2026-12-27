import { useEffect, useRef, useState } from 'react';
import type { SocialAuthProvider } from '../lib/types';

export interface SocialAuthCredentials {
  provider: SocialAuthProvider;
  authToken: string;
  name?: string;
}

interface SocialAuthButtonsProps {
  action: 'signin' | 'signup';
  disabled?: boolean;
  pendingProvider?: SocialAuthProvider | null;
  onAuthenticate: (credentials: SocialAuthCredentials) => void;
  onError: (error: Error) => void;
}

const GOOGLE_SCRIPT_ID = 'google-identity-services-sdk';
const GOOGLE_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const APPLE_SCRIPT_ID = 'apple-sign-in-sdk';
const APPLE_SCRIPT_SRC = 'https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js';

const scriptPromises = new Map<string, Promise<void>>();

function loadScript(id: string, src: string) {
  if (typeof document === 'undefined') {
    return Promise.reject(new Error('Browser APIs are unavailable'));
  }

  const existingScript = document.getElementById(id) as HTMLScriptElement | null;
  if (existingScript?.dataset.loaded === 'true') {
    return Promise.resolve();
  }

  const existingPromise = scriptPromises.get(src);
  if (existingPromise) {
    return existingPromise;
  }

  const promise = new Promise<void>((resolve, reject) => {
    const script = existingScript || document.createElement('script');

    script.id = id;
    script.src = src;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      script.dataset.loaded = 'true';
      resolve();
    };
    script.onerror = () => {
      scriptPromises.delete(src);
      script.remove();
      reject(new Error('Unable to load social sign-in provider'));
    };

    if (!existingScript) {
      document.head.appendChild(script);
    }
  });

  scriptPromises.set(src, promise);
  return promise;
}

function readEnvValue(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function getAppleRedirectUri() {
  const configuredRedirectUri = readEnvValue(import.meta.env.VITE_APPLE_REDIRECT_URI);
  if (configuredRedirectUri) {
    return configuredRedirectUri;
  }

  return typeof window !== 'undefined' ? window.location.origin : '';
}

function getAppleName(user: AppleSignInResponse['user']) {
  const firstName = user?.name?.firstName?.trim() || '';
  const lastName = user?.name?.lastName?.trim() || '';
  const fullName = [firstName, lastName].filter(Boolean).join(' ').trim();
  return fullName || undefined;
}

function toError(error: unknown, fallbackMessage: string) {
  return error instanceof Error ? error : new Error(fallbackMessage);
}

export function SocialAuthButtons({ action, disabled = false, pendingProvider = null, onAuthenticate, onError }: SocialAuthButtonsProps) {
  const googleClientId = readEnvValue(import.meta.env.VITE_GOOGLE_CLIENT_ID);
  const appleClientId = readEnvValue(import.meta.env.VITE_APPLE_CLIENT_ID);
  const googleButtonRef = useRef<HTMLDivElement | null>(null);
  const onAuthenticateRef = useRef(onAuthenticate);
  const onErrorRef = useRef(onError);
  const [googleStatus, setGoogleStatus] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>(googleClientId ? 'loading' : 'idle');
  const [appleLoading, setAppleLoading] = useState(false);

  useEffect(() => {
    onAuthenticateRef.current = onAuthenticate;
    onErrorRef.current = onError;
  }, [onAuthenticate, onError]);

  useEffect(() => {
    if (!googleClientId) {
      setGoogleStatus('idle');
      return;
    }

    let cancelled = false;
    setGoogleStatus('loading');

    void loadScript(GOOGLE_SCRIPT_ID, GOOGLE_SCRIPT_SRC)
      .then(() => {
        if (cancelled) {
          return;
        }

        const google = window.google;
        const container = googleButtonRef.current;
        if (!google?.accounts?.id || !container) {
          throw new Error('Google sign-in is unavailable');
        }

        google.accounts.id.initialize({
          client_id: googleClientId,
          callback: (response) => {
            if (!response.credential) {
              onErrorRef.current(new Error('Google sign-in did not return a token'));
              return;
            }

            onAuthenticateRef.current({ provider: 'google', authToken: response.credential });
          },
        });

        container.innerHTML = '';
        google.accounts.id.renderButton(container, {
          size: 'large',
          text: action === 'signup' ? 'signup_with' : 'signin_with',
          theme: 'outline',
          width: Math.max(container.clientWidth || 376, 240),
        });
        setGoogleStatus('ready');
      })
      .catch(() => {
        if (!cancelled) {
          setGoogleStatus('unavailable');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [action, googleClientId]);

  if (!googleClientId && !appleClientId) {
    return null;
  }

  const actionLabel = action === 'signup' ? 'Sign up' : 'Sign in';
  const appleIsPending = appleLoading || pendingProvider === 'apple';
  const googleIsPending = pendingProvider === 'google';

  async function handleAppleSignIn() {
    if (!appleClientId || disabled || appleIsPending) {
      return;
    }

    setAppleLoading(true);
    try {
      await loadScript(APPLE_SCRIPT_ID, APPLE_SCRIPT_SRC);

      if (!window.AppleID?.auth) {
        throw new Error('Apple sign-in is unavailable');
      }

      window.AppleID.auth.init({
        clientId: appleClientId,
        scope: 'name email',
        redirectURI: getAppleRedirectUri(),
        usePopup: true,
      });

      const response = await window.AppleID.auth.signIn();
      const authToken = response.authorization?.id_token;
      if (!authToken) {
        throw new Error('Apple sign-in did not return a token');
      }

      onAuthenticateRef.current({
        provider: 'apple',
        authToken,
        name: getAppleName(response.user),
      });
    } catch (error) {
      onErrorRef.current(toError(error, 'Apple sign-in failed'));
    } finally {
      setAppleLoading(false);
    }
  }

  return (
    <div className="social-auth">
      <div className="auth-divider" aria-hidden="true">
        <span>or</span>
      </div>
      {googleClientId ? (
        <div className={`social-auth__google ${disabled || googleIsPending ? 'is-disabled' : ''}`}>
          <div ref={googleButtonRef} aria-label={`${actionLabel} with Google`} />
          {googleStatus === 'loading' ? (
            <button className="social-auth-button social-auth-button--google" disabled type="button">
              Loading Google...
            </button>
          ) : null}
          {googleStatus === 'unavailable' ? (
            <button className="social-auth-button social-auth-button--google" disabled type="button">
              Google sign-in unavailable
            </button>
          ) : null}
          {googleIsPending ? <span className="social-auth__pending">Connecting Google...</span> : null}
        </div>
      ) : null}
      {appleClientId ? (
        <button
          className="social-auth-button social-auth-button--apple"
          disabled={disabled || appleIsPending}
          onClick={handleAppleSignIn}
          type="button"
        >
          {appleIsPending ? 'Connecting Apple...' : `${actionLabel} with Apple`}
        </button>
      ) : null}
    </div>
  );
}
