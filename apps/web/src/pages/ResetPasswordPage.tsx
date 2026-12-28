import { FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { authApi } from '../lib/api';
import { captureFrontendException } from '../lib/telemetry';

export function ResetPasswordPage() {
  const { token, uidb64 } = useParams();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!uidb64 || !token) {
      setError('Invalid reset link');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    setSubmitting(true);
    setError(null);
    setMessage(null);

    try {
      const response = await authApi.confirmPasswordReset(uidb64, token, password);
      setMessage(response.message);
    } catch (submitError) {
      captureFrontendException(submitError, { area: 'auth_reset_password' });
      setError(submitError instanceof Error ? submitError.message : 'Unable to reset password');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={handleSubmit}>
        <span className="eyebrow">Account recovery</span>
        <h1>Choose a new password</h1>
        <label>
          New password
          <input autoComplete="new-password" onChange={(event) => setPassword(event.target.value)} required type="password" value={password} />
        </label>
        <label>
          Confirm password
          <input autoComplete="new-password" onChange={(event) => setConfirmPassword(event.target.value)} required type="password" value={confirmPassword} />
        </label>
        {message ? <p role="status">{message}</p> : null}
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        <button className="primary-button" disabled={submitting} type="submit">
          {submitting ? 'Saving...' : 'Reset password'}
        </button>
        <p>
          <Link to="/login">Back to sign in</Link>
        </p>
      </form>
    </div>
  );
}
