import { AsyncLocalStorage } from 'node:async_hooks';

export type WorkspaceRequestScope = {
  userId: string;
  workspaceId: string;
};

const storage = new AsyncLocalStorage<WorkspaceRequestScope>();

export function runWithWorkspaceScope<T>(scope: WorkspaceRequestScope, callback: () => T): T {
  return storage.run(scope, callback);
}

export function getWorkspaceRequestScope() {
  return storage.getStore() || null;
}
