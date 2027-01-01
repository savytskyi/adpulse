import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { ErrorBoundary } from '@sentry/react';
import { PageLoadError } from '../lib/pageLoadError';
import { Outlet, useLocation } from 'react-router-dom';
import { useEmailAuth } from '../lib/useEmailAuth';
import { useAuth } from '../context/AuthContext';
import { TopNavProvider, useTopNavControls } from '../context/TopNavContext';
import { WorkspaceProvider, useWorkspace } from '../context/WorkspaceContext';
import { AppTopNav } from '../components/AppTopNav';
import { IntegrationReconnectBanner } from '../components/IntegrationReconnectBanner';
import { useIntegrationReconnectWarnings } from '../hooks/useIntegrationReconnectWarnings';
import { useReportRequest } from '../hooks/useReportRequest';
import { WorkspaceAccessPrompt } from '../components/WorkspaceAccessPrompt';
import { WorkspaceFeatureAccess, type WorkspaceFeatureAccessState } from '../context/WorkspaceFeatureAccess';
import { workspaceAccessDeniedEvent } from '../lib/workspaceAccess';
import { readWorkspaceInvitation } from '../lib/workspaceInvitationLink';
import { webExtension } from '../webExtension';

const dateRangeTopNavRoutes = [
  { id: 'insights', path: '/app/insights' },
  { id: 'reports', path: '/app/reports' },
];

export function AppLayout() {
  return (
    <WorkspaceProvider>
      <TopNavProvider>
        <AppLayoutFrame />
      </TopNavProvider>
    </WorkspaceProvider>
  );
}

/** Loading and failure of one page. */
export function PageFrame({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary fallback={({ error, resetError }) => (
      <div>
        <p className="error-text" role="alert">This page could not be displayed.</p>
        {error instanceof PageLoadError
          ? <button className="secondary-button" type="button" onClick={() => window.location.reload()}>Reload page</button>
          : <button className="secondary-button" type="button" onClick={resetError}>Try again</button>}
      </div>
    )}>
      <Suspense fallback={<p role="status">Loading page…</p>}>
        {children}
      </Suspense>
    </ErrorBoundary>
  );
}

function AppLayoutFrame() {
  const { token, user } = useAuth();
  const { createWorkspace, error: workspaceError, loading: workspacesLoading, refreshWorkspaces, selectWorkspace, selectedWorkspace, workspaces } = useWorkspace();
  const location = useLocation();
  const { actionControl, audienceCalculationControl, dateRangeControl, reportAccountFilterControl } = useTopNavControls();

  const isWorkspaceInviteRoute = readWorkspaceInvitation(location) !== null;
  const isReportsDashboard = location.pathname.startsWith('/app/reports');
  const pageKey = isReportsDashboard ? '/app/reports' : location.pathname;
  const { getWorkspaceAccess, WorkspaceNotice } = webExtension();
  const workspaceId = selectedWorkspace?.id;
  const requiresAccess = isReportsDashboard || ['/app/insights', '/app/pages', '/app/conversations'].includes(pageKey);
  const usesAccess = requiresAccess || ['/app/integrations', '/app/settings'].includes(pageKey);
  const [accessRetry, setAccessRetry] = useState(0);
  const accessCheck = useReportRequest({
    key: getWorkspaceAccess && token && selectedWorkspace
      ? JSON.stringify([user?.id ?? token, selectedWorkspace.id, pageKey, accessRetry]) : null,
    load: (signal) => getWorkspaceAccess!(token!, selectedWorkspace!.id, signal),
    fallbackError: 'Unable to check workspace access',
    context: { area: 'workspace_feature_access' },
  });
  let featureAccess: WorkspaceFeatureAccessState = 'active';
  if (getWorkspaceAccess) {
    if (accessCheck.loading) featureAccess = 'checking';
    else if (accessCheck.error) featureAccess = 'unavailable';
    else if (!accessCheck.response?.isActive) featureAccess = accessCheck.response?.canConnect ? 'connect' : 'inactive';
  }
  const recheckAccess = () => setAccessRetry((current) => current + 1);
  useEffect(() => {
    if (!getWorkspaceAccess || !workspaceId || featureAccess !== 'active') return undefined;
    let rechecking = false;
    function handleAccessDenied(event: Event) {
      if (rechecking || (event as CustomEvent<string>).detail !== workspaceId) return;
      rechecking = true;
      setAccessRetry((current) => current + 1);
    }
    window.addEventListener(workspaceAccessDeniedEvent, handleAccessDenied);
    return () => window.removeEventListener(workspaceAccessDeniedEvent, handleAccessDenied);
  }, [featureAccess, getWorkspaceAccess, workspaceId]);
  const [verifiedWorkspaceId, setVerifiedWorkspaceId] = useState<string>();
  useEffect(() => {
    if (featureAccess !== 'checking') {
      setVerifiedWorkspaceId(featureAccess === 'active' ? workspaceId : undefined);
    }
  }, [featureAccess, workspaceId]);
  const canLoadReconnectWarnings = featureAccess === 'active' || (featureAccess === 'checking' && verifiedWorkspaceId === workspaceId);
  const reconnectWarnings = useIntegrationReconnectWarnings(token, !workspacesLoading && canLoadReconnectWarnings ? workspaceId : null);
  const activeDateRangeRoute = dateRangeTopNavRoutes.find((route) => location.pathname === route.path || location.pathname.startsWith(`${route.path}/`));
  const activeAudienceCalculationControl = isReportsDashboard && audienceCalculationControl?.id === 'reports' ? audienceCalculationControl : null;
  const activeReportAccountFilterControl = isReportsDashboard && reportAccountFilterControl?.id === 'reports' ? reportAccountFilterControl : null;
  const activeDateRangeControl = activeDateRangeRoute && dateRangeControl?.id === activeDateRangeRoute.id ? dateRangeControl : null;
  const activeActionControl = activeDateRangeRoute && actionControl?.id === activeDateRangeRoute.id ? actionControl : null;
  // Without email, the operator creates the accounts and nobody can verify an address.
  const canVerifyEmail = useEmailAuth();
  const showVerificationBanner = Boolean(canVerifyEmail && user?.email && user.emailVerified === false);
  const accessCheckFailed = (
    <div className="panel-card">
      <p role="alert">Unable to check workspace access.</p>
      <button className="secondary-button" onClick={recheckAccess} type="button">Retry access check</button>
    </div>
  );
  let workspaceContent;
  if (workspacesLoading) workspaceContent = <p>Loading workspace...</p>;
  else if (!selectedWorkspace && !isWorkspaceInviteRoute) workspaceContent = <p className="error-text">{workspaceError || 'Workspace access is required.'}</p>;
  else if (requiresAccess && featureAccess === 'checking') workspaceContent = <p role="status">Checking workspace access…</p>;
  else if (requiresAccess && featureAccess === 'unavailable') workspaceContent = accessCheckFailed;
  else if (requiresAccess && featureAccess !== 'active') {
    workspaceContent = <WorkspaceAccessPrompt onRetry={recheckAccess} readOnly={selectedWorkspace?.canWrite !== true} />;
  } else {
    workspaceContent = (
      <WorkspaceFeatureAccess.Provider value={featureAccess}>
        {usesAccess && !isWorkspaceInviteRoute && featureAccess === 'unavailable' ? accessCheckFailed : null}
        <PageFrame key={JSON.stringify([isWorkspaceInviteRoute ? 'workspace-invite' : workspaceId, pageKey])}><Outlet /></PageFrame>
      </WorkspaceFeatureAccess.Provider>
    );
  }

  return (
    <div className="app-frame">
      <div className="app-shell app-shell--full-width">
        <div className="app-content app-content--adpulse">
          {showVerificationBanner ? <div className="verification-banner">Email not yet verified</div> : null}
          <AppTopNav
            actionControl={activeActionControl}
            audienceCalculationControl={activeAudienceCalculationControl}
            dateRangeControl={activeDateRangeControl}
            onWorkspaceCreate={createWorkspace}
            onWorkspaceRefresh={refreshWorkspaces}
            onWorkspaceChange={selectWorkspace}
            reportAccountFilterControl={activeReportAccountFilterControl}
            selectedWorkspace={selectedWorkspace}
            user={user}
            workspaceError={workspaceError}
            workspaces={workspaces}
            workspacesLoading={workspacesLoading}
          />
          <IntegrationReconnectBanner warnings={reconnectWarnings} />
          {WorkspaceNotice && selectedWorkspace ? <WorkspaceNotice /> : null}
          <main className={`app-main app-main--adpulse${isReportsDashboard ? ' app-main--full-width' : ''}`}>
            {workspaceContent}
          </main>
        </div>
      </div>
    </div>
  );
}
