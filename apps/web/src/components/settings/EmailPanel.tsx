import { useState, type FormEvent } from 'react';
import type { SettingsFeedback } from '../../hooks/useSettingsFeedback';
import { authApi, settingsApi } from '../../lib/api';
import { trackEvent } from '../../lib/telemetry';
import type { SettingsProfile } from '../../lib/types';
import { EMAIL_NOT_CONFIGURED_MESSAGE } from './settingsOptions';

export function EmailPanel({ feedback: { run, showMessage }, profile, token }: {
  feedback: SettingsFeedback;
  profile: SettingsProfile;
  token: string;
}) {
  const [newEmail, setNewEmail] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  async function handleResendVerification() {
    await run({
      area: 'settings_resend_verification',
      fallbackMessage: 'Failed to send verification email',
      setBusy: setIsSaving,
      action: async () => {
        await authApi.resendVerificationEmail(token);
        trackEvent('settings_email_verification_resent');
        showMessage('Verification email sent.');
      },
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = newEmail.trim();
    if (!email) return;

    await run({
      area: 'settings_email_update',
      fallbackMessage: 'Failed to request email update',
      setBusy: setIsSaving,
      action: async () => {
        await settingsApi.requestEmailUpdate(token, email);
        trackEvent('settings_email_update_requested');
        showMessage('Check your new inbox for a verification link.');
        setNewEmail('');
      },
    });
  }

  return (
    <article className="panel-card">
      <h3>Email</h3>
      <div className="settings-form">
        <div>
          <strong>Current email</strong>
          <p>{profile.email || 'No email yet'}</p>
        </div>
        <div>
          <strong>Email verification</strong>
          <p className="muted-text">{profile.emailVerified ? 'Your account email is verified.' : 'Verify your email to improve deliverability and recovery.'}</p>
          {!profile.emailVerified ? (
            <button className="secondary-button" disabled={isSaving || !profile.emailDeliveryConfigured} onClick={() => void handleResendVerification()} type="button">
              {isSaving ? 'Sending...' : 'Resend verification email'}
            </button>
          ) : null}
        </div>
        <form className="settings-form" onSubmit={handleSubmit}>
          <label>
            New email address
            <input disabled={!profile.emailDeliveryConfigured} required type="email" value={newEmail} onChange={(event) => setNewEmail(event.target.value)} />
          </label>
          <button className="secondary-button" disabled={isSaving || !profile.emailDeliveryConfigured} type="submit">
            Request email update
          </button>
        </form>
        {!profile.emailDeliveryConfigured ? <p className="muted-text">{EMAIL_NOT_CONFIGURED_MESSAGE}</p> : null}
      </div>
    </article>
  );
}
