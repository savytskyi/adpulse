import type { ComponentType, ReactElement } from 'react';
import type { ProtectedFormId } from './components/ProtectedForm';
import type { FrontendUser, WorkspaceSummary } from './lib/types';

/** Receives the product events of the app. The community edition sends them nowhere. */
export interface WebTelemetry {
  init(): void;
  identify(user: FrontendUser): void;
  reset(): void;
  capture(name: string, properties?: Record<string, unknown>): void;
}

/** What a person reads when the API answers that their workspace has no access to a feature. */
export interface AccessPrompt {
  title: string;
  owner: string;
  guest: string;
  connect(platform: string): string;
  action?: { label: string; to: string };
}

/**
 * What a commercial edition adds to the web app. It is chosen when the app is built, before the first render, and does
 * not change afterwards. Pages of an edition use `useAuth` and `useWorkspace` like every other page.
 */
export interface WebExtension {
  /** Pages under /app, for signed-in people. `path` is relative, such as "billing". */
  readonly appRoutes: ReadonlyArray<{ path: string; element: ReactElement }>;
  /**
   * Pages for signed-in people who may have no workspace, such as "portal/:id". They stand outside /app, without its
   * navigation, and nothing about a workspace is loaded for them.
   */
  readonly memberRoutes?: ReadonlyArray<{ path: string; element: ReactElement }>;
  /**
   * Links in the account menu, before Settings. `minWorkspaces` hides one from people with fewer workspaces, and
   * `isVisible` from people whose access to the selected workspace does not reach the page.
   */
  readonly accountMenuItems: ReadonlyArray<{
    label: string; to: string; requiresWrite?: boolean; minWorkspaces?: number; isVisible?: (workspace: WorkspaceSummary) => boolean;
  }>;
  readonly accessPrompt: AccessPrompt;
  /**
   * Providers send every sign-in back to /app/integrations. An edition that started one for its own page returns the
   * address of that page. With null the integrations page completes the sign-in for the selected workspace.
   */
  readonly resolveIntegrationCallback?: (params: URLSearchParams) => string | null;
  /**
   * Reads the selected workspace's entitlement before mounting pages that require it. `canConnect` opens the
   * connection controls of a workspace that is not active yet. The API decides about every request again.
   */
  readonly getWorkspaceAccess?: (token: string, workspaceId: string, signal: AbortSignal) => Promise<{ isActive: boolean; canConnect?: boolean }>;
  /** Shown above every page under /app while a workspace is selected. Renders nothing when there is nothing to say. */
  readonly WorkspaceNotice?: ComponentType;
  /** Panels at the end of the settings page. */
  readonly settingsSections: ReadonlyArray<ComponentType<{ isStaff: boolean }>>;
  /** Takes the place of every form that asks for a secret or deletes data for good. Without it the forms are shown. */
  readonly ProtectedForm?: ComponentType<{ form: ProtectedFormId }>;
  readonly telemetry?: WebTelemetry;
  /** Remembers in the browser which campaign led to a signup, and sends it with the registration. */
  readonly capturesSignupAttribution?: boolean;
}

export const communityExtension: WebExtension = {
  appRoutes: [],
  accountMenuItems: [],
  accessPrompt: {
    title: 'Access required',
    owner: 'This workspace does not have access to this feature.',
    guest: 'This workspace does not have access to this feature. Ask its owner.',
    connect: (platform) => `This workspace does not have access to connect ${platform}.`,
  },
  settingsSections: [],
};

let installed: WebExtension | null = null;

export function installWebExtension(extension: WebExtension) {
  if (installed && installed !== extension) throw new Error('The web extension is already chosen.');
  installed = Object.freeze(extension);
}

export function webExtension(): WebExtension {
  return installed ?? communityExtension;
}
