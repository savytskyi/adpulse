import { useEffect, useState, type FormEvent } from 'react';
import type { SettingsFeedback } from '../../hooks/useSettingsFeedback';
import { workspaceApi } from '../../lib/api';
import { trackEvent } from '../../lib/telemetry';
import type { WorkspaceSummary } from '../../lib/types';

export function WorkspaceDetailsPanel({ feedback: { run, showError, showMessage }, refreshWorkspaces, token, workspace }: {
  feedback: SettingsFeedback;
  refreshWorkspaces: (workspaceId: string) => Promise<unknown>;
  token: string;
  workspace: WorkspaceSummary;
}) {
  const [name, setName] = useState(workspace.name);
  const [domain, setDomain] = useState(workspace.domainRatingTarget || '');
  const [isSaving, setIsSaving] = useState(false);

  // The API may store another spelling of what was typed.
  useEffect(() => {
    setName(workspace.name);
    setDomain(workspace.domainRatingTarget || '');
  }, [workspace.domainRatingTarget, workspace.name]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextName = name.trim();
    const nextDomain = domain.trim() || null;
    if (!nextName) {
      showError('Workspace name is required');
      return;
    }

    await run({
      area: 'settings_workspace_settings',
      fallbackMessage: 'Unable to save workspace settings',
      setBusy: setIsSaving,
      action: async () => {
        const saved = await workspaceApi.updateSettings(token, { name: nextName, domainRatingTarget: nextDomain });
        trackEvent('workspace_settings_saved', { domainConfigured: Boolean(nextDomain), nameChanged: nextName !== workspace.name });
        showMessage(saved.domainRatingUnavailable
          ? 'Workspace settings saved. Ahrefs did not return a Domain Rating for this domain, so AdPulse asks again every day.'
          : 'Workspace settings saved.');
        try {
          await refreshWorkspaces(workspace.id);
        } catch {
          showMessage('Workspace settings saved. Use Retry workspace list in the account menu to refresh the workspace name.');
        }
      },
    });
  }

  return (
    <section className="panel-card">
      <div className="section-header">
        <div>
          <h3>Workspace details</h3>
          <p className="muted-text">Rename this workspace and track one Ahrefs Domain Rating on the Business report.</p>
        </div>
      </div>
      {workspace.role !== 'OWNER' ? (
        <p className="muted-text">Only the workspace owner can change workspace details.</p>
      ) : (
        <form className="settings-form" onSubmit={handleSubmit}>
          <label>
            Workspace name
            <input
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
              required
              value={name}
            />
          </label>
          <label>
            Business domain
            <input
              onChange={(event) => setDomain(event.target.value)}
              placeholder="example.com"
              value={domain}
            />
          </label>
          <button className="secondary-button" disabled={isSaving || !name.trim()} type="submit">
            {isSaving ? 'Saving...' : 'Save workspace'}
          </button>
        </form>
      )}
    </section>
  );
}
