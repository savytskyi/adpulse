import { createContext, useContext } from 'react';

/** `connect` means that providers can be connected, and nothing else is open yet. */
export type WorkspaceFeatureAccessState = 'active' | 'connect' | 'inactive' | 'checking' | 'unavailable';

export const WorkspaceFeatureAccess = createContext<WorkspaceFeatureAccessState>('active');

export function useWorkspaceFeatureAccess() {
  return useContext(WorkspaceFeatureAccess);
}
