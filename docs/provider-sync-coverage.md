# AdPulse provider sync coverage

## Account discovery and ad history

| Result | Meaning | Persistence |
| --- | --- | --- |
| Complete | The provider returned the requested scope and all advertised pages passed validation. | Reconcile the listing or replace the requested metric family for the day. |
| Empty | Complete retrieval with an explicitly empty collection or a provider-specific proof of no data. | Reconcile an empty listing or clear stale entities and persist a zero account total where applicable. |
| Partial | The provider supplied some data and disclosed missing metrics, entity levels, or other gaps. | Live reports label the limitation. History preserves the existing affected family and schedules a retry. |
| Failed | Retrieval, validation, or required persistence failed. | Keep the prior listing or affected history and leave the checkpoint pending. |
| Unsupported | The integration has no implementation for the requested family. | Record the capability limit and allow the remaining required families to establish coverage. |

A complete account refresh can disable accounts absent from the provider. Users choose a replacement if a previous selection disappears. The first successful discovery can select an account when the connection has no prior account records.

Ad history records the last result for campaign, lower-level performance, and conversion breakdown per account and date. The coverage checkpoint advances by one day after the relevant metrics and coverage record commit together. Historical retry dates remain eligible after they leave the rolling refresh window. Each pass schedules at most seven dates from the first unverified day, up to seven older retry dates, and the configured overlap of up to 30 days. A failed overlap refresh keeps previously verified data and exposes its retry date in Integrations.

Accounts are read from the providers side by side, but one process stores their days one at a time. PostgreSQL would otherwise reject some of these transactions, even for unrelated accounts. A conflict with another replica repeats only the database transaction, with all its checks, up to 12 times in at most 13 seconds. The provider is not asked again. If the conflict does not end, the account stays incomplete.

On the first run after migration, the service looks back to the earliest of its configured initial window, retained metric history, and legacy checkpoint. It re-verifies from that date. Days that predate all three have no recorded coverage claim. Historical report-run imports can seed unobserved days. The provider owns a slice after a live attempt has been recorded.

## Daily report snapshots

Insights and change outcomes read saved daily reports. A day is covered only by a report run that meets all of these conditions:

- It was created as a daily snapshot (`kind = DAILY_SNAPSHOT`). A preview or a delivered report never counts, even if it is complete and has no filter.
- It covers exactly one day, and that day has ended in the report timezone.
- It has no platform, account or status filter and uses the canonical attribution model and version.
- Its data is complete, and it covers every account now in the report scope. Adding an account makes the day due again.

A failed account, a failed page, a missing exchange rate, a missing account timezone, an unknown campaign status or incomplete attribution makes the snapshot partial. A partial snapshot is kept, and the day stays due. Retries wait 15 minutes and double up to 6 hours.

Runs from before this change have no recorded kind. They stay readable as history, but do not cover a day. The scheduler collects yesterday. Insights and change outcomes collect older days when they are read, at most seven days per read for change outcomes.

## Request limits

All calls through `providerAxios` take a turn before they are sent.

- At most 8 requests run at a time for a provider and 4 for one workspace. Each shop on Shopify counts as its own provider. `ADPULSE_PROVIDER_CONCURRENCY`, `ADPULSE_PROVIDER_CONCURRENCY_<PROVIDER>` and `ADPULSE_PROVIDER_WORKSPACE_CONCURRENCY` change this.
- **In production all replicas share these limits and pauses** through two small PostgreSQL tables. A request holds a row while it runs. The row of a process that died expires by itself. If the tables cannot be reached, each process keeps to the limits alone and logs `provider_shared_limit_unavailable`. `ADPULSE_PROVIDER_SHARED_LIMITS=false` turns sharing off for a single replica.
- Within a process, the workspace with the fewest running requests goes next. Between replicas there is no common queue, so the order is not guaranteed. The workspace limit still keeps one workspace from using the whole budget.
- The Stripe SDK sends its own requests and is not part of these limits.
- Identical reads that overlap share one request. The token and workspace are part of the identity, and nothing is kept after the answer. Writes are never shared.
- After a `429` or a Meta throttle code, queued reads of that workspace wait. Meta code 4 pauses the whole provider. If more than 30 seconds remain, reads fail at once and the scheduler retries later.
- Daily performance is one ranged report per 30 days instead of one report per day. If the provider cannot answer a range, it is halved. A daily breakdown omits days without activity, so an ad group with no delivery has no zero row for that day.

A scheduler that loses its lease, or a failed sibling request, cancels running and queued reads. A browser that disconnects does not: the same request can refresh and store provider credentials, and stopping it halfway could lose a rotated token.

## Provider review

| Integration | Contract and recovery |
| --- | --- |
| Meta Ads | Follows validated Graph continuations for discovery, performance and conversion retrieval. A failure at an ad entity level makes that performance result incomplete. Missing conversion enrichment or Instagram levels leaves conversion history pending. |
| Google Ads | Validates accessible customers and every SearchStream batch, including metadata-only empty responses. Discovery follows the directly accessible customer scope. |
| LinkedIn Ads | Follows account and campaign page tokens. Rejects analytics at the endpoint's row limit. An empty analytics result requires evidence that reporting access works for the same account. If the access probe also returns empty, coverage remains unverified. |
| TikTok Ads | Validates advertiser collections and numbered report pages. Daily reports use windows of 30 days and hourly reports of one day. TikTok answers errors with HTTP 200, so its return codes decide between a pause, a reconnect and an outage. It has no total conversion value, so revenue stays missing. Conversion fallback rows can still be displayed when requested event metrics are omitted, with partial retrieval surfaced to consumers. |
| Reddit Ads | Validates business, account, campaign, ad group, and report continuations. Aggregate conversion fallback is partial for the detailed history family. |
| Stripe, Shopify, Paddle, WayForPay | Validate list responses before recording sync success. Stripe, Shopify and Paddle ingest page by page. WayForPay uses bounded date windows. Payment polling retains each provider's existing recent and full-sync windows. |
| Meta audience, organic and messaging, X, Threads, Reddit organic, Slack, Discord, YouTube | Paged discovery and timeline reads have continuation checks. OAuth, snapshots, and sampled metrics retain their provider-specific lookback behavior. If the results of one Threads post cannot be read, that day's results are unknown and stored figures stay. |
| AppsFlyer | Validates CSV and JSON report containers and rejects files at the configured default row ceiling. |
| Apple IAP, Google Play, Telegram, Ahrefs, Frankfurter | These paths use individual resource lookups, webhooks, or single report reads. Provider requests have deadlines. Webhook reconciliation remains event-driven, and FX lookups retain their date-specific availability. |

Provider reads share deadlines and scheduler cancellation. Retries use bounded jitter and respect `Retry-After` within the retry budget. A scheduler task loses its provider request scope when lease renewal fails or the current lease expires. Stripe uses an abortable SDK HTTP transport in scheduled tasks. Meta Graph throttle codes defer the affected account to a later history run. [Meta Graph rate limits](https://developers.facebook.com/docs/graph-api/overview/rate-limiting/).

LinkedIn documents ambiguous empty analytics responses and its result cap. Google documents the direct access scope for account discovery and metadata-only empty stream batches. [LinkedIn Ads Reporting](https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads-reporting/ads-reporting?tabs=http&view=li-lms-2026-11), [Google Ads accessible accounts](https://developers.google.com/google-ads/api/docs/account-management/listing-accounts), [Google Ads SearchStream empty responses](https://developers.google.com/ads/blog/posts/2025/07/upcoming-changes-to-search-and), [AppsFlyer raw data limits](https://support.appsflyer.com/hc/en-us/articles/360007530258-Pull-API-raw-data).
