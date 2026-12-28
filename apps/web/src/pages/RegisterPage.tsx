import { FormEvent, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { SocialAuthButtons, type SocialAuthCredentials } from '../components/SocialAuthButtons';
import { useAuth } from '../context/AuthContext';
import type { SocialAuthProvider } from '../lib/types';
import { captureFrontendException } from '../lib/telemetry';
import { resolvePostLoginPath } from './LoginPage';

export function RegisterPage() {
  const { loading, loadingMessage, register, socialLogin, token } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [socialSubmitting, setSocialSubmitting] = useState<SocialAuthProvider | null>(null);
  const postAuthFrom = (location.state as { from?: unknown } | null)?.from;

  async function completeSocialRegistration(credentials: SocialAuthCredentials) {
    if (submitting || socialSubmitting) {
      return;
    }

    setSocialSubmitting(credentials.provider);
    setError(null);

    try {
      await socialLogin(credentials.provider, credentials.authToken, credentials.name);
      navigate(resolvePostLoginPath(postAuthFrom), { replace: true });
    } catch (submitError) {
      captureFrontendException(submitError, { area: 'auth_register' });
      setError(submitError instanceof Error ? submitError.message : 'Registration failed');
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
      await register(name, email, password);
      navigate(resolvePostLoginPath(postAuthFrom), { replace: true });
    } catch (submitError) {
      captureFrontendException(submitError, { area: 'auth_register' });
      setError(submitError instanceof Error ? submitError.message : 'Registration failed');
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
        <span className="eyebrow">Cross-platform reporting</span>
        <h1>Create your AdPulse workspace</h1>
        <label>
          Name
          <input autoComplete="name" onChange={(event) => setName(event.target.value)} required value={name} />
        </label>
        <label>
          Email
          <input autoComplete="username" onChange={(event) => setEmail(event.target.value)} required type="email" value={email} />
        </label>
        <label>
          Password
          <input autoComplete="new-password" onChange={(event) => setPassword(event.target.value)} required type="password" value={password} />
        </label>
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        <button className="primary-button" disabled={submitting || Boolean(socialSubmitting)} type="submit">
          {submitting ? 'Creating account...' : 'Create account'}
        </button>
        <SocialAuthButtons
          action="signup"
          disabled={submitting || Boolean(socialSubmitting)}
          onAuthenticate={completeSocialRegistration}
          onError={(providerError) => {
            captureFrontendException(providerError, { area: 'auth_register_provider' });
            setError(providerError.message);
          }}
          pendingProvider={socialSubmitting}
        />
        <p>
          Already have an account? <Link state={{ from: postAuthFrom }} to="/login">Sign in</Link>
        </p>
      </form>
    </div>
  );
}
