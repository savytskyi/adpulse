import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { DeleteAccountPanel } from '../components/settings/DeleteAccountPanel';
import { EmailPanel } from '../components/settings/EmailPanel';
import { ProfilePanel } from '../components/settings/ProfilePanel';
import { ReportSettingsPanel } from '../components/settings/ReportSettingsPanel';
import { WorkspaceDataPanel } from '../components/settings/WorkspaceDataPanel';
import { WorkspaceDetailsPanel } from '../components/settings/WorkspaceDetailsPanel';
import { INVITATION_ACCEPTED_MESSAGE, WorkspaceInvitation } from '../components/settings/WorkspaceInvitation';
import { WorkspaceTeamPanel } from '../components/settings/WorkspaceTeamPanel';
import { WorkspaceAccessPrompt } from '../components/WorkspaceAccessPrompt';
import { useWorkspaceFeatureAccess } from '../context/WorkspaceFeatureAccess';
import { SourceNotice } from '../components/SourceNotice';
import { useAuth } from '../context/AuthContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { useSettingsData, useWorkspaceMembers } from '../hooks/useSettingsData';
import { EMAIL_NOT_CONFIGURED_MESSAGE } from '../components/settings/settingsOptions';
import { SettingsFeedbackToast } from '../components/settings/SettingsFeedbackToast';
import { useSettingsFeedback } from '../hooks/useSettingsFeedback';
import { formatRelativeDate } from '../lib/formatters';
import { readWorkspaceInvitation } from '../lib/workspaceInvitationLink';
import type { AccessRevocation, WorkspaceSummary } from '../lib/types';
import { webExtension } from '../webExtension';

export function SettingsPage() {
  const { token } = useAuth();
  const { selectedWorkspace } = useWorkspace();
  const inviteToken = readWorkspaceInvitation(useLocation());
  const [hasAcceptedInvitation, setHasAcceptedInvitation] = useState(false);
  const showsSettings = Boolean(!inviteToken && token && selectedWorkspace);

  // The settings that open next have taken the message, so another workspace does not show it again.
  useEffect(() => {
    if (showsSettings) setHasAcceptedInvitation(false);
  }, [showsSettings]);

  if (inviteToken) {
    return <WorkspaceInvitation inviteToken={inviteToken} key={inviteToken} onAccepted={() => setHasAcceptedInvitation(true)} token={token} />;
  }

  if (!token || !selectedWorkspace) {
    return <p>Loading settings...</p>;
  }

  // The key gives each workspace its own forms, so no input, message or late answer reaches another workspace.
  return (
    <WorkspaceSettings
      initialMessage={hasAcceptedInvitation ? INVITATION_ACCEPTED_MESSAGE : null}
      key={selectedWorkspace.id}
      token={token}
      workspace={selectedWorkspace}
    />
  );
}

function WorkspaceSettings({ initialMessage, token, workspace }: { initialMessage: string | null; token: string; workspace: WorkspaceSummary }) {
  const { logout, refreshProfile } = useAuth();
  const { refreshWorkspaces } = useWorkspace();
  const feedback = useSettingsFeedback(initialMessage);
  const featureAccess = useWorkspaceFeatureAccess();
  const hasFeatureAccess = featureAccess === 'active';
  const { config, integrations, latestReport, loadError, profile, reportConfigDenied, reportConfigError, reloadIntegrations, reloadProfile, setConfig, setProfile } = useSettingsData(token, workspace.id, hasFeatureAccess);
  const { members, reloadMembers } = useWorkspaceMembers(token, workspace.role === 'OWNER');
  const [openAccess, setOpenAccess] = useState<AccessRevocation[] | null>(null);
  const readOnly = !workspace.canWrite;

  if (!profile) {
    return <p>{loadError || 'Loading settings...'}</p>;
  }

  return (
    <div className="page-stack settings-page">
      <section className="panel-card">
        <div className="section-header">
          <div>
            <h2>Workspace settings</h2>
            <p>Profile, acquisition data, report delivery, and account controls.</p>
          </div>
          <div className="settings-header__email-block">
            <strong>{profile.email || 'No email yet'}</strong>
            <p className="muted-text">
              {profile.emailVerified ? `Verified ${formatRelativeDate(profile.emailVerifiedAt)}` : 'Email not verified'}
            </p>
          </div>
        </div>
      </section>

      <WorkspaceTeamPanel
        emailConfigured={profile.emailDeliveryConfigured}
        feedback={feedback}
        members={members}
        refreshWorkspaces={refreshWorkspaces}
        reloadMembers={reloadMembers}
        token={token}
        workspace={workspace}
      />
      <WorkspaceDetailsPanel feedback={feedback} refreshWorkspaces={refreshWorkspaces} token={token} workspace={workspace} />

      <section className="page-grid two-up">
        <ProfilePanel
          feedback={feedback}
          onChange={setProfile}
          onSaved={async ({ isActive }) => {
            if (isActive) await reloadProfile();
            await refreshProfile();
          }}
          profile={profile}
          readOnly={readOnly}
          reportTimezone={config?.timezone || null}
          token={token}
          workspaceId={workspace.id}
        />
        <EmailPanel feedback={feedback} profile={profile} token={token} />
        <article className="panel-card">
          <h3>Session</h3>
          <div className="settings-form">
            <p className="muted-text">Sign out of this device and return to the login screen.</p>
            <button className="secondary-button" onClick={logout} type="button">
              Sign out
            </button>
          </div>
        </article>
      </section>

      {hasFeatureAccess && config ? (
        <ReportSettingsPanel
          config={config}
          emailUnavailableReason={!profile.emailDeliveryConfigured ? EMAIL_NOT_CONFIGURED_MESSAGE : profile.email ? null : 'Add an email address to use email delivery.'}
          feedback={feedback}
          integrations={integrations}
          latestReport={latestReport}
          onChange={setConfig}
          readOnly={readOnly}
          reloadIntegrations={reloadIntegrations}
          telegramConfigured={profile.telegramDeliveryConfigured}
          token={token}
          workspaceId={workspace.id}
        />
      ) : (
        <section className="panel-card">
          <h3>Report settings</h3>
          {(featureAccess === 'inactive' || featureAccess === 'connect' || reportConfigDenied) ? <WorkspaceAccessPrompt readOnly={readOnly} /> : null}
          {featureAccess === 'checking' || (hasFeatureAccess && !reportConfigDenied && !reportConfigError) ? <p role="status">Loading report settings…</p> : null}
          {hasFeatureAccess && reportConfigError ? <p role="alert">{reportConfigError}</p> : null}
        </section>
      )}

      {workspace.role === 'OWNER' && !openAccess ? (
        <WorkspaceDataPanel onDeleted={() => refreshWorkspaces()} token={token} workspace={workspace} />
      ) : null}

      <DeleteAccountPanel feedback={feedback} logout={logout} onDeletedWithOpenAccess={setOpenAccess} openAccess={openAccess} token={token} />

      {webExtension().settingsSections.map((Section, index) => <Section isStaff={profile.isStaff} key={index} />)}
      <SourceNotice />
      <SettingsFeedbackToast feedback={feedback} />
    </div>
  );
}
