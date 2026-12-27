# AdPulse payment financial semantics

The names and rules for reported figures are in the [financial reporting contract](financial-reporting-contract.md).

## Financial invariants

- The cash ledger represents customer charges and settled refunds in the currency in which each amount was recorded. Cash net is gross less refunds. Gross includes any tax collected in the charge. The cash net calculation excludes fees, payouts, exchange gains and attributed conversion values from its inputs. A refund without a matched charge can legitimately produce negative cash net for its date range.
- Providers supply positive charge and refund magnitudes. Native amounts are decoded at ingestion and stored as decimal major units with up to nine fractional places. Stripe also retains the original API integer for deterministic repair. The database enforces currency shape, nonnegative ledger amounts and known refund states for new writes.
- Refunds contribute to cash only in the `SETTLED` state. Pending, failed, canceled and unknown refunds contribute neither value nor count. Each integration and provider refund ID identifies one ledger row. A newer authoritative observation supersedes an older one. A reversal restates the previously reported refund balance.
- Cash reports group by workspace calendar date and convert each charge or settled refund with the rate for its own UTC date. They multiply and aggregate in decimal major units at source precision. The API includes exact decimal strings and the CSV exports those decimal values. Currency formatting rounds the displayed total using the currency's standard precision. Unavailable rates exclude the affected movements from all views and generate a warning. A full refund on a different FX date can have a different converted value from its charge.
- A payer is a resolved workspace person with identity evidence, or an external customer scoped to the provider integration. Profiles synthesized from a payment ID do not establish a payer. Unidentified payments are counted separately. Payers can appear in more than one day or source, so distinct counts are recomputed for the range and the Other sources bucket.
- The report presents the ten largest sources by signed net and groups the rest, including any refund-only rows, under Other sources. The API reports the number of sources in that bucket. A source's signed net divided by the full signed report net determines its share. Zero net makes the percentage unavailable. Negative contributions may produce negative shares and individual shares can exceed 100%. Daily source rows are available through `includeSourceContributionPoints=true`.
- Attributed purchases and purchase credits represent gross purchase value under a selected attribution model. Stored conversion headers and credits retain nine decimal places. Stored credits allocate the remainder deterministically. Reporting converts the exact payment ledger amount and allocates it using the attribution weights before aggregation, with equal weights for linear attribution. The cash funnel uses the ledger and can label cash by attribution evidence. Ad-platform conversion value is a separate measure. The campaign CSV carries attributed revenue and provider conversion value in different columns.

- Person revenue is computed from linked purchases and settled refunds. A mixed-currency person has no single native-currency LTV. Audience-wide LTV cards aggregate only values in the selected native display currency.

## Provider evidence and historical exposure

| Provider | Current ingestion | Historical records to inspect |
| --- | --- | --- |
| Stripe | Capture and refund integers use Stripe charge currency rules, including ISK and UGX compatibility and HUF/TWD charge units. Refund webhooks retrieve the current refund from Stripe. Sync revisits old unresolved refunds. Existing webhook endpoints are upgraded on sync when the API key permits it. [Currencies](https://docs.stripe.com/currencies) · [Event types](https://docs.stripe.com/api/events/types) | Legacy JPY and other Stripe zero-decimal records with reproducible wire amounts can be corrected automatically. Historical status metadata identifies unsettled refunds, though old snapshots may require a current Stripe read. Rebuild linked purchases, credits, person LTV and daily metrics. |
| Paddle | Billing totals are integer minor units. Adjustment snapshots use provider update time, retain nonapproved states, and count approved refund amounts. The cash transaction and its purchase and person links are written together. [Currencies](https://developer.paddle.com/concepts/sell/supported-currencies/) · [Adjustments](https://developer.paddle.com/build/transactions/create-transaction-adjustments/) | Pending adjustments previously reduced net. Compare past adjustments with a full provider sync, especially where a later rejection was previously skipped. |
| Shopify | Gross uses the original amount and currency on financially paid orders. Refunds sum successful refund transactions in the recorded currency. Line-item adjustments and pending or failed transactions provide no evidence of returned cash. Refreshes can include older orders changed recently. [Refund](https://shopify.dev/docs/api/admin-graphql/latest/objects/Refund) · [Transactions](https://shopify.dev/docs/api/admin-rest/latest/resources/transaction) | Legacy refunds could be derived from line items or mismatched currencies. Some old payloads retain only transaction IDs and require authoritative replay to establish status and amounts. Cash records remain order-grained, so effects of edited or split captures require transaction-level review. |
| Apple App Store | Signed App Store transaction prices are milliunits. Prorated refunds use the refund percentage, family revocations are excluded, and a refund reversal supersedes an older notification. [Price](https://developer.apple.com/documentation/appstoreserverapi/price) · [Revocations](https://developer.apple.com/documentation/appstoreserverapi/revocationpercentage) · [Notifications](https://developer.apple.com/documentation/appstoreservernotifications/notificationtype) | Earlier ingestion rounded prices to cents, could treat family revocation as a refund, and treated partial refunds as full. Recovery requires signed transaction and notification history where raw evidence is missing. |
| Google Play | The Orders API provides paid totals in whole units and nanos, stable order IDs, and processed partial and full refund history. Catalog entries supply product labels. A void notification can load the order before the purchase notification arrives. [Orders API](https://developers.google.com/android-publisher/api-ref/rest/v3/orders) | Earlier ingestion inferred gross from list or catalog prices and inferred full refunds from void notifications. Different Pub/Sub messages could duplicate refunds. Authoritative replay can replace stale refund rows for the same order. Check older purchase rows without a stable order ID separately. |
| WayForPay | Amounts are decimal major units. `CHECK_STATUS` provides the cumulative returned amount for each order. Pending refunds preserve previously confirmed amounts, and voids do not establish cash. WayForPay's cumulative total is anchored to the first recorded refund date for that order. [Status API](https://wiki.wayforpay.com/en/view/852117) · [Status codes](https://wiki.wayforpay.com/en/view/852131) | Earlier records could infer a full refund from the gross order amount or classify an in-progress refund as returned cash. Refresh against `CHECK_STATUS`. Historical shared merchant attribution identities require a separate review before merging or splitting any profiles. |

The migration classifies legacy refund rows where stored evidence already establishes their state. The offline Stripe repair only changes values supported by a known original wire amount. A provider-by-provider inventory identifies records to review with authoritative exports or replay on a restored copy.

## Disposable PostgreSQL verification

Run the focused suite with the disposable PostgreSQL runner used by CI. It provisions the cluster, generates Prisma, applies migrations and cleans up on exit. See [verification](verification.md) for prerequisites.

```sh
npm run test:payments:postgres
```

The workflows exercise provider entry points with fixtures at the external API boundary, real PostgreSQL persistence, status transitions, duplicate and out-of-order notifications, FX lookup, signed sources, negative days, payer identity, rollups, CSV, and reconciliation repeatability.

## Dry-run and repair

Run on a restored copy with the migration applied. Use workspace/owner IDs from that copy and inclusive UTC dates. Each invocation accepts at most 366 days. The command uses only the explicitly supplied database URL. Omit `--apply` for a read-only PostgreSQL transaction.

```sh
PAYMENT_RECONCILIATION_DATABASE_URL="$RESTORED_COPY_URL" \
  npx tsx src/scripts/reconcileAdPulsePayments.ts \
  --workspace "$WORKSPACE_ID" --owner "$OWNER_ID" --from 2026-01-01 --through 2026-06-30
```

On a restored copy, repeat with `--apply`. The same transaction repairs supported ledger values, updates linked attribution and person totals, and refreshes the scoped native-currency daily metrics. Repeat the dry run to confirm zero remaining deterministic corrections. Existing exports, delivered briefs and other external snapshots need regeneration and review for the affected scopes. Review unresolved Stripe counts against fresh provider snapshots and use authenticated exports or replay for uncertain non-Stripe rows. Google Play credentials need access to the Orders API.
