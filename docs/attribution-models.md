# AdPulse attribution models

How a purchase becomes campaign revenue. [The financial reporting contract](financial-reporting-contract.md) defines the measures themselves. The current version is **v2**.

## Which interactions count

The engine reads the stored events of the buyer's identity profile, in the purchase's workspace.

| Rule | Definition |
| --- | --- |
| Lookback | 30 × 24 hours before the purchase. The first instant counts. The purchase instant does not. |
| Interaction | A click, a visit, or a community join, follow or bot start |
| Never eligible | Payments, system and metric events, and `checkout_context` touches, which only repeat what the checkout knew |
| Click | A click event, a click ID (`gclid`, `fbclid`, `ttclid`, `li_fat_id`, `msclkid`), an ad, ad set or campaign ID, or a landing with a campaign tag. A join through an ad's own invite link is also a click, because opening that link was the click. |
| Never a click | Any other join, an untagged visit, an impression or a view-through |

The event store can write one community join as a touch and an event. They share a touchpoint and a timestamp and count once.

## Models

| Model | Who gets the sale | When nobody qualifies |
| --- | --- | --- |
| `last_click` (default) | The latest click | Unassigned |
| `first_touch` | The earliest interaction | Unassigned |
| `last_touch` | The latest interaction of any kind | Unassigned |
| `linear` | Every interaction, in equal shares | Unassigned |
| `community_aware` | The latest join, otherwise the latest click | Unassigned |

Each result has one row in `attributed_conversions` and one or more rows in `attributed_conversion_credits`. Shares add up to exactly 1, and amounts to exactly the purchase. Rounding is cumulative, so €100 between three interactions is 33.33, 33.34 and 33.33. Reports convert the purchase once and then split it.

The core funnel's source breakdown and the Smart Link headline use `last_touch`, because they answer "where did this buyer come from last", including communities. In v1 they read `last_click`, which behaved like `last_touch`.

The purchase journey view has its own credits in `AdPulsePurchaseAttributionCredit`. They were already fractional and are unchanged.

## From credit to campaign row

A credit reaches a campaign row only when exactly one platform, account and campaign can own it.

1. A touch can name its ad account with `adAccountId` in its metadata or `ad_account_id` in the landing URL. The value must match an account of the workspace.
2. Otherwise the campaign ID is looked up in the report, in daily ad history and in saved report rows of the whole workspace. One owner gets the credit. Several owners leave it unassigned.

| `unassignedByReason` | Meaning |
| --- | --- |
| `noCampaign` | No eligible interaction, or one without an ad campaign, such as an organic join |
| `campaignNotInReport` | The campaign has no row in this report |
| `ambiguousCampaign` | The campaign ID exists in several accounts and the touch does not name one |
| `notAttributed` | The payment has no v2 result yet. If its purchase is waiting for the worker, the report also carries the `attribution_incomplete` warning. |

`assigned + unassigned` equals the gross payments of the period in every model, except payments without an exchange rate, which have their own warning.

## Account filters

Send `accountScopeKeys`, a list of exact `platform:accountId` pairs such as `["google:123", "meta:456"]`. Separate `platforms` and `accountIds` lists still work, but they match every combination. A bare account ID that exists on several platforms returns 400 instead of a guess.

## Missing values, statuses and percentages

- `null` conversions mean the platform reported none of its own. They are not zero, and insights do not read them as "no results". Custom templates print `n/a`, also for the raw values, which used to print 0.
- Campaign status is matched by whole words. `INACTIVE` and `DISABLED` are paused, `ARCHIVED` and `DELETED` are removed, and `COMPLETED`, `DRAFT` or `PENDING_REVIEW` are unknown.
- A percentage change is relative to the size of the previous value. It is `null` when either side is unavailable or the value grew from zero, and 0 when both are zero. Both apps use one `percentChange` rule.

## What changed from v1

| | v1 | v2 |
| --- | --- | --- |
| `last_click` | Latest interaction of any kind | Latest click |
| `last_touch` | Same result as `last_click` | Latest interaction of any kind |
| `linear` | One `multi_touch` result without a campaign | Fractional credits per campaign |
| Shared campaign ID | Credited in each account's filtered report | Unassigned unless one owner is known |
| Payment without a result | Missing from the total | `notAttributed` |

Reports read v2 only and never fall back to v1. `attribution.attributionModelVersion` and the last campaign CSV column name the version. Saved runs without a version are v1.

## Deployment and history

The worker looks back 30 days, so older periods need a recomputation. Until it has run, old sales appear as `notAttributed`, and Smart Link analytics, which covers all time, lacks them.

1. Apply migration `20261222180000_attribution_v2`. It adds one table and one nullable column, and changes no rows.
2. Rehearse on a restored copy. Run these commands from `apps/api` with that copy configured as the database. For each workspace, count first, then write.

   ```sh
   node dist/scripts/recomputeAttribution.js --workspaceId=<id> --from=2026-01-01 --to=2026-12-31
   node dist/scripts/recomputeAttribution.js --workspaceId=<id> --from=2026-01-01 --to=2026-12-31 --apply
   psql "$RESTORED_COPY_URL" -v ON_ERROR_STOP=1 -f scripts/attribution-version-inventory.sql
   ```

   The recomputation adds v2 beside v1. It deletes nothing, does not touch saved runs or sent messages, can be repeated, and holds the worker's lock.
3. Check the inventory. `missing_v2` must be 0, and the conservation query must return no rows. The movement query shows which sources and campaigns gain or lose revenue.
4. Have the owner of the figures approve the movements. Then repeat steps 1 and 2 in production **before** the new API serves traffic.
5. Deploy the API and the frontend in either order. The frontend also sends the old filter lists, which an older API understands.
6. To replace a delivered figure, generate a new run for the approved period and send a correction. Keep the original run.

To roll back, deploy the previous version. Its v1 results are still there.

## Known limits

- A campaign ID without an account is assigned only when every selected account on that platform has been read. Until then the sale is unassigned, see rule 12 of the [reporting contract](financial-reporting-contract.md#rules). An account that is connected but not selected is recognised only through its stored history.
- `AdPulseDailyAdMetric.conversions` cannot store "not reported" and holds 0. No report reads that column.
- Identity decides which interactions are found. Clicks on another device without a shared identifier stay unknown.
