# AdPulse concurrency guarantees

Ad connection changes are serialized by workspace. OAuth callbacks consume their pending state before exchanging the code. A disconnect or a newer OAuth start invalidates the outstanding callback. Provider discovery completes before the transaction that saves credentials, applies the account listing, updates report scope, and invalidates insight snapshots. Account selection and report settings use the same workspace lock. Provider requests run outside database transactions.

Ad token refreshes share an in-process request and use a PostgreSQL scheduler lease across replicas. A refresh can only replace the credential revision and connection status it read. Provider auth errors and account listings are also checked against the connection they used. Organic Social, YouTube, Meta audience and Slack compare the stored encrypted credentials before they apply a delayed token refresh or a source listing. No delayed audience result reconnects a source that was disconnected.

## Losing a scheduler lease

Attribution, daily history, payment totals and audience metrics commit through `commitWithLease`. It locks the lease row with `FOR SHARE` in the same transaction as the write and checks the owner and expiry. A worker that was paused and has been replaced gets `SchedulerLockLostError` and writes nothing. A takeover waits for a commit that has already started. The abort signal still stops provider requests early, but it is not what protects the data. Purchases, webhooks and other work outside a lease are unaffected.

## Daily history collection

`AdPulseCollectionState` has one row per stage (`ads`, `audience`, `payments`) and scheduled day. A run that ended is not the same as a run that collected everything:

| Status | Meaning |
| --- | --- |
| `RUNNING` | An attempt has started. If its process died, the next worker that gets the lease starts the next attempt. |
| `INCOMPLETE` | The attempt ended, and `pendingTargetIds` are missing. A failed stage keeps its previous targets. |
| `COMPLETE` | Every target that can be collected was collected. |

Retries collect only the pending targets. They wait 15 minutes and double up to 4 hours, for at most `ADPULSE_HISTORY_SYNC_MAX_ATTEMPTS` attempts per day. An account that must be reconnected is reported as incomplete in Integrations and is not retried. Alert on `adpulse_history_checkpoint_age` at warning level and on `adpulse_history_stage_finished` with `retryStatus: exhausted`. The table keeps error codes only, never provider messages.

## Refresh tokens in several tabs

Tabs share one refresh cookie, and each refresh replaces it. Rotation stays single use: one request wins, and a used token never returns tokens again. A request that loses to a rotation in the last 30 seconds gets `409`, and its response leaves the cookie alone, because the browser may already hold the replacement. Any other invalid token gets `401` and the cookie is cleared. The web app takes a browser lock (`navigator.locks`) before it refreshes, so tabs take turns. Without that API it retries after `409`. Access tokens are never passed between tabs.

## Scheduled brief delivery

The report scheduler records abandoned generation attempts as interrupted after it acquires the reporting lease. See [interrupted scheduled report runs](report-interruption-recovery.md).

PostgreSQL records one row per workspace, local schedule slot, and channel. Daily slots use the local date. Weekly slots use the local week. The report's original scheduled time anchors its date range on retry.

| Outcome | Meaning |
| --- | --- |
| `PENDING` | The slot includes this channel and a worker can claim it. |
| `SENDING` | A worker reserved an attempt before dispatch. |
| `DELIVERED` | The destination provider acknowledged the send. |
| `RETRYABLE` | The destination was unavailable, or the provider definitively rejected the attempt. The scheduler retries after the configured backoff. |
| `AMBIGUOUS` | Delivery could have occurred. A lost response, interrupted Telegram chunk sequence, or abandoned reservation requires manual review. |

The scheduler retries eligible unfinished daily slots for up to 24 hours and weekly slots for up to seven days. It uses `AD_PULSE_REPORT_FAILURE_BACKOFF_MS` for retries, with a default of 15 minutes. A confirmed or ambiguous channel is excluded from automatic sends for that slot. Disabling scheduled briefs or removing a channel prevents further scheduled attempts for it. Manual sends and explicit resends start a separate delivery. If you manually resend an ambiguous delivery, the recipient might receive a duplicate. Scheduled attempts and their reason codes are available in `ScheduledReportDelivery`, and the scheduler logs channel outcomes. There is no exactly-once guarantee.

### Report scope

The saved accounts and platforms are never changed by a disconnect, a failed refresh or a deselected account. Before a slot is reserved, the scheduler resolves the saved scope:

| Saved scope | Accounts | Result |
| --- | --- | --- |
| Named accounts or platforms | All available | The report is sent. |
| Named accounts or platforms | Any unavailable | Nothing is sent. No other account is added. The log has `scheduled_report_scope_unavailable`. |
| All selected accounts | One needs to be reconnected | The report is sent and marked partial, with the account named. |
| All selected accounts | None available | Nothing is sent. |

`GET /reports/config` returns `scopeStatus` with the unavailable accounts, the reason for each, and `blocksScheduledDelivery`. Report settings show the same status. The user can reconnect the account, use only the available accounts, or report on all accounts. The scheduler checks again after the failure backoff, so a repaired scope is delivered in the same slot if the retry window is still open.

## Deployment and historical credits

`npm start` uses a PostgreSQL session advisory lock to serialize migrations and attribution backfill across replicas. Use a direct PostgreSQL connection for release maintenance. Replicas share a release key derived from the bundled migrations and optional `ADPULSE_RELEASE_ID`. A successful migration step is recorded before backfill starts. Backfill commits one purchase at a time, so a failed restart resumes only the remaining purchases. Deployment waits for the backfill to finish by default.

Use `node dist/scripts/backfillPurchaseAttributionCredits.js --status` in the migration image to see the remaining count, optionally with `--workspaceId=<id>`. `ADPULSE_ATTRIBUTION_CREDIT_BACKFILL_LIMIT` caps work on one startup. If the limit leaves purchases outstanding, startup exits and reports the count. `ADPULSE_SKIP_ATTRIBUTION_CREDIT_BACKFILL=true` permits startup with an incomplete backfill and records the remaining count in `ReleaseMaintenance`.

## Verification

Run the focused suite with the disposable PostgreSQL runner used by CI. It provisions the cluster, generates Prisma, applies migrations and cleans up on exit. See [verification](verification.md) for prerequisites.

```sh
npm run test:concurrency:postgres
```
