export const workspaceAccessDeniedEvent = 'adpulse:workspace-access-denied';

export function notifyWorkspaceAccessDenied(workspaceId: string | null | undefined, error: Error & { code?: string }) {
  if (workspaceId && error.code === 'ENTITLEMENT_REQUIRED' && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(workspaceAccessDeniedEvent, { detail: workspaceId }));
  }
}
