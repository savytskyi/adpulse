# AdPulse financial reporting contract

This is the shared definition of every revenue figure in the app, exports, saved reports and delivered messages. [Payment semantics](payment-financial-semantics.md) covers how ledger amounts are recorded, and [the reporting calendar](reporting-calendar.md) covers date boundaries.

## Measures

| Measure | Definition | Date | API field |
| --- | --- | --- | --- |
| Gross cash | Customer charges in the payment ledger | Charge date | `grossReceived`, `{cash.gross}` |
| Refunds | Refunds in the `SETTLED` state | Refund date | `refunds`, `{cash.refunds}` |
| Net cash revenue | Gross cash minus refunds. It can be negative. | Each movement's own date | `netReceived`, core funnel `payments`, `{cash.net}` |
| Attributed revenue | Gross purchase value credited to a campaign by the selected attribution model. Refunds do not reduce it. | Purchase date, not click date | campaign `revenue`, `attribution.assigned` |
| Unassigned revenue | Purchases without a campaign row: direct sales, campaigns outside the report, ambiguous campaigns, purchases not yet processed. See [attribution models](attribution-models.md). | Purchase date | `unassignedRevenue`, `attribution.unassigned` |
| Provider-reported conversion value | What the ad platform says its conversions were worth | Provider's label | `providerConversionValue` |
| Attributed ROAS | Attributed revenue divided by ad spend | Selected range | `roas` |
| Cash-to-spend ratio | Net cash revenue divided by all ad spend | Selected range | core funnel `ratios.cashToSpend`, `{cash.toSpend}` |

With €10 of spend, €60 of attributed purchases and €80 of net cash, attributed ROAS is 6 and the cash-to-spend ratio is 8. Both are correct, and neither may be shown under the other's name. Wherever the app says only "ROAS", it means attributed ROAS. Mobile app reports use the install attribution provider's own revenue and ROAS.

## Rules

1. **No substitution.** A missing measure stays missing. Cash never fills in for attributed revenue, and provider value never fills in for either.
2. **Unavailable is `null`, shown as "n/a". Zero means a known zero.** Attributed revenue is unavailable when the workspace has never had a payment source. With a payment source and no credited sale, it is 0.
3. **Converted amounts reconcile.** With complete coverage, `assigned` equals the sum of campaign rows, the sum of daily points and the summary. In an unfiltered report, `assigned + unassigned = total` for amounts that could be converted. The campaign CSV has a separate `unassigned_revenue` row for the remainder. When a missing exchange rate affects a campaign, its revenue and ROAS are unavailable in reports that include the affected credit. In that case, `attribution.assignedIncomplete` marks `assigned` as a converted subtotal. The CSV places converted amounts omitted from incomplete campaign rows in a separate `partial_assigned_revenue` row.
4. **Filters cannot place unassigned revenue.** With an account, platform, campaign or status filter, `unassigned` and `total` are `null`. Naming every account explicitly also counts as a filter.
5. **Both sides of a ratio cover the same population.** Cash has no ad account, so an ad filter leaves it unchanged. A ratio between ads, cash and audience is `null` when a filter covers only one of its sides. This applies to `cashToSpend`, `netCashPerIntentSignal`, `costPerNetAudienceGrowth`, `netAudienceGrowthPerIntentSignal`, `netCashPerNetAudienceGrowth`, payback and cost per payer. A client must show "n/a" and must not work the ratio out itself.
6. **A sale on a day without delivery keeps its row.** The row has revenue, zero spend and no ROAS. It counts as activity, but not as delivery.
7. **An ad-level figure is `null` when a sale is known only at campaign level** and the campaign has several ads.

8. **Ratios use precise amounts and comparable coverage.** The shared policy in `apps/api/src/modules/adPulse/reportMetricPolicy.ts` serves the API and browser-filtered reports. Ratios with zero denominators are unavailable. A measured zero numerator stays zero when the denominator is positive. When some contributing rows do not measure an outcome, the whole-scope value and its ratios are unavailable, and `partialMetrics` names the affected measures. FX conversion, payment aggregation and attribution allocation retain source precision. Display formatting uses the reporting currency’s precision, and report-run CSV retains the stored numeric values.
9. **A provider failure is not a zero.** If no account in the scope returned data, totals are `null`, trend points are empty and the comparison is `null`. If some accounts returned data, their figures are shown as partial, and ratios that need the whole spend are `null`.
10. **Periods are compared only on equal coverage and equal length.** "Previous day" compares one day with the day before. For a longer report it means the previous period of the same length. If the two periods miss different accounts, or money could not be converted in one of them, the ad comparison is `null` with the warning `comparison_unavailable`. Cash reports omit deltas and change insights unless both periods have complete coverage. Missing FX is disclosed for its own period.
11. **Each payment has one path in the flow.** Its source is the attributed source, else the source on the payment record, else `not_attributed`. The links into the payments stage add up to that stage. A refund is taken from the path of its sale, even when the sale is older than the report. A link can therefore be negative. The chart does not draw such a link and says so in words.
12. **A sale has an owner only if every possible owner is known.** While another selected account on the same platform has never been read, a campaign ID without an account is ambiguous. The sale stays unassigned with the warning `attribution_incomplete`, which names the account. It is assigned after that account's first sync, or at once in a report that reads both accounts.

Campaign distribution data retains source precision for the top ten positive entries per metric. Chart labels use reporting currency precision. Use the campaign rows or attribution totals when reconciling the full scope.

## Source and coverage

Every ad report has a `provenance` object.

| Field | Meaning |
| --- | --- |
| `kind` | `live`, `preview`, `daily_snapshot`, `manual_delivery` or `scheduled_delivery` |
| `source` | `live_provider`, `saved_report_runs` (Insights) or `synthetic` (demo accounts) |
| `completeness` | `complete`, `partial`, `unavailable` or `unknown` (older runs) |
| `accountScopeKeys` | Accounts the report was asked for |
| `unavailableAccountScopeKeys` | Accounts in that scope that returned no data |
| `generatedAt` | When the source was read |
| `financialDefinitions`, `attributionModel`, `attributionModelVersion` | Versions of the rules used |

The core funnel reports ad coverage in `adData.current` and `adData.comparison` (`complete`, `partial`, `unavailable`, `not_connected`). Each stage has a `status`, and `value` is `null` when the stage is unavailable. Cash and audience have their own sources, so they stay available when an ad provider fails.

A saved report applies its campaign status filter to the headline, the campaign rows and the conversion details alike. The filter is stored in `provenance.statusFilter`.

## Finality

Completeness and finality are separate. `completeness` says whether everything could be read. `provenance.finality` says whether the figures can still change.

| Value | Meaning |
| --- | --- |
| `open` | Providers can restate the day, a rate is provisional, or data is missing |
| `settled` | The whole period was read at least 28 days after its last day, with final rates |

A complete daily snapshot is read again only in these cases:

| Reason | When |
| --- | --- |
| The provider may have restated the day | Once each at 2, 3, 5, 7, 14 and 28 days after it |
| Payments, settled refunds, coverage, attribution results or a rate used by the report changed | On the next scheduler pass, for the last 90 days. The scheduler checks resolved rate values, effective dates and publication states for the UTC dates of charges and refunds and the date labels used by ads. A repeated import of the same data leaves the revision unchanged. |
| A rate was provisional | Every 6 hours until it is final |
| The last refresh failed | After 6 hours |

- Changed figures become a **new** `daily_snapshot` run. Insights and change markers use the newest complete run for the accounts, also when it has fewer campaigns. The older run and every sent report stay as they were.
- The same figures only update `sourceCheckedAt` on the current run.
- An incomplete reading never replaces a complete one.
- One scheduler pass reads at most 3 days per workspace, newest first, and fills in missing days of the last week. A long gap takes several passes.
- A day whose snapshot holds an account that is no longer selected is left alone, because a new reading would lose that account.
- To correct a sent report, generate and send a new one.

## Exchange rates

Each movement is converted with the rate for its UTC date. Reporting dates use the workspace timezone, so the two can differ near midnight. Ad spend uses the provider's date label.

| Rate | When | Shown as |
| --- | --- | --- |
| Exact | The source published a rate for that date | No warning |
| Verified non-publication | A later publication proves the source skipped that date. The latest earlier rate, up to 7 days old, applies permanently. | No warning |
| Provisional | Nothing proves that date was skipped yet, such as today's rate. The latest earlier rate is used and never saved as that date's rate. | `provisional_fx_rate` |
| Missing | No rate within 7 days | Movement excluded, `missing_fx_rate` |
| Source unreachable | Live views treat the rate as missing. Saved and sent reports fail and are tried again. | `missing_fx_rate` |

A currency must be an active ISO 4217 code. Purchases with another code are refused when they arrive. Records from earlier versions count as a missing rate until an operator [corrects them](self-hosting.md#correct-an-unsupported-currency).

A missing rate affects only what needs it. Spend of an account without a rate is left out and the stage is `partial`, or `unavailable` if nothing could be converted. Its intent signals, cash and all other accounts stay.

A cached earlier rate is never proof that a date was skipped, so cold and warm caches give the same answer. A provisional rate can change when a rate is published or corrected. The resulting figure remains open until the report satisfies the finality rules.

## Periods

Reports accept 1 to 31 inclusive days that are not in the future. The core funnel reads the selected period and the comparison period separately, so any valid range can be compared. With comparison off, `comparisonRange`, `previousValue` and `changePercent` are `null`, and `comparisonTimeseries` is empty.

## Known limits

- A payment that the attribution worker has not processed yet counts as unassigned, with the reason `notAttributed`.
- A provider restatement later than 28 days, or changed money older than 90 days, is not noticed by itself. Live reports show it.
- Between two scheduled readings a snapshot can be behind the provider. `provenance.sourceCheckedAt` in Insights is the oldest reading among the days shown.
- `AdPulseDailyAdMetric` stores the provider's conversion value in both `revenue` and `conversionValue`. No report reads those columns. Do not use them as attributed revenue.
- Saved runs keep the figures they were created with. Older runs have no `attribution`, and their CSV status is `unknown`.

## Deployment

1. Apply migration `20261222090000_financial_reporting_contract`. It adds one table and one nullable column, and changes no existing rows.
2. Deploy the frontend before the backend, or both together. The new frontend works with the old API. The old frontend cannot read the new `comparisonRange: null`.
3. External consumers of the core funnel must move from `ratios.roas` to `ratios.cashToSpend`. New campaign CSV columns are at the end. The extra `unassigned_revenue` row has no campaign ID, so filter on `rowType` if you need campaigns only.
4. Custom report templates keep working. `{summary.revenue}` is always attributed revenue. For cash, use `{cash.net}`.

For migration `20261223090000_report_run_kind_and_completeness`:

1. Apply it before the new backend starts. It adds two enums, two nullable columns, one array column and one index to `ReportRun`, and changes no existing rows.
2. Deploy the frontend before the backend, or both together. The old frontend cannot read `summary: null` or a stage `value: null`.
3. External consumers must accept `null` for `summary`, stage `value`, `timeseries[].spend` and `timeseries[].intentSignals`. The saved report CSV has new columns at the end: `reportKind`, `dataSource`, `statusFilter`, `unavailableAccountScopeKeys` and `financialDefinitions`.

For migration `20261225090000_daily_snapshot_refresh`:

1. Apply it before the new backend starts. It adds five nullable columns to `ReportRun` and changes no existing rows.
2. Complete snapshots of the last 90 days are read once more, 3 days per scheduler pass, if their accounts are still selected. Days whose figures differ get a new run. No message is sent. Expect more provider requests during the first hours.
3. Deploy the frontend before the backend, or both together. The old frontend works out a ratio itself when the API sends `null`.
4. External consumers must accept `null` for the ratios in rule 5 and negative `flowLinks` values. The saved report CSV has the new last column `finality`. A multi-day `previousDay` comparison now returns a whole period.

## Audience lifetime value

The people directory accepts inclusive decimal `minLtv` and `maxLtv` amounts in the workspace owner's reporting currency. The directory uses the historical rate for each purchase or settled refund day in UTC, including the reporting FX service's rules for non-publication and provisional dates. It uses decimal arithmetic and rounds daily currency totals to reporting currency precision before summing them.

A person with missing FX or missing customer ledger history has an unavailable reporting value and is excluded whenever a monetary bound is supplied. The directory can still show available original-currency totals. The API returns `ltvExact` as a decimal string when a comparable value is available. The list preserves most-recent-activity ordering with an ID tie-breaker. Pass its opaque `nextCursor` with the same filters to read the next page.

## Reconciling history

Stored exchange rates are correct for the dates they carry, and the payment ledger is not affected. The outputs to check are saved runs, saved lower-level rows, exported files and delivered messages.

1. Restore a backup to a separate database and apply the migration there.
2. Run the read-only inventory and keep its output:

   ```sh
   psql "$RESTORED_COPY_URL" -v ON_ERROR_STOP=1 -f apps/api/scripts/financial-reporting-inventory.sql
   ```

   The queries list movements without a rate for their own date, saved runs from before this contract with foreign-currency sales, and lower-level rows that disagree with their campaign. The first two are candidates, not proven errors.
3. On the copy, request `/reports/summary`, `/reporting/payments` and `/dashboard/core-funnel` for each candidate's workspace, dates, accounts and attribution model. Record the saved value, new value and difference.
4. Have the finance owner approve the list of differences. Later refunds, late conversions and ad platform restatements also change results, so a difference alone does not prove an FX error.
5. After approval, generate new runs for the approved periods. Keep the original runs as a record of what was sent, and send a correction to anyone who received a wrong figure.
6. For lower-level rows, run `node dist/scripts/backfillAdPulseMetricRows.js --workspaceId=<id> --runId=<id> --force` on the copy first. It rebuilds that run's metric rows from the ad platform, so it needs working provider credentials. The rules of [repaired detail rows](#repaired-detail-rows) still apply. Repeat the inventory before you approve the same step in production.

## Repaired detail rows

A saved report keeps the figures it was saved with. Insights reads can add ad or ad set rows to a saved daily report that has none, using the current answer of the ad platform. Those rows are kept only when, per campaign, their spend, impressions, clicks, conversions, profile actions and attributed revenue add up to the saved campaign row. Otherwise the campaign keeps its saved figures without the breakdown. A figure that the report did not know stays unknown. A repair runs once; later reads do not repeat it.

Rows that an earlier version already replaced are not restored.


## Reports delivered before the metric policy change

Existing report runs and messages retain their stored amounts, ratios and provenance. To correct a delivered period, generate a new report for the same scope, dates, currency and attribution model, and identify the earlier run when sharing the correction. Reconcile against original inputs where they are still available. Live reports and newly generated runs use the current policy.

## Payment coverage

The payments API returns `availability.state` for the requested providers, reporting dates and timezone. General uses the same states in `cashAvailability`. Business, Insights and Sales use them to interpret cash. This definition also applies to the payment portion of previews and delivered briefs.

| State | Evidence |
| --- | --- |
| `no_source` | No configured provider or observed movement for the selected scope |
| `never_synced` | Configured sources exist and none have collected data |
| `unavailable` | No usable cash was measured and the entire period could not be verified |
| `partial` | Some movements could be measured, with provider coverage or FX still missing |
| `complete` | Every configured source covered the entire period and all observed movements could be converted |
| `verified_zero` | Complete coverage established that the period had zero charges and zero settled refunds |

Successful Stripe and Paddle enumerations record a half-open interval for both charges and refunds, tied to the connection generation. Adjacent intervals can cover a period together. A webhook, a failed read, an older connection's interval or an existing last-sync timestamp supplies no interval. Shopify's order and permission window, WayForPay's order-based refund lookup, and the Apple and Google notification feeds do not presently establish full cash coverage. Their converted movements remain reportable as measured subtotals.

Deploy the API and web client together. API consumers must accept `summary: null` for unavailable payments and null cash values on unmeasured funnel days. The CSV leaves its numeric cells blank and describes the period's coverage. Daily rows with no measurement have blank cash cells in the CSV. Comparison coverage is returned independently for each period. Cash deltas, cash-to-spend and cash-based trend claims require the applicable complete coverage. A refund-only period has zero charges and can have negative net cash.

### Live cash read revisions

The cash reader resolves the requested periods together, using the UTC day and currency of each charge or settled refund. It applies the request's reporting timezone, currency and provider filters throughout. If dates need a provider refresh, the reader commits the refreshed publications and non-publication evidence before opening the PostgreSQL snapshot used for conversion. Both periods, all movement pages and coverage windows then use that snapshot. A request that overlaps another committed correction may still complete from the earlier snapshot it opened. Overlapping provider fetches are ordered by when they start. A delayed fetch cannot overwrite a rate written by a later observation.

Sales JSON returns a `provenance.readRevision` token for the exported figures and resolved FX dependencies. Sales CSV includes the same token as `readRevision`. An unpinned CSV request is an independent current read. The browser sends the displayed token when exporting. If the current token differs, the API returns HTTP 409 and the browser asks for a fresh Sales read. The browser formats the figures at currency display precision, and the CSV retains exact decimal values.

A saved run or delivered brief retains the amounts, unit and cash provenance it recorded. The revision token identifies a live result and cannot retrieve a prior one. Reopen or re-export a saved run by its run ID.

### Reporting handoff

The funnel and audience views consume the workspace cash coverage contract. Payments count eligible ledger charges. Settled refunds have their own count. These counts apply even when net cash is negative or zero. See [funnel metric definitions](funnel-metric-semantics.md). Audience movement counts and identity-linked LTV retain their own coverage and measurement rules. A cash subtotal from partially covered providers cannot be used as evidence for a complete cash-to-spend or payback comparison.

### Historical units and repair

Every new saved run carries the report currency and a summary of cash measured for that exact report period. A scheduled brief can cover a wider period. It stores its own dates, currency and cash coverage alongside the original delivery copy. Historical reads and re-exports use the stored unit. A legacy run without an authoritative stored currency shows its monetary values as unavailable.

Migration `20261230090000_financial_coverage_and_precision` adds payment coverage windows, snapshot FX keys and nine-place attribution projections. The backfill restores headers and reallocates credits where the same-workspace, same-currency purchase confirms the old six-place amount. Repeated execution of the backfill changes no already repaired projection. Verify it on a restored copy and inspect any mismatched or unlinked projections against original purchases or source replays. The migration leaves the ledger, saved report figures and delivery copy intact. New daily snapshots repair eligible periods within 90 days. Beyond that window, generate an explicit replacement after reconciliation and identify the original run if a customer received it.
