import { useState, type FormEvent } from 'react';
import type { SettingsFeedback } from '../../hooks/useSettingsFeedback';
import { workspaceApi } from '../../lib/api';
import type { WorkspaceMembersResponse, WorkspaceSummary } from '../../lib/types';
import { StatusBadge } from '../StatusBadge';
import { EMAIL_NOT_CONFIGURED_MESSAGE } from './settingsOptions';

export function WorkspaceTeamPanel({ emailConfigured, feedback: { run, showMessage }, members, refreshWorkspaces, reloadMembers, token, workspace }: {
  emailConfigured: boolean;
  feedback: SettingsFeedback;
  members: WorkspaceMembersResponse | null;
  refreshWorkspaces: () => Promise<unknown>;
  reloadMembers: () => Promise<void>;
  token: string;
  workspace: WorkspaceSummary;
}) {
  const [inviteEmail, setInviteEmail] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const isOwner = workspace.role === 'OWNER';

  async function handleInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = inviteEmail.trim();
    if (!email) return;

    await run({
      area: 'settings_workspace_invite',
      fallbackMessage: 'Unable to send workspace invitation',
      setBusy: setIsSaving,
      action: async () => {
        await workspaceApi.inviteMember(token, email);
        setInviteEmail('');
        showMessage('Invitation sent.');
        await reloadMembers();
      },
    });
  }

  async function handleRevokeInvitation(invitationId: string) {
    await run({
      area: 'settings_workspace_revoke_invite',
      fallbackMessage: 'Unable to revoke invitation',
      setBusy: setIsSaving,
      action: async () => {
        await workspaceApi.revokeInvitation(token, invitationId);
        showMessage('Invitation revoked.');
        await reloadMembers();
      },
    });
  }

  async function handleRemoveMember(member: WorkspaceMembersResponse['members'][number]) {
    const name = member.name || member.email || 'this teammate';
    if (!window.confirm(`Remove ${name} from ${workspace.name}? They will lose access to this workspace.`)) return;

    await run({
      area: 'settings_workspace_remove_member',
      fallbackMessage: 'Unable to remove workspace member',
      setBusy: setIsSaving,
      action: async () => {
        await workspaceApi.removeMember(token, member.id);
        showMessage('Workspace member removed.');
        await Promise.all([reloadMembers(), refreshWorkspaces()]);
      },
    });
  }

  return (
    <section className="panel-card">
      <div className="section-header">
        <div>
          <h3>Workspace team</h3>
          <p className="muted-text">
            {`${workspace.name} - ${isOwner ? 'owner access' : workspace.canWrite ? 'member access' : 'read-only guest access'}`}
          </p>
        </div>
        <StatusBadge status={isOwner ? 'connected' : 'pending'} />
      </div>
      {!isOwner ? (
        <p className="muted-text">You can {workspace.canWrite ? 'work in' : 'view'} this workspace, but only the owner can invite teammates or change workspace settings.</p>
      ) : (
        <div className="settings-form">
          <form className="settings-form settings-inline-form" onSubmit={handleInvite}>
            <label>
              Invite by email
              <input disabled={!emailConfigured} type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="teammate@example.com" />
            </label>
            <button className="secondary-button" disabled={isSaving || !emailConfigured || !inviteEmail.trim()} type="submit">
              {isSaving ? 'Sending...' : 'Send invite'}
            </button>
          </form>
          {!emailConfigured ? <p className="muted-text">{EMAIL_NOT_CONFIGURED_MESSAGE}</p> : null}
          <div className="workspace-team-list">
            {(members?.members || []).map((member) => (
              <div className="workspace-team-row" key={member.id}>
                <div>
                  <strong>{member.name || member.email || 'Workspace member'}</strong>
                  <span>{member.email || member.role}</span>
                </div>
                <span>{member.role === 'OWNER' ? 'Owner' : 'Guest'}</span>
                {member.role !== 'OWNER' ? (
                  <button className="secondary-button" disabled={isSaving} onClick={() => void handleRemoveMember(member)} type="button">
                    Remove
                  </button>
                ) : null}
              </div>
            ))}
            {(members?.invitations || []).map((invitation) => (
              <div className="workspace-team-row" key={invitation.id}>
                <div>
                  <strong>{invitation.email}</strong>
                  <span>Pending invite</span>
                </div>
                <span>{invitation.status}</span>
                <button className="secondary-button" disabled={isSaving} onClick={() => void handleRevokeInvitation(invitation.id)} type="button">
                  Revoke
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
