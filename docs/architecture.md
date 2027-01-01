# AdPulse architecture

React serves the user interface. Express owns sessions, authorization, OAuth callbacks, incoming webhooks, reporting, and workers. Prisma and PostgreSQL store users, workspace membership, encrypted integration credentials, configuration, event records, and reporting projections. The Compose build serves the React bundle from Express. A separate migration job completes before the app starts. The React app can also be served from a separate origin. The API is in `apps/api` and the React app in `apps/web`.

```mermaid
flowchart LR
  Browser -->|same-origin API| Express
  Express -->|sessions, workspace data, reports| PostgreSQL
  Workers -->|job leases and projections| PostgreSQL
  Express -->|configured OAuth and API calls| Providers
  Providers -->|authenticated webhooks| Express
  Workers -->|workspace-configured sync or delivery| Providers
```

- **Identity and authorization.** Access sessions use JWTs, with refresh sessions tracked in the database. Workspace resolution ties API access to membership. Guests can read workspace reports. Configuration, delivery, and other owner operations have separate authorization. The operator account command creates an ordinary user and password resets invalidate access and refresh sessions. See [workspace isolation](adpulse-workspace-isolation.md).
- **Secrets and webhooks.** Keep per-instance token-encryption material and signing secrets in a secret store. Workspace integrations store encrypted provider credentials. Keep raw webhook payloads intact through ingress and apply each integration's existing signature, credential, and replay checks.
- **Processing.** Provider data is normalized into workspace-scoped records. Daily metrics, coverage records, historical report runs, payment aggregates, attribution credits, and insight snapshots have separate lifecycles. Derived exports, delivered messages, and backups also need retention policies. Schedulers use the database to coordinate work and only sync configured data sources.
- **Outbound traffic.** Self-hosted startup requires PostgreSQL. Telemetry requires explicit opt-in and credentials. Opted-in integrations, external FX rates on a cache miss, and explicit domain-rating lookups can contact their services. See [provider onboarding](provider-onboarding.md) before allowing live egress. Synthetic fixture records are generated locally.

## Feature modules

Everything about ads, revenue and audiences is in `apps/api/src/modules/adPulse`, one folder per feature. A folder holds its services, its data access and, if it has routes, usually its controller. `routes.ts` is the one list of routes. `controller.ts` handles the requests that combine features.

| Folders | Responsibility |
| --- | --- |
| `money`, `adMetrics`, `reportContract`, `syntheticData` | Rules without a workflow: exact money and exchange rates, the meaning of ad metrics, dates, ranges and data warnings, demo data |
| `workspace`, `providers` | The scope that every query needs, and what all calls to one provider share, such as API versions |
| `adAccounts`, `payments`, `socialAudience`, `organicSocial`, `conversations`, `telegram`, `smartLinks`, `mobileAttribution`, `domainRating` | One source each: its connection, sync, webhooks and stored rows |
| `events`, `attribution`, `history` | Stored events and identities, revenue credit for each touch, and what has been collected for which day |
| `reportData`, `funnel`, `audience`, `insights` | Read the stored rows and calculate the views |
| `reporting`, `reportMessages`, `delivery` | Create report runs, write their messages, and send them |
| `lifecycle`, `workspaceDeletion`, `scheduling` | Retention and provider deletion, deletion of a workspace, and the timers |

**Direction.** The folders import each other without a cycle at run time, and `moduleDependencies.test.ts` fails when one appears. In the table, imports mostly go up. When a lower module needs a higher one, the caller passes it in: `controller.ts` gives report generation to the ad accounts and the change markers. Type imports are free. `types.ts` holds the vocabulary that most features share. A helper belongs to the feature that owns its meaning, so there is no folder for common code. Code that knows nothing about AdPulse data, such as locks, encryption and provider requests, is in `apps/api/src/lib`.

## Financial calculations

Each rule has one owner, and the other modules call it. The definitions are in [payment semantics](payment-financial-semantics.md) and the [reporting contract](financial-reporting-contract.md).

| Rule | Owner |
| --- | --- |
| Parsing, rounding and adding amounts, currency codes | `money/paymentMoney.ts`, `money/reportCurrency.ts` |
| Exchange rates and whether one is final | `money/fxRateService.ts` |
| The refund state of a payment | `payments/paymentRefundState.ts` |
| Gross, refund and net totals per day | `payments/paymentDailyAggregationService.ts`, read through `paymentReportingService.ts` |
| Credit of a payment to campaigns | `attribution/attributionModels.ts` and `attributionCredits.ts` |
| Attributed revenue in a report | `reportData/attributedRevenue.ts` |
| Ad spend per day | `reportData/dailySpendRows.ts` |

Provider modules only translate a provider's payload into these terms.

## Background jobs

`server.ts` starts every worker in the API process, and any number of API processes can run. Each worker is a timer that asks for a lease in PostgreSQL (`lib/schedulerLock.ts`) and does nothing if another process holds it.

- A worker renews its lease while it runs. If it loses the lease, its abort signal fires, and database writes check that the lease is still held.
- The timers for sync, reports and data lifecycle are in `scheduling`. The attribution worker is with the queue it empties, in `attribution`.
- Scheduled report writes check the lease inside the transaction. Daily snapshot publication and refresh also compare the current complete run and its refresh revision with the values observed before fetching data. Provider requests run outside these transactions. An interrupted worker can leave an unpublished run in `RUNNING`.
- A claimed report delivery settles through its own attempt record, even if the worker has lost the report lease. Rejected sends can be retried. Sends with missing confirmation go to the ambiguous state to avoid automatic duplicates.
- The payment sync scheduler discovers connected integrations, checks workspace access, and passes its cancellation signal to the provider's recent sync. Structured sync logs can include counts of stored payments and refunds.
- Payment webhooks coordinate retries through provider event claims or, for mobile payment callbacks, a lease on the event.
- The synthetic demo runs only the data lifecycle worker.

## Reporting

`ReportingService` is the entry point for controllers, schedulers, and scripts. It composes the parts below and holds no calculations.

The parts are in `reportData`, and generation is in `reporting`.

- `ReportDataReader` reads spend, conversion, and coverage rows. Attribution, audience, and Telegram reporting receive only its daily spend method.
- `attributedRevenue.ts` reads payments in timestamp and ID order. It loads conversion credit and legacy purchase matches for each payment batch, converts each payment at its applicable FX rate, and adds credits at the day, hour, or entity level required by the report. Missing FX remains separate from measured amounts so reports can show incomplete revenue.
- `reportReadContext.ts` resolves the scope, dates, currency, and coverage that every view needs.
- `reportReadModels.ts`, `reportBreakdown.ts`, `reportConversionBreakdown.ts`, and `reportHourly.ts` are functions that each build one view.
- `ReportGenerationService` creates and stores report runs. Delivery is passed in, so generation does not depend on a channel.

## Insights

Insights are calculated in the request that asks for them, on the API's main thread. There is no job or worker thread.

- `ReportHistoryReader` reads the saved daily reports. It drops replaced runs before it reads any rows, reads the rows in small batches, and keeps them for the change markers of the same request.
- Every request reads the current rows and hashes them together with the settings and the date. The stored result (`DailyInsightSnapshot`) is used only if its hash is the same. Changed rows and settings therefore need no separate invalidation. When past days are read from the providers again is a different question, answered by `reportContract/snapshotRefreshPolicy.ts`. Also, an older request that finishes last cannot replace a newer answer.
- Requests in one process that arrive at the same hash at the same time share one calculation. A failed calculation stores nothing.
- Long steps go through `eventLoopTurns.ts`, which lets waiting requests run about every 15 ms. A single step can still take longer. A new step that loops over all rows needs its own pause.

A worker thread is a possible later optimization, if measured CPU-bound work justifies it. See [engineering decisions](engineering-decisions.md#7-expensive-insights-calculations).

## Boundaries of the audience sources

- `apps/api/src/modules/adPulse/socialAudience` has one service per responsibility: `MetaAudienceAuthService` owns OAuth and tokens, `AudienceMetricsService` reads and stores metrics, and `connectionsOverview.ts` builds the overview. `SocialAudienceService` receives them and owns source selection and disconnect.
- A provider result is stored only if the connection still exists, and a token is marked for reconnect only if it is still the token that failed. `connectionGuards.ts` holds both checks. A slow sync therefore cannot undo a disconnect or a new sign-in.
- `workspace/subscriptionAccess.ts` asks the installed edition whether a workspace has access, see [Editions](#editions). In this repository the answer is always yes.

## The web app

Pages in `apps/web/src/pages` load their data and arrange sections. Sections are in `components`, with one folder per page. There is no global store: the session and the workspace are React contexts, and the rest is state of the page that shows it.

- Every change to an integration goes through `useIntegrationActionRunner`. It blocks guests, shows progress, ignores an answer for a workspace that is no longer open, and reports a failure. One hook per section (`usePaymentIntegrationActions` and others) names its requests and messages.
- `useSelectionDrafts` shows a changed account selection at once and saves it afterwards, one save at a time.
- Each settings form is a component with its own state. `SettingsPage` mounts them again for another workspace, so no input or late answer crosses over.

The stylesheet entry point is `apps/web/src/styles.css`. It loads tokens, layout and shared controls before page and component styles. Keep feature-specific responsive and theme rules with the component they affect. Report tabs load after shared report layout because their styles refine the same panels and charts.

### Reports

The server owns financial calculations. The browser decodes Sales, funnel, report trends, report summaries, and saved-run lists before rendering them. It also checks Smart Page editor details, public rendering, and analytics responses. Payment, refund and attribution figures are shown as received. The client adds up ad metrics again when a person filters or focuses campaign rows that it already has.

The selected workspace owns the report session. The page carries the date range and filter choices. Report settings supply the default calendar, and an opened saved run supplies its own dates and currency. Account selections are resolved against connection options, with historical scope retained for saved runs. Audience and payment filters derive their request scope from the relevant connection list. Changing the workspace, tab, or request scope cancels affected reads and discards late results.

`apps/web/src/lib/reportTabData.ts` lists the datasets each Reports tab loads. Sales owns its ledger reads, retries, and CSV export, including whether the WayForPay breakdown needs its own read. Sales and saved history use the small status response for the header. Opening a saved run loads its full detail.

## Editions

This repository is the complete application. A commercial edition can add to it when it is built, through two small interfaces. There is no plugin loader and nothing is discovered at run time.

| | API | Web |
| --- | --- | --- |
| Interface | `apps/api/src/serverExtension.ts` | `apps/web/src/webExtension.ts` |
| Start | `startServer(extension)` | `renderAdPulse(extension)` |
| Exports for an edition | `apps/api/src/extension.ts` | `apps/web/src/extension.ts` |

An API extension can set the entitlement policy, give people access to workspaces, add routes, refuse requests before every route, name webhooks that need the raw body, check its own configuration, run startup work and workers, and receive product events and signups. A web extension can add pages in the app and outside it, account links, settings panels, a notice above every page, the text for missing access, and a telemetry sink.

- The extension is fixed when the process starts. A second one is refused, and its policy object is frozen.
- `ADPULSE_DEPLOYMENT=hosted` without an extension stops the server. Otherwise a wrong build would give paid access away. A value that is neither `self-hosted` nor `hosted` stops every start, the maintenance and every operator command before the database is opened (`assertDeploymentMode`, `exitOnDeploymentProblem` in `src/scripts`, and `prisma.config.ts` for plain Prisma commands).
- An edition imports only the two `extension.ts` files. They export what an edition uses today, and code that only one edition needs belongs in that edition.
- An access check names its purpose: `connect` (authorize a provider and choose its accounts), `import` (collect its data), `read` (stored reports and exports) or `use` (everything else, and the default). The community policy allows all of them. Disconnecting, deletion and provider lifecycle events never need access.
- `ProviderSyncCompletion` holds the first complete sync of each provider in a workspace. It is written in the transaction that stores the last data of that sync, so data and record exist together or not at all, and it never changes afterwards. A complete sync covered the whole requested period, even if the provider had no rows. Partial, failed, demo, Stripe test-mode and Paddle sandbox syncs leave no record. An edition may derive decisions from it. `onProviderSyncCompleted` is only a nudge after the commit and can be lost.
- `OwnerTrial`, `MemberDigest`, `ReportBrand`, `ClientReportProfile`, `ClientReport`, `ClientReportShare`, `AlertPolicy`, `Incident`, `IncidentEvent`, `IncidentNotice`, `SpendBudget`, `WorkspaceCost`, `WorkspaceCostSettings` and `DerivedResult` belong to editions. This repository only defines the tables and never adds a row. It deletes the digest choice and the brand with the account, removes a deleted person from incidents, deletes incidents together with the provider data that they quote, and deletes every `DerivedResult` with the ad or payment data of its workspace. A `ClientReport` holds figures of its run, so it is deleted with the run.
- `takeOperatorAlerts` lets an edition with its own alerts receive the urgent findings of a delivered report. When it answers `true`, the core sends no urgent alert for that report. Without it, for a workspace that the edition leaves alone, and after a failure, the core alerts as always.
- A workspace has one owner and read-only guests. `grantedAccess` lets an edition add access for other people. The core asks it for every request and for the list of workspaces, and keeps the answer nowhere. `canWrite` means work in the workspace. Members, workspace settings, disconnecting a provider and every deletion stay with the owner (`requireWorkspaceOwner`), whatever the edition answers. In this edition only the owner can write, so both checks give the same result.
- `WorkspaceGrant`, `WorkspaceGrantInvitation` and `WorkspaceGrantEvent` belong to editions too. This repository only deletes them with the workspace or the account.
- `ClientPortal`, `ClientPortalNote`, `ClientPortalDomain` and `ClientPortalSession` belong to editions as well. Closing a workspace deletes the page, its hostname and its sign-ins at once, and the notes with the rest of the rows.
- `memberRoutes` of a web extension are for signed-in people who may have no workspace. They stand outside `/app`, and the core loads no workspace for them.
- `ConnectionInvitation` and its steps belong to an edition too. Such an invitation asks a person outside a workspace to connect accounts of their own, and never makes them a member. The rows are deleted with the workspace and with the account of the recipient. They hold digests of the link and of the OAuth state. Between the sign-in and the choice of accounts, a step also holds the sign-in, encrypted. It reaches the workspace only together with the chosen accounts, and `importedAccountIds` limits every later listing and import to them.
- The daily import collects every account that an advertising sign-in lists, so that a later choice has history. A connection made with `importsSelectedOnly` collects only the chosen accounts and selects none by itself. An ordinary sign-in by the owner sets it back.
- Providers send every sign-in back to `/app/integrations`. A web extension can claim a callback that it started with `resolveIntegrationCallback`. The integrations page completes all others.
- An account menu link of a web extension can name `minWorkspaces`, for pages that make no sense with one workspace, and `isVisible`, for pages that depend on the access to the selected workspace.
- The API answers missing access with the code `ENTITLEMENT_REQUIRED`. The web app reads the code and never the message.
- The database schema and all migrations are here, including the tables that only a commercial edition fills. Both editions therefore run the same migrations on the same database.

## Decisions

- **One process, divided into folders.** The folders share a database and a deployment, and one acyclic order. That keeps transactions across features simple. The cost is that a boundary is a convention with one test, and nothing stops a module from reading another one's table.
- **PostgreSQL leases instead of a queue.** Schedulers and provider limits coordinate through database rows. A self-hosted installation then needs one database and no broker. The cost is polling, and a throughput limit that suits reporting rather than event streaming.
- **At most one uncertain delivery.** A message without a clear answer from the provider is recorded as ambiguous and is not sent again, because a duplicate report is worse than one to resend by hand.
- **A tracked Prisma client.** The generated client is committed so that a schema change shows its effect on types in review. `db:generate:check` fails when the two differ.
- **Two packages without a workspace root.** The API and web app build and lock their dependencies separately. The browser imports pure source modules for conversion outcomes, report metrics, audience movement, and campaign interpretation. `apps/api/src/modules/adPulse/accountInterpretationPolicy.ts` owns the shared scoring, KPI selection, and narrative. The API wrapper caches repeated campaign evidence within one interpretation. The browser wrapper decides when a campaign name counts as evidence. Shared policy modules have no server or persistence dependencies. Vite allows the four files explicitly and the Community and Cloud Docker builds copy them alongside the web sources.
- **Old names.** `AD_PULSE_*` variables, `/api/ad-pulse` paths and some migration names predate the consolidation. They stay, because existing installations depend on them. New variables use `ADPULSE_*`.
