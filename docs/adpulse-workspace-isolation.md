# Workspace isolation

## Workspace-scoped domains

These domains are part of the current workspace isolation boundary and must use explicit `{ userId, workspaceId }` scope:

- Access: one current `Subscription` per `Workspace`, enforced by the `Subscription_active_workspace_key` partial unique index. A subscription without a workspace belongs to a `BillingAccount` and covers the workspaces in `BillingAccountWorkspace`, at most one account per workspace. A billing account only pays. It gives nobody access to data. Only a commercial edition writes these rows.
- Core ad reporting: platform connections, ad accounts, report config, report runs, daily ad/conversion/payment metrics, insight snapshots, change markers, notification channels, operator alert state, scheduler reads, and dashboard/report reads.
- Payment integrations and normalized payment data: `PaymentIntegration`, `PaymentWebhookEvent`, `PaymentRecord`, and `PaymentRefund` carry `workspaceId`, backfill through the owner default workspace, and query through payment tenant scope.
- Attribution: provider accounts are selected by workspace, webhook/pull persistence writes resource workspace ids, event and cohort dedupe use `[workspaceId, dedupeKey]`, and reports read only selected workspace attribution rows.
- Audience/person graph and public ingestion: webhook secrets authenticate to a stored workspace, people, identities, sources, memberships, duplicate records, events, purchases, and community events are written and queried with workspace scope.
- Smart Links and tracking: public page rendering, CTA redirect tracking, tracking-token consumption, page events, experiments, insights, routing rules, and tracking profiles use the resource workspace rather than owner-level subscription state.
- Social audience, Telegram, messaging, and conversations: connected sources, webhook/runtime events, daily metrics, conversation events, attribution touches, and normalized AdPulse events carry the stored workspace id from the integration, connection, or tracked resource.
- Organic social: direct OAuth auth rows, source connections, daily metric upserts, manual reports, manual sync, and scheduled sync use workspace-based filters and conflict targets.

Regression coverage:

- `src/__tests__/modules/adPulse/paymentConnectionsService.test.ts` verifies payment integration reads include the selected workspace.
- `src/__tests__/modules/adPulse/paymentReportingService.test.ts` verifies payment report reads include the selected workspace for records, refunds, and report config.
- Provider payment service tests verify webhook events, records, and refunds write the integration workspace id.
- Telegram and messaging subscription tests verify deliberate cross-workspace duplicate checks are explicit and public Telegram webhook routing skips ambiguous chat matches.
- Event store and conversation event tests verify write paths require explicit workspace ids and identity-profile touch remapping stays workspace-aware.
- `src/__tests__/modules/adPulse/attributionServicePersistence.test.ts` verifies attribution webhook writes include workspace ids and workspace dedupe selectors.
- `src/__tests__/modules/adPulse/conversationEventService.test.ts` verifies conversation person/event reassignment remains workspace-scoped.
- `src/__tests__/modules/adPulse/organicSocialAuthService.test.ts`, `organicSocialMetricsService.test.ts`, and `organicSocialSyncService.test.ts` verify Organic Social uses workspace-scoped raw SQL and stored workspace ids during scheduled sync.
- `src/__tests__/modules/adPulse/webhookSecretService.test.ts` verifies public webhook authentication returns the stored workspace id.

## Runtime Rules

- Request-backed AdPulse API paths must resolve a selected workspace before reading or writing workspace-private data.
- Public/webhook paths must not rely on request workspace headers. They must derive workspace scope from authenticated stored resources such as webhook secrets, provider accounts, messaging connections, integrations, Smart Link pages, tracked links, or tracking tokens.
- Owner-level subscription checks are not enough for workspace-private public/runtime paths. Resource paths must gate with the stored resource workspace.
- Workspace subscription reads and management use the selected `workspaceId` as the tenant authority after owner gating. Denormalized `Subscription.userId` and `Transaction.userId` must not hide a valid selected-workspace subscription.
- `AlertPolicy` and `Incident` belong to one workspace and are deleted with it, together with the events and notices of an incident. The people that they name must be checked against the current members before every use.
- `ProviderSyncCompletion` belongs to one workspace and is deleted with it. `OwnerTrial` belongs to one owner and is deleted with the account. `MemberDigest` belongs to one person and names no workspace, so an edition that sends such a summary has to resolve the memberships at the time of delivery. `ReportBrand` belongs to one owner. `ClientReportProfile`, `ClientReport` and `ClientReportShare` belong to one workspace, and an edition that opens a share without a sign-in must take the workspace from the stored share. A `WorkspaceGrant` names the owner who gave it, and an edition must ignore it when the workspace has another owner. It must never be copied into `WorkspaceMember`, because every member can read the whole workspace. `ClientPortal`, `ClientPortalNote`, `ClientPortalDomain` and `ClientPortalSession` belong to one workspace. An edition must find the workspace through the stored row and the present access of the person, never through a hostname or an ID alone. `SpendBudget` belongs to one workspace and is deleted with it. It holds a target that a person chose and no figures of a provider. `ConnectionInvitation` belongs to one workspace, and its recipient is not a member. An edition that acts on one has to take the workspace from the stored invitation, never from the request. `WorkspaceCost` and `WorkspaceCostSettings` belong to one workspace. An edition must not show the costs to a guest unless the owner chose so. `DerivedResult` belongs to one workspace and must hold totals only, no personal data.
- The billing tables keep saved payment methods per user, and subscriptions per workspace or per billing account. This repository neither reads nor writes them, except when it deletes an account or a workspace.
- Event, purchase, community, attribution-touch, and conversation write paths must receive an explicit workspace id from the caller. Prisma does not add hidden workspace scope.
- Cross-workspace duplicate checks, such as shared external community/account ownership checks, must use parameterized raw SQL or another deliberately unscoped lookup.
- Workspace ids may remain nullable on some legacy rows during migration, but production runtime paths should fail closed or skip legacy rows rather than writing new workspace-less AdPulse data.
- Raw SQL must use workspace conflict targets where the schema defines them, especially `("workspaceId", "provider")`, `("workspaceId", "provider", "externalAccountId")`, and `("workspaceId", "provider", "externalAccountId", "date")`.

## Maintenance Backfills

- Maintenance scripts that process owner data must accept explicit workspace scope. User-scoped AdPulse backfills must require `workspaceId` unless a specific `runId` or explicit `runIds` set is supplied.
- `scripts/backfillAdPulseMetricRows.ts` accepts `--workspaceId=...` and rejects broad `--userId=...` processing without workspace or explicit run selection.
- `scripts/backfillAdPulseDailyHistory.ts` accepts `--workspaceId=...` and rejects broad `--userId=...` processing without a workspace or explicit run selection.

## Legacy Bridges

Default-workspace fallback helpers are not currently allowed in production AdPulse code.

`src/__tests__/modules/adPulse/workspaceDomainScopeGuard.test.ts` scans production TypeScript so any future fallback must be documented here with a file path, rationale, explicit migration boundary, and same-owner two-workspace tests.
