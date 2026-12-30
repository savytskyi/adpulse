import { useState, type FormEvent } from 'react';
import type { SettingsFeedback } from '../../hooks/useSettingsFeedback';
import { settingsApi } from '../../lib/api';
import { trackEvent } from '../../lib/telemetry';
import type { AccessRevocation } from '../../lib/types';
import { AccessRevocationNotice, findOpenAccess } from './AccessRevocationNotice';
import { ProtectedForm } from '../ProtectedForm';

const DELETE_ACCOUNT_CONFIRMATION = 'DELETE';

export function DeleteAccountPanel({ feedback: { run, showError }, logout, onDeletedWithOpenAccess, openAccess, token }: {
  feedback: SettingsFeedback;
  logout: () => unknown;
  /** Signing out leaves this page, so the person reads first which providers still grant access. */
  onDeletedWithOpenAccess: (openAccess: AccessRevocation[]) => void;
  openAccess: AccessRevocation[] | null;
  token: string;
}) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const isConfirmed = confirmation.trim() === DELETE_ACCOUNT_CONFIRMATION;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isConfirmed) {
      showError('Type DELETE to confirm account deletion');
      return;
    }

    await run({
      area: 'settings_delete_account',
      fallbackMessage: 'Failed to delete account',
      setBusy: setIsDeleting,
      action: async () => {
        const response = await settingsApi.deleteAccount(token, password || undefined);
        trackEvent('settings_account_deleted');
        const stillOpen = findOpenAccess(response?.revocations);
        if (stillOpen.length) onDeletedWithOpenAccess(stillOpen);
        else await logout();
      },
    });
  }

  return (
    <section className="panel-card">
      <h3>Danger zone</h3>
      {openAccess ? (
        <>
          <p>Your account was deleted.</p>
          <AccessRevocationNotice revocations={openAccess} />
          <button className="secondary-button" onClick={() => void logout()} type="button">Finish</button>
        </>
      ) : (
      <ProtectedForm form="delete_account">
        <form className="settings-form" onSubmit={handleSubmit}>
          <p className="muted-text">
            Delete your account, every workspace that you own and all their data, for all members. Workspaces of other people stay.
            This cannot be undone.
          </p>
          <label>
            Type DELETE to confirm
            <input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
          </label>
          <label>
            Confirm with password if required
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          <button className="secondary-button" disabled={isDeleting || !isConfirmed} type="submit">
            {isDeleting ? 'Deleting...' : 'Delete account'}
          </button>
        </form>
      </ProtectedForm>
      )}
    </section>
  );
}
