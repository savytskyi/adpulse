import type { Request, RequestHandler, Router } from 'express';
import type { Prisma } from './generated/prisma/client';
import { assertDeploymentMode, isSelfHosted } from './config/deployment';
import type { OperatorAlertCandidate } from './modules/adPulse/reportMessages/operatorAlertRules';
import type { DateRange } from './modules/adPulse/types';

export type WorkspaceRef = { id: string; ownerUserId: string };

/**
 * What the access is needed for. `connect` is an owner who authorizes a provider or picks its accounts. `import` reads
 * the history of a connected provider. `read` shows or exports what is already stored. Everything else is `use`.
 */
export type AccessPurpose = 'use' | 'connect' | 'import' | 'read';

export type AccessCheckOptions = {
  /** `use` without a value. */
  purpose?: AccessPurpose;
  /** The provider to connect or import, for example `meta` or `stripe`. */
  provider?: string;
  /** Whether the check may ask a remote service about an overdue payment. A read-only guest must not trigger that. */
  refreshPastDue?: boolean;
};

export type AccessSummary = {
  isActive: boolean;
  status: string;
  planName: string | null;
  renewsAt: string | null;
};

/** Decides what a workspace may use. The community policy allows everything. */
export interface EntitlementPolicy {
  /** What the person reads after a refusal. The response also carries the code ENTITLEMENT_REQUIRED. */
  readonly deniedMessage: string;
  /** An extra first step in the dashboard checklist, done once the workspace has access. */
  readonly onboardingStep?: { id: string; label: string };
  hasAccess(workspace: WorkspaceRef, options?: AccessCheckOptions): Promise<boolean>;
  describeAccess(workspace: WorkspaceRef, options?: AccessCheckOptions): Promise<AccessSummary>;
  /** Which of these workspaces get the scheduled X sync. Its API is paid per request. */
  filterScheduledXSync(workspaces: readonly WorkspaceRef[]): Promise<ReadonlySet<string>>;
  /**
   * Runs before `assertDeletable`, outside of any transaction, so it may ask another service what is still running there.
   * It throws when it cannot find out.
   */
  prepareDeletion?(target: { workspaceId: string } | { userId: string }): Promise<void>;
  /** Throws if this account or workspace must not be deleted yet. It runs again inside the deletion transaction. */
  assertDeletable(db: Prisma.TransactionClient, target: { workspaceId: string } | { userId: string }): Promise<void>;
}

/** Follows how the operator's own customers found the service. Unrelated to the attribution reports of a workspace. */
export interface SignupTracking {
  recordTouch(scope: { userId: string; workspaceId: string }, touch: { attribution?: unknown; attributionContext?: unknown }): Promise<void>;
  signedUp(event: AuthenticationEvent & { verificationEmailSent?: boolean }): void;
  loggedIn(event: AuthenticationEvent & { isNewUser?: boolean }): void;
  /** The value of `attribution` in the settings profile. */
  describe(scope: { userId: string; workspaceId?: string }): Promise<unknown>;
}

export type AuthenticationEvent = { userId: string; workspaceId: string; req: Request; authMethod: string };

export type ProductEvent = { distinctId: string; event: string; properties?: Record<string, unknown>; req?: Request };

export type ObservedUser = {
  id: string;
  emailVerified?: boolean | null;
  isStaff?: boolean | null;
  googleId?: string | null;
  appleId?: string | null;
  facebookId?: string | null;
};

/** Receives product events of the operator's own service. Without it they go nowhere. */
export interface ProductTelemetry {
  capture(event: ProductEvent): Promise<void>;
  identify(user: ObservedUser): Promise<void>;
}

/** Every finding of a report that was just delivered, before the core drops what it has sent already. */
export type OperatorAlertReview = {
  workspace: WorkspaceRef;
  range: DateRange;
  reportRunId: string | null;
  candidates: readonly OperatorAlertCandidate[];
};

/** Access to one workspace of a person who neither owns it nor is a guest there. */
export type GrantedAccess = {
  workspaceId: string;
  /** The name of the role in the edition. This repository only hands it on. */
  role: string;
  /** Whether the person may work in the workspace. What only the owner may do stays with the owner. */
  canWrite: boolean;
};

export type ProviderSync = { workspace: WorkspaceRef; provider: string };

/** A background job of the extension. It coordinates processes itself, for example with `runWithSchedulerLock`. */
export type ExtensionWorker = { start(): void; stop(): Promise<void> };

export type ConfigurationProblems = { missing: string[]; invalid: string[] };

/**
 * Everything that a commercial edition may add. It is fixed when the server starts. Each field has one caller in this
 * repository, so a new need gets a new field here instead of access to internals.
 */
export interface ServerExtension {
  readonly entitlements: EntitlementPolicy;
  /**
   * The access that this edition gives a person at this moment, in all workspaces or in the named one. It is asked for
   * every request, so an answer must not be cached. It can add access and never takes the one of an owner or guest away.
   */
  grantedAccess?(userId: string, workspaceId?: string): Promise<readonly GrantedAccess[]>;
  /**
   * Throws when somebody must not become a read-only guest of a workspace, for example because this edition gives them a
   * role that shows less. It is asked when they are invited, and with `userId` when they accept. Both run in the
   * transaction that stores it, which holds the row of the owner.
   */
  assertMayBeGuest?(db: Prisma.TransactionClient, guest: { workspace: WorkspaceRef; email: string; userId?: string }): Promise<void>;
  /**
   * Sees every request under /api and /r before any route and before the body is parsed. It can only refuse a request,
   * for example in a read-only installation. The checks of the routes still run.
   */
  readonly requestGuard?: RequestHandler;
  /** Mounted between the account routes and the reporting routes, in this order. */
  readonly routes?: ReadonlyArray<{ path: `/api/${string}`; router: Router }>;
  /**
   * A second address of the health check. Only this edition answers it, so a rollout that waits for it never serves another
   * build that was deployed by mistake. Like `/health` it has no rate limit.
   */
  readonly healthPath?: `/health/${string}`;
  /** Signed webhooks. They get the raw body and the webhook rate limit instead of the general one. */
  readonly rawBodyWebhooks?: readonly `/api/${string}`[];
  readonly telemetry?: ProductTelemetry;
  readonly signupTracking?: SignupTracking;
  /** Added to the production configuration check. */
  validateConfig?(env: NodeJS.ProcessEnv): ConfigurationProblems;
  /**
   * Called after every complete sync of a provider, so that an extension can react at once. The call is lost when the
   * process stops before it. `ProviderSyncCompletion` has the lasting record.
   */
  onProviderSyncCompleted?(sync: ProviderSync): Promise<void>;
  /**
   * Lets an extension with its own alerts take over the urgent alerts of a workspace, so that nobody gets two warnings
   * about one problem. After `true` the core sends nothing. It is also called without findings. A failure counts as
   * `false`, because a warning from the core is better than none.
   */
  takeOperatorAlerts?(review: OperatorAlertReview): Promise<boolean>;
  /** Started and stopped with the jobs of the core. */
  readonly workers?: readonly ExtensionWorker[];
  /**
   * Only for a program whose single purpose is to serve a demo with invented data. It lets synthetic accounts report in
   * production mode, together with ADPULSE_SYNTHETIC_DEMO=true. No setting can do that for another program. The server
   * does not start unless `assertOnlySyntheticData` has looked at the database and found nothing else.
   */
  readonly syntheticDemo?: { assertOnlySyntheticData(): Promise<void> };
  /** Runs after the database connection opens and before the server accepts requests. */
  onStartup?(): Promise<void>;
}

const communityEntitlements: EntitlementPolicy = {
  deniedMessage: 'This workspace has no access',
  hasAccess: () => Promise.resolve(true),
  describeAccess: () => Promise.resolve({ isActive: true, status: 'SELF_HOSTED', planName: 'Self-hosted', renewsAt: null }),
  filterScheduledXSync: (workspaces) => Promise.resolve(new Set(workspaces.map(({ id }) => id))),
  assertDeletable: () => Promise.resolve(),
};

export const communityExtension: ServerExtension = { entitlements: communityEntitlements };

let installed: { source: ServerExtension; active: Readonly<ServerExtension> } | null = null;

/**
 * Fixes the extension for the lifetime of the process. A second, different one is refused, so access rules cannot
 * change while the server runs. Hosted mode never falls back to the community rules, which would give paid access away.
 */
export function installServerExtension(extension: ServerExtension = communityExtension): Readonly<ServerExtension> {
  if (installed) {
    if (installed.source !== extension) throw new Error('The server extension is already fixed for this process');
    return installed.active;
  }

  assertDeploymentMode();
  const isCommunity = extension === communityExtension || extension.entitlements === communityEntitlements;
  if (!isSelfHosted() && isCommunity) {
    throw new Error('ADPULSE_DEPLOYMENT=hosted needs the commercial extension, which is not part of this repository. Use ADPULSE_DEPLOYMENT=self-hosted.');
  }
  if (isSelfHosted() && !isCommunity) {
    throw new Error('The commercial extension needs ADPULSE_DEPLOYMENT=hosted');
  }

  installed = {
    source: extension,
    active: Object.freeze({ ...extension, entitlements: Object.freeze(extension.entitlements) }),
  };
  return installed.active;
}

/** Whether this process was started as a demo. Before an extension is installed the answer is no. */
export const isSyntheticDemoServer = (): boolean => installed?.active.syntheticDemo !== undefined;

/** The first use fixes the community extension if the server did not install another one before. */
export function serverExtension(): Readonly<ServerExtension> {
  return installed ? installed.active : installServerExtension();
}
