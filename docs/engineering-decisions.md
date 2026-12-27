# Engineering decisions

AdPulse combines ad spend, payments and audience data from providers that answer late, partially or twice. This page explains the main design decisions, their costs, and the code and tests behind them. See [architecture](architecture.md) for the structure.

```mermaid
flowchart LR
  Web[React app] --> API
  Cloud[Cloud extension] -.->|typed contract| API
  subgraph Process[One Node.js process, any number of replicas]
    API[Express routes] --> Modules[Feature modules]
    Workers[Timers] --> Modules
  end
  Modules <-->|transactions, leases, delivery ledger| DB[(PostgreSQL)]
  Modules <-->|OAuth, reads, messages| Providers
```

## 1. A modular monolith

Disconnecting an ad account clears credentials, deselects accounts, updates the report scope and invalidates stored insights. In one database that is one transaction. Services with separate databases would lose that transaction and need another way to coordinate, for example an outbox with idempotent consumers, a pending state or a saga, depending on which intermediate states are acceptable. Services that share a database could keep the transaction, but would stay coupled through the schema.

The code is divided into feature folders whose runtime imports must not form a cycle. [A test](../apps/api/src/__tests__/modules/adPulse/moduleDependencies.test.ts) builds the import graph and fails if one appears.

**Cost:** the test checks imports, not table ownership. The API and the workers also share CPU (see section 7).

## 2. PostgreSQL as the coordinator

Every replica runs the same timers. A worker first takes an expiring [lease](../apps/api/src/lib/schedulerLock.ts), which is a database row, and renews it while it works.

A lease alone is not safe: a paused process can wake up after another one took over, before its own timers notice. Attribution, daily history, payment totals and audience metrics therefore commit through `commitWithLease`. It locks the lease row with `FOR SHARE` in the same transaction as the write and checks the owner. A stale worker writes nothing, and a takeover waits for a commit in progress. [Tests](../apps/api/src/__tests__/integration/operationalReliability.test.ts) cover both cases.

A broker would add a second system to operate and would still need this check, because the results are in PostgreSQL.

**Cost:** polling delay, and throughput that suits reporting rather than event streaming.

## 3. Stale responses cannot restore credentials

A token refresh can start, the user can disconnect, and the provider can then return a valid token. Saving it would silently undo the disconnect.

Provider requests run outside transactions, so each result is checked against current state before it is stored:

- **Ad platforms** have a `credentialRevision`. Connecting, refreshing and disconnecting increment it. [A refresh](../apps/api/src/modules/adPulse/adAccounts/platformCredentialRefresh.ts) is saved only if the revision and status are the ones it started from.
- **OAuth callbacks** consume their state before the code exchange and record an attempt ID. A disconnect or a newer sign-in removes that ID, and the late result is rejected.
- **Audience sources** [compare the stored ciphertext](../apps/api/src/modules/adPulse/socialAudience/connectionGuards.ts). Each encryption uses a random IV, so equal ciphertext means that the credential was not replaced.

An old "unauthorized" answer cannot flag a newer connection either. [The tests](../apps/api/src/__tests__/integration/concurrencyWorkflows.test.ts) hold a provider response open, disconnect or reconnect, and then release it.

**Cost:** some valid responses are discarded, and each new integration must apply a guard.

## 4. Financial correctness

- **Currencies.** Amounts are stored as decimals in their original currency. Each view converts charges and refunds in decimal arithmetic using their own UTC dates, then aggregates the converted values before formatting the totals. A missing rate excludes the movement and raises a warning.
- **Refunds.** Only settled refunds reduce cash, on the refund date. An older provider notification [cannot overwrite a newer one](../apps/api/src/modules/adPulse/payments/paymentRefundState.ts), because the order check is part of the `UPDATE`.
- **Delayed conversions.** Daily snapshots are read again up to 28 days later. Changed payments, attribution or rates also trigger a refresh, for 90 days. Changed figures create a new run, and reports that were already sent stay as they were. [Tests](../apps/api/src/__tests__/integration/historicalCorrectness.test.ts) cover late sales, refunds and restatements.
- **Attribution.** [Credits](../apps/api/src/modules/adPulse/attribution/attributionCredits.ts) are differences between rounded running totals, so they always add up to the purchase. Revenue without a provable campaign stays unassigned.

[One test](../apps/api/src/__tests__/integration/attributionPipeline.test.ts) sends the same €305 of purchases through all five models. Their campaign credits differ, but in each one assigned plus unassigned revenue, the CSV export and gross cash equal €305.

**Cost:** attributed revenue is gross and net cash is not, so the two differ by design. The [reporting contract](financial-reporting-contract.md) names each measure.

## 5. Missing is not zero

Values that could not be read are `null`, and reports carry a completeness state:

| Situation | Spend | Status |
| --- | --- | --- |
| The provider confirms no activity | `0` | `complete` |
| One of two accounts fails | The known part | `partial`, without a cash-to-spend ratio |
| All accounts fail | `null` | `unavailable`, while cash is still shown |

If a later page of a result fails, the pages before it are not counted. An incomplete snapshot never replaces a complete one. [The completeness tests](../apps/api/src/__tests__/integration/reportingCompleteness.test.ts) check each row of this table through the HTTP API.

**Cost:** every consumer has to handle `null`.

## 6. Scheduled delivery

A crash between sending a message and recording it leaves an outcome that the database cannot know. The [delivery ledger](../apps/api/src/modules/adPulse/delivery/scheduledReportDelivery.ts) has one row per workspace, time slot and channel, and reserves the attempt before sending.

| Outcome | Next step |
| --- | --- |
| The provider confirms | `DELIVERED` |
| The destination is unavailable, or the provider clearly rejects the message | `RETRYABLE`, after a backoff and within the slot's retry window |
| Timeout, server error, lost connection, crash, or a message sent in part | `AMBIGUOUS`, never resent automatically |

If email is rejected after Telegram succeeded, only email is retried. [Tests](../apps/api/src/__tests__/integration/concurrencyWorkflows.test.ts) cover partial delivery, concurrent workers and an abandoned attempt.

**Cost:** an ambiguous report may never have arrived, and a person has to decide whether to resend it. We preferred that to duplicates.

## 7. Expensive Insights calculations

Insights compares daily campaign rows inside the API process. A large history used to block other requests. [The current path](../apps/api/src/modules/adPulse/insights/service.ts) does less work and gives way more often:

- It skips replaced report runs before loading rows, and loads the rest in small batches.
- It finds rows through an index in memory instead of scanning the history for each entity.
- It [pauses](../apps/api/src/lib/eventLoopTurns.ts) between steps once about 15 ms are used up.
- It hashes the stored rows, the settings and the date, and uses a stored result only if the hash matches. A correction in those rows therefore needs no separate invalidation rule.
- Identical simultaneous requests in one process share a calculation.

The evidence counts work instead of time, because timings depend on the machine. [One test](../apps/api/src/modules/adPulse/insights/execution.test.ts) grows the history from 20 to 80 campaigns and requires that reads per row grow by less than half. Others check that pauses do not change the result, and that [five simultaneous requests calculate once](../apps/api/src/__tests__/integration/insightsExecution.test.ts). There is no latency benchmark in this repository, so we claim no speedup.

The hash only answers whether a stored result still fits the rows in the database. It cannot notice that a provider has changed its figures. When a past day is read again is decided by the [snapshot refresh policy](../apps/api/src/modules/adPulse/reportContract/snapshotRefreshPolicy.ts) from section 4. A refresh that changes the rows then changes the hash.

A worker thread remains a possible later optimization, if measurements show that CPU-bound work still delays other requests. If the main thread loads the rows, it still has to decode and copy them. A worker that reads the database itself avoids that, but needs its own database client and connections.

**Cost:** a stored result still requires reading and hashing the rows, and a single long step can exceed 15 ms.

## 8. One implementation for Community and Cloud

This repository is the complete application. Cloud adds hosted-service features through two typed interfaces, [`ServerExtension`](../apps/api/src/serverExtension.ts) and [`WebExtension`](../apps/web/src/webExtension.ts). They cover access rules, extra routes and pages, configuration checks and telemetry. Reporting and financial code is not forked.

The extension is passed in at startup and cannot be replaced afterwards. Hosted mode without an extension [refuses to start](../apps/api/src/__tests__/serverExtension.test.ts), because falling back to Community rules would grant paid access for free.

**Cost:** the exported modules are a compatibility surface. A runtime plugin system would be more flexible, but there is only one known consumer.

## 9. Schema and migrations stayed in place

Extracting the Community edition changed no existing migration. Tables that only Cloud fills are still in the shared schema.

Existing databases record which migrations they have applied. Splitting that history would have added a data conversion to a code reorganization. Keeping it gives both editions one upgrade path. [The upgrade test](../apps/api/src/__tests__/integration/concurrencyLegacyUpgrade.test.ts) applies the migrations to an older schema with data, interrupts the backfill, and checks that it resumes without repeating finished work.

**Cost:** self-hosted installations have a few empty tables, and some names are historical.

## 10. Limitations and rejected alternatives

- Provider behavior is tested with simulated responses. The live check of this release is [still open](provider-support.md).
- Provider changes after 28 days, and changed money older than 90 days, do not refresh saved snapshots.
- Insights with audience-growth goals can repeat requests to an audience provider for the same days.
- The migration that adds the index on `ReportCampaignRow` blocks writes to that table while the index is built.
- Module boundaries do not isolate failures. A crash stops that replica's API and workers.

| Rejected | Reason |
| --- | --- |
| Microservices | Dividing the data between services would split transactions that belong together, without a scaling need that we have measured |
| Message broker | Another system for each self-hosted installation, and stale workers would still need a check |
| Retrying every failed delivery | Duplicate reports |

## Reproduce the evidence

```sh
cd apps/api
npm run test:unit
npm run test:integration
```

The integration suite starts a disposable PostgreSQL server and applies every migration. See [verification](verification.md) for prerequisites and the [CI workflow](../.github/workflows/ci.yml) for the automated checks.
