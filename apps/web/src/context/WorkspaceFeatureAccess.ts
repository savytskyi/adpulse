import { createContext, useContext } from 'react';

export type WorkspaceFeatureAccessState = 'active' | 'inactive' | 'checking' | 'unavailable';

export const WorkspaceFeatureAccess = createContext<WorkspaceFeatureAccessState>('active');

export function useWorkspaceFeatureAccess() {
  return useContext(WorkspaceFeatureAccess);
}
