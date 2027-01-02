# Data lifecycle

AdPulse has three separate ways to end the use of data. Each does one thing.

| Action | Credentials | Imported data | Reports that contain it | People and access |
| --- | --- | --- | --- | --- |
| **Disconnect a provider** | Deleted at once, then revoked at the provider where it offers that | Stays, unless the provider sets a deadline (see below) | Stay until the imported data is deleted | Unchanged |
| **Delete a provider's data** (Settings, or a provider's own request) | Must be disconnected first | Deleted | Deleted | Unchanged |
| **Delete a workspace** (owner, with its name and password) | All deleted at once, then revoked | Deleted | Deleted | Every member loses access at once |
| **Delete an account** | As above for every workspace the person owns | As above | As above | The person is removed from other workspaces. Name, email, sign-in links, sessions and support requests are erased. |

In AdPulse Cloud, records of the service's own charges are retained without the deleted workspace. Cloud blocks deletion while the customer can still be charged for a subscription. Community payment imports are governed by the workspace and provider deletion rules above.

## Order of a deletion

1. One transaction ends access, clears every credential and writes a row in `AdPulseDeletionRecord`. From here nothing can use the credentials, whatever happens next.
2. AdPulse asks the providers to revoke them. A provider that is down cannot stop the deletion. The answer lists what a person still has to revoke by hand.
3. A background worker deletes the rows in small batches. It runs every 10 minutes and right after a request, on one replica at a time. A failure is retried and the row keeps the error code.

The ledger row holds an internal ID, the reason and dates. It holds no name, email or credential.

| Outcome | Meaning |
| --- | --- |
| `revoked` | The provider confirmed it, or said that the token was already invalid. |
| `check` | Meta, Google, Slack and Discord end everything of one person, project or team together. AdPulse asks for that only when nothing else needs it, and the answer does not say whether something does, because that can be a connection of somebody else. |
| `manual` | LinkedIn, TikTok and Threads have no revocation endpoint that we could verify. |
| `failed` | No confirmation. The local copy is deleted anyway. |

### One authorization for several connections

- **Meta** ends everything that one person gave one app, in every workspace. AdPulse stores the ID that the app sees for the person who signed in, and asks Meta only when no other connection and no unfinished invitation of that person is left. One whose person is unknown counts as needed. That applies to Meta Ads connections from before the ID was stored: the next refresh of the token adds it, within about 60 days, and an expired token does not count. **Until then AdPulse ends no permission at Meta for the same app, for anybody.**
- **Google** ends everything that one person gave one Cloud project, for [all OAuth clients of the project](https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke), whichever token it gets. YouTube and Google Ads need **separate projects** if you want to revoke one alone. AdPulse stores the stable ID of the person who signed in, and asks Google only when no other Google Ads or YouTube connection of that person is left in the same project. The AdPulse user, a common ad account or a channel proves nothing. A connection whose person is unknown counts as needed: one from before the ID was stored, or one where Google did not tell it. The next refresh of its token adds it, which an import does within about an hour. A Google Ads connection that needs a new sign-in cannot refresh, so it is not waited for unless it belongs to the same AdPulse user.

A disconnect removes the access of **one workspace**, at once and always. To end everything at Google on purpose, the person removes AdPulse in their [Google account](https://myaccount.google.com/connections). Then every workspace that uses it asks to sign in again.

A sign-in that was made before a revocation and is stored after it does not work any more. The first import says so, and the connection asks to sign in again.

## Rules per provider

A period is set only where the provider publishes one. The rules were read on December 23, 2026. This is our reading and not legal advice. Your own agreement with a provider comes first.

| Provider | Published rule | What AdPulse does |
| --- | --- | --- |
| LinkedIn Ads | [Reporting data for one year at most, deletion within 10 days of a customer's request](https://learn.microsoft.com/en-us/linkedin/marketing/data-storage-requirements) | Deletes 3 days after a disconnect. Data older than 365 days: see "Old data". |
| YouTube | [Deletion within 7 days of a revocation, and 30 days without a valid authorization](https://developers.google.com/youtube/terms/developer-policies) | Deletes 1 day after a disconnect. Statistics without authorization for 30 days: see "Old data". |
| Slack | [Deletion within 14 business days after the app is removed](https://docs.slack.dev/developer-policy/) | Deletes 7 days after a disconnect or removal. |
| Shopify | [Deletion within 30 days, and three compliance webhooks](https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance) | Deletes 14 days after a disconnect or uninstall, **including orders and refunds**. |
| Google Ads, Meta, X, Telegram, Stripe, Paddle, WayForPay, Apple, Google Play, AppsFlyer | No period found | Keeps the data until the owner deletes it. |
| TikTok, Reddit, Discord | The terms could not be read | Keeps the data. **Check the terms yourself before you offer the connector.** |

Connecting the same account again before the date cancels the deletion. Connecting another Shopify store while one is scheduled is refused, because both would share the same records.

### Orders and refunds

Shopify wants its data deleted, and tax law can require you to keep records. AdPulse cannot decide that. Export the payment report before the date, or put the deletion on hold with a reason:

```sh
sh scripts/self-hosted.sh install run --rm migrate node dist/scripts/dataLifecycle.js hold <id> "Tax records until 2033"
```

`inventory` prints the IDs. `release <id>` lets the deletion continue.

### Reports

Saved reports mix providers, so one row cannot be cleaned of a single provider. Deleting a provider's data removes the **whole saved report** if that provider is part of it. New reports are calculated from what is left. Files that were exported, and messages that were already delivered by email, Slack or Telegram, are outside AdPulse.

## Old data

Data that reaches a provider's age limit is **counted once a day and not deleted** until you switch that on. An update must not remove your records without your decision.

```sh
sh scripts/self-hosted.sh install run --rm migrate node dist/scripts/dataLifecycle.js expire          # counts
sh scripts/self-hosted.sh install run --rm migrate node dist/scripts/dataLifecycle.js expire --apply  # deletes once
```

Set `ADPULSE_PROVIDER_RETENTION=enforce` to do it daily. Do that before you use LinkedIn or YouTube with real accounts.

## Records of earlier versions

Earlier versions kept credentials after an account was deleted, and in a few cases after a disconnect. Find them after the upgrade:

```sh
sh scripts/self-hosted.sh install run --rm migrate node dist/scripts/dataLifecycle.js inventory
sh scripts/self-hosted.sh install run --rm migrate node dist/scripts/dataLifecycle.js cleanup          # what would change
sh scripts/self-hosted.sh install run --rm migrate node dist/scripts/dataLifecycle.js cleanup --apply  # needs a backup first
```

`cleanup --apply` ends access, erases the person and clears the leftover credentials at once. The app then deletes the rows in the background. It does not revoke these old tokens at the providers, so check the provider accounts if one may still be valid. In Cloud, cancel any subscription still charging the customer before retrying cleanup for that account.

## Backups

A backup keeps what it contained when it was made. No job can delete a row inside it, so let backups expire. The providers' rules do not name backups separately. The strict reading is that a backup may not outlive the deletion deadline in the table above. If you keep backups longer, that is your decision to take with your adviser, and the replay below is what keeps deleted data from coming back.

Export the ledger **with every backup and before every restore**, and keep it apart from the backups:

```sh
sh scripts/self-hosted.sh install run --rm -T migrate node dist/scripts/dataLifecycle.js export-ledger > deletions.json
```

After a restore, before anyone can sign in:

```sh
sh scripts/self-hosted.sh install run --rm -v "$PWD/deletions.json:/tmp/deletions.json:ro" migrate \
  node dist/scripts/dataLifecycle.js replay-ledger /tmp/deletions.json          # shows the plan
```

Add `--apply`, then start the app. The replay closes access and clears credentials at once. The worker deletes the rows. It does not call the providers again. Planned dates and holds are kept.

The ledger covers workspaces, accounts, and providers with a deadline or a requested deletion. It does **not** record a plain disconnect of the other providers, such as Google Ads, Meta or Stripe. If the backup is older than such a disconnect, the connection comes back with it. Compare the connections with the owner after a restore and disconnect them again.

## Shopify webhooks

Shopify requires these for apps in its store. Set one URL for all three topics in the app configuration: `https://<your-host>/api/ad-pulse/payments/shopify/webhook/compliance`.

| Topic | What AdPulse does |
| --- | --- |
| `customers/redact` | Clears customer data from the payment, refunds, purchase, and Shopify-derived identity records. Removes the affected attribution events. Amount, currency, and date stay. |
| `shop/redact` | Schedules the deletion of the store's data. |
| `customers/data_request` | Stores the IDs with the status `ACTION_REQUIRED` and logs `shopify_customer_data_request_received`. **A person has to send the answer within 30 days.** |

A Shopify order has one purchase link inside its workspace. Customer redaction detaches the purchase from its old profile and keeps the remaining cash as unassigned revenue. Independently sourced identities can still belong to that profile. Workspace and store scoped replay markers retain digests of the minimum necessary identifiers. They survive a provider purge so that reconnecting the same store cannot restore erased contacts. Workspace deletion removes those markers. A backup from before a customer redaction needs the original requests replayed before ingestion resumes.

An email-only or phone-only redaction applies when a Shopify order later supplies the matching contact, even if it also supplies a customer ID. If an erased guest order later supplies an ID, the same order can establish that link. The customer marker then covers other orders for that ID, including those with changed contacts. Shopify order and customer fields establish this link. Shared attribution profiles and contacts collected independently can remain in use. Where the store supplied only a shared contact and no distinguishing IDs, orders carrying that contact may be erased together.

Authorization expires after 15 minutes. A different store can be authorized only after the owner disconnects the current store and explicitly requests deletion of its provider data, or its scheduled purge completes. Disconnect retains the old store binding until that purge. The purge keeps a workspace-to-store routing marker so a delayed customer redaction can still prevent a later import for the same store. Workspace deletion removes the routing marker. Review a `shopify_legacy_store_deletion_requires_review` warning before changing an older mixed-store binding. Its receipt identifies the store for a private repair.

Stripe records the cumulative captured amount per charge and each refund by its provider ID. Invoice Payments enrich captures with classification and allocations. Additional captures are recorded even when enrichment needs to be retried. An unverified or mixed classification can be `unknown`. An initial sync failure is reported after credentials and webhooks are installed, so the owner can retry **Sync now**. Paddle owners who replace credentials need to copy the newly displayed callback URL to their Paddle notification destination.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `ADPULSE_PROVIDER_RETENTION` | `report` | `enforce` deletes data that reached the provider's age limit |
| `ADPULSE_LIFECYCLE_ENABLED` | `true` | `false` stops the worker. Requested deletions then wait. |
| `ADPULSE_LIFECYCLE_INTERVAL_MS` | `600000` | How often it looks for due deletions |

Watch the log for `data_lifecycle_deletion_overdue`. It means that a provider's deadline has passed and the deletion has not finished.


## Smart Page configuration

Removing a button or variant retires its configuration. Historical visits, clicks, consumed tokens and attribution stay associated with their IDs. The retired destination stops serving new redirects. An unexpired token issued before retirement can still be consumed under its original event rules. Existing privacy, retention and workspace deletion operations still apply to the underlying data. Recovery of facts erased before this change requires independent evidence from a retained backup or source.

Smart Page detail includes a server revision. Save, publication and archive requests must submit the revision read by the editor. A stale revision returns HTTP 409 with `SMART_PAGE_REVISION_CONFLICT` and leaves the draft in the editor.
