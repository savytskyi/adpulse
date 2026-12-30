import { FormEvent, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { SourceNotice } from '../components/SourceNotice';
import { SocialAuthButtons, type SocialAuthCredentials } from '../components/SocialAuthButtons';
import { useEmailAuth } from '../lib/useEmailAuth';
import { useAuth } from '../context/AuthContext';
import { memberRoute } from '../lib/browserRoutes';
import type { SocialAuthProvider } from '../lib/types';
import { captureFrontendException } from '../lib/telemetry';

const DEFAULT_POST_LOGIN_PATH = '/app/insights';

export function resolvePostLoginPath(from: unknown): string {
  if (typeof from !== 'string') {
    return DEFAULT_POST_LOGIN_PATH;
  }

  const path = from.trim();
  if (
    path === '/app' ||
    path.startsWith('/app/') ||
    path.startsWith('/app?') ||
    path.startsWith('/app#') ||
    (/^\/[a-z]/i.test(path) && memberRoute(path.split(/[?#]/, 1)[0]) !== null)
  ) {
    return path;
  }

  return DEFAULT_POST_LOGIN_PATH;
}

export function LoginPage() {
  const { loading, loadingMessage, login, socialLogin, token } = useAuth();
  const emailAuth = useEmailAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [socialSubmitting, setSocialSubmitting] = useState<SocialAuthProvider | null>(null);
  const postAuthFrom = (location.state as { from?: unknown } | null)?.from;

  async function completeLogin(credentials: SocialAuthCredentials) {
    if (submitting || socialSubmitting) {
      return;
    }

    setSocialSubmitting(credentials.provider);
    setError(null);

    try {
      await socialLogin(credentials.provider, credentials.authToken, credentials.name);
      navigate(resolvePostLoginPath(postAuthFrom), { replace: true });
    } catch (submitError) {
      captureFrontendException(submitError, { area: 'auth_login' });
      setError(submitError instanceof Error ? submitError.message : 'Login failed');
    } finally {
      setSocialSubmitting(null);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || socialSubmitting) {
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      await login(email, password);
      navigate(resolvePostLoginPath(postAuthFrom), { replace: true });
    } catch (submitError) {
      captureFrontendException(submitError, { area: 'auth_login' });
      setError(submitError instanceof Error ? submitError.message : 'Login failed');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return <div className="loading-screen">{loadingMessage}</div>;
  }

  if (token) {
    return <Navigate to={resolvePostLoginPath(postAuthFrom)} replace />;
  }

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={handleSubmit}>
        <span className="eyebrow">Daily ads reporting</span>
        <h1>Sign in to AdPulse</h1>
        <label>
          Email
          <input autoComplete="username" onChange={(event) => setEmail(event.target.value)} required type="email" value={email} />
        </label>
        <label>
          Password
          <input autoComplete="current-password" onChange={(event) => setPassword(event.target.value)} required type="password" value={password} />
        </label>
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        <button className="primary-button" disabled={submitting || Boolean(socialSubmitting)} type="submit">
          {submitting ? 'Signing in...' : 'Sign in'}
        </button>
        <SocialAuthButtons
          action="signin"
          disabled={submitting || Boolean(socialSubmitting)}
          onAuthenticate={completeLogin}
          onError={(providerError) => {
            captureFrontendException(providerError, { area: 'auth_login_provider' });
            setError(providerError.message);
          }}
          pendingProvider={socialSubmitting}
        />
        {emailAuth ? (
          <>
            <p><Link to="/forgot-password">Forgot password?</Link></p>
            <p>New here? <Link state={{ from: postAuthFrom }} to="/register">Create an account</Link></p>
          </>
        ) : <p>Contact your AdPulse operator for account access.</p>}
        <SourceNotice />
      </form>
    </div>
  );
}
