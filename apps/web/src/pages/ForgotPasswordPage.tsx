import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { authApi } from '../lib/api';
import { captureFrontendException } from '../lib/telemetry';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setMessage(null);

    try {
      const response = await authApi.requestPasswordReset(email);
      setMessage(response.message);
    } catch (submitError) {
      captureFrontendException(submitError, { area: 'auth_forgot_password' });
      setError(submitError instanceof Error ? submitError.message : 'Unable to request password reset');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={handleSubmit}>
        <span className="eyebrow">Account recovery</span>
        <h1>Reset your password</h1>
        <label>
          Email
          <input autoComplete="email" onChange={(event) => setEmail(event.target.value)} required type="email" value={email} />
        </label>
        {message ? <p role="status">{message}</p> : null}
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        <button className="primary-button" disabled={submitting} type="submit">
          {submitting ? 'Sending...' : 'Send reset link'}
        </button>
        <p>
          <Link to="/login">Back to sign in</Link>
        </p>
      </form>
    </div>
  );
}
