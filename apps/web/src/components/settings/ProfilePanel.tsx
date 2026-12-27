import { useState, type FormEvent } from 'react';
import type { SettingsFeedback } from '../../hooks/useSettingsFeedback';
import { settingsApi } from '../../lib/api';
import { trackEvent } from '../../lib/telemetry';
import type { SettingsProfile } from '../../lib/types';
import { currencies, withCurrent } from './settingsOptions';

export function ProfilePanel({ feedback: { isActive, run, showMessage }, onChange, onSaved, profile, readOnly, reportTimezone, token, workspaceId }: {
  feedback: SettingsFeedback;
  onChange: (profile: SettingsProfile) => void;
  /** Reloads what the API stored. */
  onSaved: (options: { isActive: boolean }) => Promise<void>;
  profile: SettingsProfile;
  readOnly: boolean;
  reportTimezone: string | null;
  token: string;
  workspaceId: string;
}) {
  const [isSaving, setIsSaving] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run({
      area: 'settings_profile',
      fallbackMessage: 'Failed to update profile',
      setBusy: setIsSaving,
      action: async () => {
        await settingsApi.updateProfile(token, {
          name: profile.name,
          bio: profile.bio || '',
          birthdate: profile.birthdate || null,
          ...(!readOnly ? { preferredCurrency: profile.preferredCurrency } : {}),
        }, workspaceId);
        trackEvent('settings_profile_saved');
        showMessage('Profile updated.');
        await onSaved({ isActive: isActive() });
      },
    });
  }

  return (
    <article className="panel-card">
      <h3>Profile</h3>
      <form className="settings-form" onSubmit={handleSubmit}>
        <label>
          Name
          <input value={profile.name} onChange={(event) => onChange({ ...profile, name: event.target.value })} />
        </label>
        <label>
          Bio
          <input value={profile.bio || ''} onChange={(event) => onChange({ ...profile, bio: event.target.value })} />
        </label>
        <label>
          Birthdate
          <input type="date" value={profile.birthdate || ''} onChange={(event) => onChange({ ...profile, birthdate: event.target.value || null })} />
        </label>
        <label>
          Preferred currency
          <select disabled={readOnly} value={profile.preferredCurrency} onChange={(event) => onChange({ ...profile, preferredCurrency: event.target.value })}>
            {withCurrent(currencies, profile.preferredCurrency).map((currency) => (
              <option key={currency} value={currency}>
                {currency}
              </option>
            ))}
          </select>
        </label>
        {readOnly ? <p className="muted-text">Only the workspace owner can change the workspace currency.</p> : null}
        {reportTimezone ? <p className="muted-text">Report timezone: {reportTimezone}</p> : null}
        <button className="primary-button" disabled={isSaving} type="submit">
          {isSaving ? 'Saving...' : 'Save profile'}
        </button>
      </form>
    </article>
  );
}
