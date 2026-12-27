import { useRef, type Dispatch, type SetStateAction } from 'react';
import { isAccessRequiredError } from '../lib/integrationsPage';
import { captureFrontendException } from '../lib/telemetry';

export type ActivePlatformSync = { platform: string; message: string } | null;
export type ConnectionSummary = { platform: string; message: string } | null;
type LoadIntegrations = (options?: { showLoading?: boolean; workspaceId?: string | null }) => Promise<unknown>;

export const READ_ONLY_INTEGRATIONS_MESSAGE = 'Only the workspace owner can change integrations. Guests can view the current integration status.';

export type IntegrationActionRunnerOptions = {
  token: string | null;
  workspaceId?: string | null;
  /** Guests get a message instead of a request. */
  readOnly?: boolean;
  loadIntegrations: LoadIntegrations;
  setConnectionSummary: Dispatch<SetStateAction<ConnectionSummary>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setAccessPromptPlatform: Dispatch<SetStateAction<string | null>>;
};

type FailureOptions = {
  /** Names the action in the error reports. */
  area: string;
  context?: Record<string, unknown>;
  /** Shown when the failure carries no message of its own. */
  fallbackMessage: string;
};

type IntegrationAction<Result> = FailureOptions & {
  /** Set when a refusal for missing access opens the access prompt of this platform. */
  accessPlatform?: string;
  progress?: { start: () => void; stop: () => void };
  request: (token: string, workspaceId: string | null) => Promise<Result>;
  /** Runs only while the workspace of the request is still selected. */
  onSuccess: (result: Result, workspaceId: string | null) => void | Promise<void>;
  /** The form that started the action shows the failure itself, so the error is thrown to it. */
  throwToForm?: boolean;
};

/** An empty list when no workspace is known, so that the request falls back to the selected one. */
export function workspaceArgs(workspaceId: string | null): [] | [string] {
  return workspaceId ? [workspaceId] : [];
}

/** Clears a progress marker only if a newer action has not replaced it. */
export function clearIfCurrent<T>(isSame: (current: T) => boolean) {
  return (current: T | null) => (current !== null && isSame(current) ? null : current);
}

/**
 * The sequence that all integration actions share: clear the last result, show progress, send the request, ignore the
 * answer if the person has switched the workspace, and report a failure.
 */
export function useIntegrationActionRunner({
  token,
  workspaceId,
  readOnly = false,
  loadIntegrations,
  setConnectionSummary,
  setError,
  setAccessPromptPlatform,
}: IntegrationActionRunnerOptions) {
  const currentWorkspaceId = workspaceId ?? null;
  const currentWorkspaceIdRef = useRef<string | null>(currentWorkspaceId);
  currentWorkspaceIdRef.current = currentWorkspaceId;

  function isCurrentWorkspace(requestWorkspaceId: string | null) {
    return currentWorkspaceIdRef.current === requestWorkspaceId;
  }

  async function reload(requestWorkspaceId: string | null, options?: { showLoading?: boolean }) {
    if (!isCurrentWorkspace(requestWorkspaceId)) return;

    if (requestWorkspaceId) await loadIntegrations({ ...options, workspaceId: requestWorkspaceId });
    else if (options) await loadIntegrations(options);
    else await loadIntegrations();
  }

  function reportFailure(error: unknown, requestWorkspaceId: string | null, { area, context, fallbackMessage }: FailureOptions) {
    captureFrontendException(error, { area, ...context });
    if (isCurrentWorkspace(requestWorkspaceId)) setError(error instanceof Error ? error.message : fallbackMessage);
  }

  /** Resolves to true when the request succeeded and its workspace is still selected. */
  async function run<Result>(action: IntegrationAction<Result>): Promise<boolean> {
    if (!token) {
      if (action.throwToForm) throw new Error('Sign in to change integrations');
      return false;
    }
    if (readOnly) {
      setError(READ_ONLY_INTEGRATIONS_MESSAGE);
      return false;
    }

    const requestWorkspaceId = currentWorkspaceId;
    try {
      setError(null);
      setConnectionSummary(null);
      action.progress?.start();
      const result = await action.request(token, requestWorkspaceId);
      if (!isCurrentWorkspace(requestWorkspaceId)) return false;

      if (action.accessPlatform) setAccessPromptPlatform(null);
      await action.onSuccess(result, requestWorkspaceId);
      return true;
    } catch (error) {
      if (action.accessPlatform && isAccessRequiredError(error)) {
        captureFrontendException(error, { area: action.area, ...action.context });
        if (isCurrentWorkspace(requestWorkspaceId)) setAccessPromptPlatform(action.accessPlatform);
        return false;
      }
      if (action.throwToForm) {
        captureFrontendException(error, { area: action.area, ...action.context });
        throw error instanceof Error ? error : new Error(action.fallbackMessage);
      }
      reportFailure(error, requestWorkspaceId, action);
      return false;
    } finally {
      if (isCurrentWorkspace(requestWorkspaceId)) action.progress?.stop();
    }
  }

  return { isCurrentWorkspace, reload, reportFailure, run };
}

export type IntegrationActionRunner = ReturnType<typeof useIntegrationActionRunner>;
