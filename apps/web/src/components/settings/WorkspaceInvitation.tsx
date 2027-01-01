import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useWorkspace } from '../../context/WorkspaceContext';
import { workspaceApi } from '../../lib/api';
import { captureFrontendException } from '../../lib/telemetry';
import { moveWorkspaceInvitation, removeWorkspaceInvitation } from '../../lib/workspaceInvitationLink';
import type { WorkspaceInvitationPreview } from '../../lib/types';

export const INVITATION_ACCEPTED_MESSAGE = 'Workspace invitation accepted.';

/** Stands in for the settings while the address holds an invitation, because the guest may have no workspace yet. */
export function WorkspaceInvitation({ inviteToken, onAccepted, token }: {
  inviteToken: string;
  onAccepted: () => void;
  token: string | null;
}) {
  const { refreshWorkspaces } = useWorkspace();
  const location = useLocation();
  const navigate = useNavigate();
  const [preview, setPreview] = useState<WorkspaceInvitationPreview | null>(null);
  const [isAccepted, setIsAccepted] = useState(false);
  const [isAccepting, setIsAccepting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const moved = moveWorkspaceInvitation(location);
    if (moved) void navigate(moved, { replace: true });
  }, [location, navigate]);

  useEffect(() => {
    if (!token) return undefined;

    let isCurrent = true;
    workspaceApi.previewInvitation(token, inviteToken)
      .then((nextPreview) => {
        if (isCurrent) setPreview(nextPreview);
      })
      .catch((previewError) => {
        if (!isCurrent) return;
        captureFrontendException(previewError, { area: 'settings_workspace_invite_preview' });
        setError(previewError instanceof Error ? previewError.message : 'Unable to load workspace invitation');
      });

    return () => {
      isCurrent = false;
    };
  }, [inviteToken, token]);

  async function handleAccept() {
    if (!token) return;

    setIsAccepting(true);
    setError(null);
    try {
      const workspace = await workspaceApi.acceptInvitation(token, inviteToken);
      setIsAccepted(true);
      try {
        await refreshWorkspaces(workspace.id);
      } catch (refreshError) {
        captureFrontendException(refreshError, { area: 'settings_workspace_invite_refresh' });
        setError('Invitation accepted, but workspace access could not be refreshed. Refresh the page to continue.');
        return;
      }

      onAccepted();
      void navigate(removeWorkspaceInvitation(location), { replace: true });
    } catch (acceptError) {
      captureFrontendException(acceptError, { area: 'settings_workspace_invite_accept' });
      setError(acceptError instanceof Error ? acceptError.message : 'Unable to accept workspace invitation');
    } finally {
      setIsAccepting(false);
    }
  }

  return (
    <div className="page-stack settings-page">
      <section className="panel-card">
        <div className="section-header">
          <div>
            <h2>Workspace invitation</h2>
            <p>Accept this invite to get read-only access to the workspace.</p>
          </div>
        </div>
        {isAccepted ? <p>{INVITATION_ACCEPTED_MESSAGE}</p> : null}
        {error ? <p className="error-text">{error}</p> : null}
      </section>
      <section className="panel-card">
        <div className="section-header">
          <div>
            <h3>Workspace invitation</h3>
            <p className="muted-text">
              {isAccepted
                ? 'Invitation accepted.'
                : preview
                  ? `${preview.invitedByName || preview.invitedByEmail || 'A teammate'} invited you to ${preview.workspaceName}.`
                  : 'Loading invitation details...'}
            </p>
          </div>
        </div>
        <button className="primary-button" disabled={!preview || isAccepting || isAccepted} onClick={() => void handleAccept()} type="button">
          {isAccepting ? 'Accepting...' : 'Accept invitation'}
        </button>
      </section>
    </div>
  );
}
