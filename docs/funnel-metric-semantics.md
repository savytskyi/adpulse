# Funnel and audience metrics

All measures use the selected reporting dates and workspace scope. Cash and spend follow the [financial reporting contract](financial-reporting-contract.md), including historical FX, source precision, and independent cash and ad coverage.

| Metric | Definition | Consumers |
| --- | --- | --- |
| Gross acquisitions | Sum of provider-observed follows and joins. The movement quality indicates when a source requires inference. | General payback, Business, Audience, audience API and delivered briefs |
| Gross losses | Sum of provider-observed unfollows and leaves, using the same scope and coverage as acquisitions. | General payback, Business, Audience, audience API |
| Net audience growth | Acquisitions minus losses when both are observed. A measured change between consecutive audience totals can also establish net growth. | General funnel, Business net-growth basis, Audience, Ads channel activity and API |
| Opening and ending audience | Sum of the selected sources’ reported audience sizes at the end of the day before the range and on the last day of the range, respectively. All selected sources must have a measurement for the boundary. The population counts follows and memberships across sources. It can count the same person more than once. | Core API, Audience, churn denominator |
| Acquisition cost | Complete ad spend divided by positive gross acquisitions, in reporting currency per acquisition. A separately labeled cost per unit of net audience growth uses positive net growth as its denominator. | General payback, Business, Audience and API |
| Churn | Period losses divided by a positive opening audience. It describes gross losses relative to the starting population. It can exceed 100% and makes no claim about which members left. | General payback, Audience and API |
| Leakage | Period losses divided by positive gross acquisitions. Both counts cover the same range. The losses can include members acquired before the range. | General payback, Audience and API |
| Payments | Count of eligible converted charge records on their charge dates. The count excludes refunds, which are counted on their own dates. A refund-only period has zero charges. Counts and measured cash cover the same movements, including any exclusions for missing FX. | General payback, Business and Audience directional ratios, Insights, Sales and API |
| Net cash and payback | Charges less settled refunds. The cash-to-spend ratio uses complete, compatible cash and ad spend. Net cash per new audience member uses complete cash and positive acquisitions. Cost per payer and net cash per payer require the qualifying population of distinct identified payers. | General, Business, Audience, Ads, Insights, Sales and API |
| Intent signals | Observed ad link clicks, ad conversions, Instagram profile visits and Telegram bot starts. Ad conversions can include signups, purchases, other platform outcomes and fractional credit. A person or action can contribute to multiple categories. | General funnel and key metrics, Business cash per intent signal, Ads channel activity and API |

## Movement and ratio availability

- `exact` means both directions were observed for every selected source and day. Directional counts keep their original values even if a separate net reading disagrees. `inferred` means complete movement figures include an estimate. A positive or negative net change establishes a minimum gain or loss when only net change is known. When one direction is observed and compatible with the net, it can establish the other by subtraction. Telegram bot starts are intent signals. Telegram membership uses observed joins and member counts with available evidence.
- `partial` means some movement was measured and some coverage is missing. Period acquisition, loss and payback ratios are unavailable. The net-growth stage can show a marked subtotal. `unavailable` means the selected scope has no usable movement. A gap between snapshots supplies no daily movements.
- Ratios require measured operands, comparable populations and a positive denominator. Zero is a valid numerator. Null or missing measurements render as unavailable. Filtered scopes can still show their independent totals.
- The Audience payment sources table shows ledger charge counts alongside signed net cash. A refund-only source can have zero charges and negative cash. If the measured total exists without a provider breakdown, the table shows the total.
- Reports that combine spend and cash require matching reporting currencies. While responses disagree, the combined view shows cash in its reporting currency and omits the incompatible spend and ratios.
- Net cash per unit of net growth describes a period ratio. The funnel has no measured user-population denominator for ARPU, and its mixed signals have no observed qualification or identity deduplication for a lead metric.
- Ads Flow Overview shows the signed net cash total. Net-negative paths reduce that total and are described alongside positive drawable paths. A connected refund-only period still shows its financial result.

## API changes

Deploy the API and web client together. In the core funnel, `intentSignals` replaces the stage key and timeseries field `leads`. The conversion component in the breakdown is `ad_conversions`. The ratio keys are `costPerIntentSignal`, `netCashPerIntentSignal`, `costPerNetAudienceGrowth`, `netCashPerNetAudienceGrowth`, `netAudienceGrowthPerIntentSignal` and `cashToSpend`. The intent-to-growth ratio is expressed in units of net growth per signal. The browser presents it per 100 signals. An unavailable ratio is explicitly null. `comparisonRatios` applies the same rules to the comparison range. `timeseries[].netCashPerIntentSignal` uses that bucket’s coverage.

`audienceMovement` contains the quality, both directions, net change and boundary sizes. Audience signals expose each series point’s `movementStatus`. Payback exposes period movement quality, measured charge counts and distinct `audienceChurnRate` and `audienceLeakageRate`; the previous `audienceChurnRate` field carried leakage. Existing saved runs retain their recorded figures and currency.

## Regression fixture

The native PostgreSQL integration suite uses `scripts/fixtures/funnel-semantics.sql` with deterministic ad spend. The same SQL backs `e2e/funnel-semantics.spec.ts` in a disposable demo workspace with a synthetic ad account and EUR reporting. It takes the session settings `fixture.funnel_user`, `fixture.funnel_workspace` and `fixture.funnel_date`. Set the first two to an empty verification workspace’s owner and ID. Set the date to at least six days before today, and run the SQL in that session. Create a local test sign-in and store the CLI’s account output privately. Run the Playwright spec with `ADPULSE_E2E_URL`, `ADPULSE_FUNNEL_FIXTURE_ACCOUNT_FILE` and `ADPULSE_FUNNEL_FIXTURE_DATE` set. The stock demo spec separately checks the payback charge count against PostgreSQL’s ledger count. Insights change comparisons use observed movement and suppress workspace cash or acquisition ratios for campaign and account markers.
