# AdPulse reporting calendar

## Workspace dates and event timestamps

The workspace's `ReportConfig.timezone` is the named IANA timezone for report selection, event bucketing and scheduled delivery. A workspace without report configuration uses UTC. A date picker sends calendar labels in `YYYY-MM-DD` format. A pair includes both endpoint dates. For timestamp columns such as payment, refund and conversion occurrence times, the database predicate is `instant >= startOfLocalDay(firstDate)` and `instant < startOfLocalDay(dayAfterLastDate)`, using UTC instants for both bounds. Group events using the same workspace timezone. An event at the upper boundary belongs to the following day. FX conversion continues to look up rates by the UTC date of each ledger event.

A repeated midnight uses its earlier occurrence. If the clock skips midnight, the boundary is the first instant on or after that calendar date. A completely skipped date contributes no instants. Calendar arithmetic counts date labels independently of elapsed hours. Previous-period comparison uses the same number of labels immediately preceding the selected range. Previous-day comparison for ad reports selects the day before the final selected label. Payments use previous-period comparison.

Explicit Insights, ad report, core funnel, payment JSON and payment CSV ranges require both dates, in order, and at most 31 inclusive days. An omitted pair requests that surface's default. The audience growth and organic social APIs document `dateFrom` alone as a one-day range. Payment providers may be listed using repeated `paymentProviders` query parameters, each with a supported slug. An omitted provider filter includes all supported providers. Repeated date fields, impossible dates, unsupported providers and non-boolean source contribution flags return HTTP 400.

Quick date presets use the workspace calendar and end yesterday. Scheduled report presets and silent snapshots use the workspace calendar at the scheduler tick. The standard scheduled brief has an intentional 14-day range ending on the configured report's final date. Its payment summary and details link use that 14-day range. Custom delivery uses the selected or configured range. Compare totals using the same workspace, calendar dates, currencies, metric definitions and provider or account filters.

## Provider dates and stored history

Ad account timezones describe the provider's reporting calendar. Requests keep provider date labels and daily results retain those labels. The application adds a calendar caveat when an account timezone is missing or its day boundaries differ over the selected period. Provider daily totals cannot be split across workspace calendar days without finer-grained source data. Blended ad and cash views can contain the same date label with different underlying clock coverage. Cash totals are independent of ad account filters unless the surface explicitly applies a cash provider filter.

Daily ad history refreshes against the account calendar when available and stores the provider date and timezone. Provider and UTC-source daily aggregates, including social snapshots, Telegram aggregates and domain rating samples, retain their source calendar. Stored report period fields and daily history date fields encode calendar labels in UTC for storage and sorting. Treating those fields as event instants would shift the day for some timezones. The core funnel uses single-day runs for daily ad totals and reads the selected and comparison periods separately, each up to 31 days. Cash daily history is rebuilt from ledger instants in the workspace timezone and stores the timezone used. Cash history stores original currencies; interactive reports and CSV convert using the report currency.

## Historical reconciliation

Use a read-only inventory to scope work.

- Inventory cash history in non-UTC workspaces where `AdPulseDailyPaymentMetric.timezone` is null or differs from the current workspace timezone. Include formerly non-UTC workspaces and workspaces that changed zones. Compare event UTC labels with local labels for both payments and settled refunds, and include both sides of each displaced day in a future ledger-backed rebuild. Missing workspace timezone history may require configuration or deployment records.
- Inventory stored report runs, daily insight snapshots, exported files and delivered briefs from affected periods. Runs without saved timezone metadata predate the change. Regenerate only with the original account scope, intended calendar and source data. Previously delivered files or messages need a separate correction if totals changed.
- Inventory provider history with missing timezone metadata, timezone changes or days generated using the old UTC refresh cutoff. Confirm the provider's historical date boundaries and refetch affected labels where available. Keep daily-only data on its native calendar. Rebucket into another timezone only from sufficiently granular authoritative data.
- Audit legacy report configurations for invalid timezone strings and normalize them using the workspace's intended IANA timezone before regenerating affected reports.

The PostgreSQL finance suite contains Rome spring-forward and New York fall-back fixtures. It compares payment JSON, CSV, daily revenue, stored cash history and the scheduled delivery builder using the same ledger records and date labels.
