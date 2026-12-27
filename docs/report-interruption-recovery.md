# Interrupted scheduled report runs

The report scheduler reconciles unfinished attempts when it acquires the reporting lease. A run created under an earlier lease moves from `RUNNING` to `INTERRUPTED` with a completion timestamp. The scheduler records the count in the `scheduled_report_runs_interrupted` warning. The saved summary, provenance, campaign and metric rows, and snapshot revisions stay attached to the original run ID. Published history, report preview, export and resend continue to use published runs.

The lease lock fences report writes and recovery in PostgreSQL. A worker that resumes after takeover cannot publish its old run or advance the schedule. The delivery ledger retains its own slot and channel receipts. A confirmed delivery remains confirmed even if the worker loses the reporting lease before recording the report outcome. A later poll can settle the schedule from that receipt without sending the channel again. An unconfirmed send becomes ambiguous under the existing delivery policy. Before a delivery ledger entry exists, the normal schedule determines whether that slot is still eligible for another attempt.

Recovery runs on the first successful scheduler poll after lease release or expiry. The default lease is 30 minutes and the default poll interval is 15 minutes. A scheduler must be enabled and able to obtain the lease. The scheduler also recognizes older `SCHEDULED_DELIVERY` rows, whose kind identifies the worker. Older `DAILY_SNAPSHOT` rows have no lease owner and can come from either a worker or request-driven history maintenance. Those rows require operator review.

## Reproduction and verification

Run from `apps/api` with the PostgreSQL server tools on the path (or set `PG_BIN`).

```sh
npm run test:integration -- --runTestsByPath src/__tests__/integration/reportingCompleteness.test.ts
```

The test runner provisions and removes a native PostgreSQL cluster on a private Unix socket. The interruption test forks a report worker, waits for its real run to be committed with a null message and zero delivery receipts, then sends `SIGKILL`. The unexpired lease excludes a peer. The test expires the lease in the disposable database to exercise takeover without waiting 30 minutes. Before the fix, the takeover poll left the same row `RUNNING` with no completion time. After the fix, the poll records `INTERRUPTED`, preserves the stored report, and leaves the same terminal row after a second poll.

A separate test resumes a superseded worker after the replacement has published a newer successful snapshot. The database rejects the stale write. The test compares the saved rows and provenance before and after recovery for both runs. Another test completes an in-flight send across lease takeover and verifies one send, one confirmed receipt, and a successful replacement run on the next poll.
