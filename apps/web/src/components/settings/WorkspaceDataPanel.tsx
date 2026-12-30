import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { workspaceApi } from '../../lib/api';
import { captureFrontendException, trackEvent } from '../../lib/telemetry';
import type { AccessRevocation, ProviderDataSummary, WorkspaceSummary } from '../../lib/types';
import { AccessRevocationNotice, findOpenAccess } from './AccessRevocationNotice';
import { ProtectedForm } from '../ProtectedForm';

const formatDate = (value: string) => new Date(value).toLocaleDateString('en-IE', { dateStyle: 'medium' });

function describe({ connected, deletion, policy, provider, rows }: ProviderDataSummary) {
  if (deletion?.onHold) return 'Deletion is on hold';
  if (deletion) {
    const start = new Date(deletion.startsAt).getTime() <= Date.now() ? 'Deletion is running' : `Deletion starts on ${formatDate(deletion.startsAt)}`;
    return deletion.dueAt ? `${start} and ends by ${formatDate(deletion.dueAt)}` : start;
  }
  if (provider === 'telegram' && connected && rows === 0) return 'Configured, no activity collected yet';
  const limit = policy.maxAgeDays ? `. The provider allows storage for ${policy.maxAgeDays} days` : '';
  return `${connected ? 'Connected' : 'Disconnected, data kept'}${limit}`;
}

/** Disconnecting, deleting imported data and deleting the workspace are three separate steps for the owner. */
export function WorkspaceDataPanel({ onDeleted, token, workspace }: {
  onDeleted: () => Promise<void>;
  token: string;
  workspace: WorkspaceSummary;
}) {
  const [providers, setProviders] = useState<ProviderDataSummary[] | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openAccess, setOpenAccess] = useState<AccessRevocation[]>([]);
  const currentWorkspaceId = useRef(workspace.id);
  currentWorkspaceId.current = workspace.id;

  const load = useCallback(async () => {
    try {
      const next = await workspaceApi.listProviderData(token, workspace.id);
      if (currentWorkspaceId.current === workspace.id) setProviders(next);
    } catch (loadError) {
      if (currentWorkspaceId.current === workspace.id) setError(loadError instanceof Error ? loadError.message : 'Unable to load the stored data');
    }
  }, [token, workspace.id]);

  useEffect(() => {
    setProviders(null);
    setConfirming(null);
    setName('');
    setPassword('');
    setError(null);
    void load();
  }, [load]);

  async function run(area: string, fallback: string, action: () => Promise<void>) {
    setSaving(true);
    setError(null);
    try {
      await action();
    } catch (actionError) {
      captureFrontendException(actionError, { area });
      setError(actionError instanceof Error ? actionError.message : fallback);
    } finally {
      setSaving(false);
    }
  }

  const deleteProviderData = (provider: string) => run('settings_delete_provider_data', 'Failed to delete the data', async () => {
    await workspaceApi.deleteProviderData(token, workspace.id, provider);
    setConfirming(null);
    await load();
  });

  const deleteWorkspace = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run('settings_delete_workspace', 'Failed to delete the workspace', async () => {
      const { revocations } = await workspaceApi.deleteWorkspace(token, workspace.id, { name: name.trim(), password: password || undefined });
      trackEvent('settings_workspace_deleted');
      setOpenAccess(findOpenAccess(revocations));
      await onDeleted();
    });
  };

  return (
    <section className="panel-card">
      <h3>Stored data</h3>
      <p className="muted-text">
        Disconnecting an integration removes its access keys at once. Data that was already imported stays for your reports, unless the
        provider requires its deletion. You can delete it here.
      </p>
      {error ? <p className="error-text" role="alert">{error}</p> : null}
      {openAccess.length ? <AccessRevocationNotice revocations={openAccess} /> : null}
      {providers?.length === 0 ? <p className="muted-text">This workspace has no data from integrations.</p> : null}
      <div className="checkbox-list compact-list">
        {(providers || []).map((entry) => (
          <div className="connection-row" key={entry.provider}>
            <span>
              <strong>{entry.label}</strong>
              <br />
              <span className="muted-text">{describe(entry)}</span>
            </span>
            {confirming === entry.provider ? (
              <span className="button-row">
                <span className="muted-text">
                  Reports that contain this data are deleted too.{entry.holdsFinancialRecords ? ' This includes payment records. Export them first if your books need them.' : ''}
                </span>
                <button className="secondary-button" disabled={saving} onClick={() => void deleteProviderData(entry.provider)} type="button">Delete permanently</button>
                <button className="secondary-button" onClick={() => setConfirming(null)} type="button">Keep data</button>
              </span>
            ) : (
              <button
                aria-label={`Delete ${entry.label} data`}
                className="secondary-button"
                disabled={saving || entry.connected || Boolean(entry.deletion && !entry.deletion.onHold && new Date(entry.deletion.startsAt).getTime() <= Date.now())}
                onClick={() => setConfirming(entry.provider)}
                title={entry.connected ? 'Disconnect the integration first' : undefined}
                type="button"
              >
                Delete data
              </button>
            )}
          </div>
        ))}
      </div>

      <h4>Delete this workspace</h4>
      <ProtectedForm form="delete_workspace">
        <form className="settings-form" onSubmit={deleteWorkspace}>
          <p className="muted-text">
            This removes every connection, report and record of {workspace.name}, for all members. It cannot be undone. Your account and your
            other workspaces stay.
          </p>
          <label>
            Type the workspace name to confirm
            <input autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <label>
            Password for workspace deletion, if you have one
            <input autoComplete="current-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          <button className="secondary-button" disabled={saving || name.trim() !== workspace.name.trim()} type="submit">Delete workspace</button>
        </form>
      </ProtectedForm>
    </section>
  );
}
