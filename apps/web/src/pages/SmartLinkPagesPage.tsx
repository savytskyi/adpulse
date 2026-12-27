import { Fragment, useEffect, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { SmartLinkTemplateCard } from '../components/smartPages/SmartLinkTemplateCard';
import { SmartLinkPageEditor } from '../components/smartPages/SmartLinkPageEditor';
import { SmartLinkPageAnalyticsPanels } from '../components/smartPages/SmartLinkPageAnalyticsPanels';
import { SmartLinkTrackingProfiles, useSmartLinkTrackingProfiles } from '../components/smartPages/SmartLinkTrackingProfiles';
import { UnsavedSmartLinkChangesDialog, type UnsavedChoice } from '../components/smartPages/UnsavedSmartLinkChangesDialog';
import { useSmartLinkPageEditor } from '../components/smartPages/useSmartLinkPageEditor';
import { useAuth } from '../context/AuthContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { adPulseApi } from '../lib/api';
import { captureFrontendException } from '../lib/telemetry';
import type { SmartLinkPageTemplate } from '../lib/types';

export function SmartLinkPagesPage() {
  const { token } = useAuth();
  const { selectedWorkspace, registerWorkspaceChangeGuard } = useWorkspace();
  if (!token || !selectedWorkspace) return null;
  return <WorkspaceSmartLinkPages key={selectedWorkspace.id} token={token}
    workspaceId={selectedWorkspace.id} isWorkspaceReadOnly={!selectedWorkspace.canWrite}
    registerWorkspaceChangeGuard={registerWorkspaceChangeGuard} />;
}

type EditorDestination = { pageId: string } | { templateId: string } | { workspaceDecision: (allowed: boolean) => void };
type EditorAction = { kind: 'duplicate' | 'archive' } | { kind: 'leave'; destination: EditorDestination };

function WorkspaceSmartLinkPages({ token, workspaceId, isWorkspaceReadOnly, registerWorkspaceChangeGuard }: {
  token: string;
  workspaceId: string;
  isWorkspaceReadOnly: boolean;
  registerWorkspaceChangeGuard: ReturnType<typeof useWorkspace>['registerWorkspaceChangeGuard'];
}) {
  const [templates, setTemplates] = useState<SmartLinkPageTemplate[]>([]);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const {
    pages, selectedPageId, setSelectedPageId, pageDetail, loading, detailLoading, busy,
    error, actionError, revision, dirty, publicUrl, discardChanges, updatePage,
    handleCreatePage, saveCurrentPage, handleDuplicatePage, handleArchivePage,
  } = useSmartLinkPageEditor(token, workspaceId, isWorkspaceReadOnly);
  const tracking = useSmartLinkTrackingProfiles(token, workspaceId);
  const readOnlyMessage = 'Only the workspace owner can create or edit Smart Link Pages. Guests can view pages and analytics.';

  const [action, setAction] = useState<EditorAction | null>(null);
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    dirty && currentLocation.pathname !== nextLocation.pathname);
  const routeBlocked = blocker.state === 'blocked';

  async function finishEditing(choice: UnsavedChoice) {
    if (choice === 'save' && dirty) return saveCurrentPage();
    if (choice === 'discard') discardChanges();
    return true;
  }

  useEffect(() => {
    if (!dirty) return;
    return registerWorkspaceChangeGuard?.(() => {
      if (action || routeBlocked) return Promise.resolve(false);
      return new Promise<boolean>((workspaceDecision) => setAction({
        kind: 'leave', destination: { workspaceDecision },
      }));
    });
  }, [action, dirty, registerWorkspaceChangeGuard, routeBlocked]);

  useEffect(() => {
    if (!dirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [dirty]);

  function openDestination(destination: EditorDestination) {
    if ('pageId' in destination) setSelectedPageId(destination.pageId);
    else if ('templateId' in destination) void handleCreatePage(destination.templateId);
    else destination.workspaceDecision(true);
  }

  function leaveEditor(destination: EditorDestination) {
    if (dirty) setAction({ kind: 'leave', destination });
    else openDestination(destination);
  }

  function cancelLocalAction() {
    if (action?.kind === 'leave' && 'workspaceDecision' in action.destination) action.destination.workspaceDecision(false);
    setAction(null);
  }

  function cancelAction() {
    if (routeBlocked) blocker.reset();
    cancelLocalAction();
  }

  async function completeAction(choice: UnsavedChoice) {
    if (routeBlocked) {
      if (!await finishEditing(choice)) return;
      cancelLocalAction();
      blocker.proceed();
    } else if (action?.kind === 'leave') {
      if (!await finishEditing(choice)) return;
      setAction(null);
      openDestination(action.destination);
    } else if (action?.kind === 'duplicate') {
      if (await handleDuplicatePage(choice)) setAction(null);
    } else if (action?.kind === 'archive') {
      if (await handleArchivePage(choice)) setAction(null);
    }
  }

  useEffect(() => {
    let current = true;
    adPulseApi.getSmartLinkPageTemplates(token, workspaceId).then((data) => {
      if (!current) return;
      setTemplates(data);
      setTemplateError(null);
    }).catch((error) => {
      if (!current) return;
      captureFrontendException(error, { area: 'smart_link_page_templates' });
      setTemplateError('Unable to load Smart Page templates');
    });
    return () => { current = false; };
  }, [token, workspaceId]);

  return (
    <div className="page-stack smart-link-pages">
      {routeBlocked || action ? (
        <UnsavedSmartLinkChangesDialog action={routeBlocked ? 'leave' : action!.kind} busy={busy} error={actionError}
          onCancel={cancelAction} onChoose={(choice) => void completeAction(choice)} />
      ) : null}
      <section className="panel-card">
        <div className="section-header smart-link-pages__header">
          <div>
            <p className="eyebrow">Smart Link Pages</p>
            <h2>Build landing pages that show where visitors and clicks come from.</h2>
            <p className="muted-text">Pick a template, edit the text and add your button link. AdPulse records each visit and click with its campaign.</p>
            {isWorkspaceReadOnly ? <p className="muted-text">{readOnlyMessage}</p> : null}
          </div>
        </div>
        <div className="smart-link-pages__template-grid">
          {templates.map((template) => (
            <SmartLinkTemplateCard disabled={loading || busy || isWorkspaceReadOnly} key={template.id} onUseTemplate={(id) => leaveEditor({ templateId: id })} template={template} />
          ))}
        </div>
      </section>

      {templateError ? <section className="panel-card" role="alert">{templateError}</section> : null}
      <SmartLinkTrackingProfiles token={token} workspaceId={workspaceId} readOnly={isWorkspaceReadOnly} tracking={tracking} />

      {loading ? <section className="panel-card">Loading Smart Link Pages...</section> : null}
      {error ? <section className="panel-card" role="alert">{error}</section> : null}
      {!loading ? (
        <div className="smart-link-pages__layout">
          <aside className="panel-card smart-link-pages__rail">
            <div className="section-header">
              <div>
                <h3>Your pages</h3>
                <p className="muted-text">Open a page to edit variants, CTAs, and analytics.</p>
              </div>
            </div>
            <div className="smart-link-pages__list">
              {pages.length === 0 ? <p className="muted-text">Create your first page from a template above.</p> : null}
              {pages.map((page) => (
                <button
                  className={`smart-link-pages__list-item${selectedPageId === page.id ? ' is-active' : ''}`}
                  key={page.id}
                  onClick={() => { if (selectedPageId !== page.id) leaveEditor({ pageId: page.id }); }}
                  type="button"
                >
                  <div>
                    <strong>{page.name}</strong>
                    <p className="muted-text">/{page.slug}</p>
                  </div>
                  <div className="smart-link-pages__list-item-meta">
                    <span className="status-badge status-badge--neutral">{page.status}</span>
                    <span className="muted-text">{page.visitCount} visits</span>
                  </div>
                </button>
              ))}
            </div>
          </aside>

          <div className="page-stack">
            {detailLoading ? <section className="panel-card">Loading selected page...</section> : null}
            {actionError && !routeBlocked && !action ? <section className="panel-card" role="alert">{actionError}</section> : null}
            {pageDetail ? (
              <Fragment key={pageDetail.id}>
                <SmartLinkPageEditor pageDetail={pageDetail} dirty={dirty} publicUrl={publicUrl} trackingProfiles={tracking.profiles}
                  isWorkspaceReadOnly={isWorkspaceReadOnly || busy} actionDisabled={isWorkspaceReadOnly || busy}
                  updatePage={updatePage} saveCurrentPage={saveCurrentPage}
                  handleDuplicatePage={() => {
                    if (dirty) setAction({ kind: 'duplicate' });
                    else void handleDuplicatePage();
                  }}
                  handleArchivePage={() => {
                    if (dirty) setAction({ kind: 'archive' });
                    else void handleArchivePage();
                  }} />
                <SmartLinkPageAnalyticsPanels pageDetail={pageDetail}
                  token={token} workspaceId={workspaceId} revision={revision} />
              </Fragment>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
