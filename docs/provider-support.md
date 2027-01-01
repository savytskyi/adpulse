# Provider support

AdPulse already runs in production as a hosted service. This release is a new version of that application, so the two status columns below answer different questions.

| Column | Meaning |
| --- | --- |
| Hosted service | **In use**: the operator of the hosted service confirms that it works there with live accounts, on an earlier version. **Not confirmed**: we have no confirmation either way. It does not mean that the integration fails. |
| This release | **Automated tests**: tested with mocked responses, and with [contract fixtures](../apps/api/src/__tests__/fixtures/providerContracts/README.md) written from public documentation for some providers. **Live**: also checked with a real account on this version. No integration has this status yet. **Off**: also has automated tests, but is off until you switch it on, because AdPulse does not meet the provider's data rules by itself. **Blocked**: code exists, but nobody can set it up. |

**Demo** says whether the synthetic demo contains data of that provider. It is never evidence that the integration works.

[`provider-status.json`](provider-status.json) is the source for these tables and for marketing and demo material. For each connector it holds the capabilities, the default of both editions, credentials, limits, test evidence, the live check that is still missing, and the demo scenarios. A test compares it with the code and with this page, so change both together.

Automated tests do not show that a provider accepts the requests today, or that your use is allowed under its terms. Treat an integration that is "Not confirmed" as experimental, and compare its first report with the provider's own console.

"Approval" means that the provider has to review or grant something before real accounts work. An approval of the hosted service does not cover your installation. You need your own app, credentials and agreement for every provider. AdPulse ships none.

## Advertising

| Provider | Hosted service | This release | Approval | Demo | Notes |
| --- | --- | --- | --- | --- | --- |
| Meta Ads | **In use** | Automated tests | App Review, Advanced Access and business verification for accounts you do not own | Synthetic | v25.0, Marketing API sunset February 23, 2027 |
| Google Ads | Not confirmed | Automated tests | API access level for production accounts, and OAuth brand verification | Synthetic | v26, sunset November 2027 |
| TikTok Ads | Not confirmed | Automated tests | Developer app and Marketing API permissions, including the ad account details | Synthetic | v1.3. No conversion value |
| Reddit Ads | Not confirmed | Automated tests | Developer app | Synthetic | v3. Reddit now documents v4 |
| LinkedIn Ads | Not confirmed | Off | Advertising API access | Synthetic | 202611. LinkedIn promises at least one year |

## Payments

| Provider | Hosted service | This release | Approval | Demo | Notes |
| --- | --- | --- | --- | --- | --- |
| Stripe | Not confirmed | Automated tests | None known. Each workspace enters a restricted key | Synthetic | Payment reporting per workspace |
| Shopify | Not confirmed | Automated tests | App access scopes, and protected customer data access | No | 2026-10, supported until October 2027. Uses expiring access tokens. Shopify calls the REST API legacy, and new public apps must use GraphQL |
| Paddle | Not confirmed | Automated tests | Seller account | Synthetic | |
| Apple in-app purchases | Not confirmed | Automated tests | App Store Connect API key | Synthetic | Needs `APPLE_IAP_ROOT_CERT_PEM` |
| Google Play | Not confirmed | Automated tests | Play Console and Pub/Sub access | Synthetic | |
| WayForPay | Not confirmed | Automated tests | Merchant account | No | |

Stripe here is a data source: a workspace connects its own Stripe account to report its payments. Subscription billing for a hosted service is separate code and not part of Community.

## Audience, messaging and delivery

| Provider | Hosted service | This release | Approval | Demo | Notes |
| --- | --- | --- | --- | --- | --- |
| Instagram | **In use** | Automated tests | App Review for each permission | Synthetic | |
| Facebook Pages | Not confirmed | Automated tests | App Review for each permission | Synthetic | |
| Threads | **In use** | Automated tests | App Review for each permission | No | |
| YouTube | Not confirmed | Off | OAuth consent verification | No | |
| X | Not confirmed | Automated tests | API plan | No | X charges for each request |
| Reddit organic | Not confirmed | Automated tests | Data access approval | No | |
| Telegram | Not confirmed | Automated tests | None known | Synthetic | Channel tracking with your own bot |
| Slack | Not confirmed | Automated tests | Installation by a workspace admin | No | |
| Discord | Not confirmed | Automated tests | Installation by a server admin | Synthetic | |
| Messenger | Not confirmed | Automated tests | App Review and business verification | No | Stores message data. Check your privacy obligations first |
| Instagram messaging | Not confirmed | Automated tests | App Review and business verification | No | As Messenger |
| WhatsApp | Not confirmed | Automated tests | App Review and business verification | No | As Messenger |
| AppsFlyer | Not confirmed | Automated tests | Account with API or push access | No | Branch, Adjust and Singular are not implemented |
| Telegram reports | Not confirmed | Automated tests | None known | No | A separate bot |
| Mailgun | Not confirmed | Automated tests | Verified sending domain | No | Optional |
| Slack reports | Not confirmed | Blocked | A way to choose the Slack channel | No | Cannot be connected. The row Slack above counts the members of a community and sends nothing |

## Other outside requests

| Service | When it is called |
| --- | --- |
| Frankfurter exchange rates | A report mixes currencies and the rate is not stored yet |
| Ahrefs domain rating | Someone looks up a domain |
| Sentry | Only after you switch telemetry on and set your own credentials |

## Tested failure cases

`failureCases` in the status file names the test for each case. Every one of them answers with invented data or a fixture, so "Tested" never means that a provider was asked. "—" means that no test of this provider covers the case, or that the case does not apply. Shared request code covers deadlines, retries and pauses for every provider except Stripe, which uses its own SDK.

| Provider | Expired access | Reconnect | Pagination | Duplicate events | Partial answer | Zero or missing | Rate limit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Meta Ads | Tested | Tested | Tested | — | Tested | Tested | Tested |
| Google Ads | Tested | Tested | — | — | Tested | Tested | Tested |
| TikTok Ads | — | Tested | Tested | — | Tested | Tested | Tested |
| Reddit Ads | — | Tested | Tested | — | — | — | — |
| LinkedIn Ads | — | — | — | — | — | — | — |
| Stripe | — | — | Tested | Tested | Tested | Tested | — |
| Shopify | Tested | Tested | Tested | Tested | Tested | — | — |
| Paddle | — | — | — | Tested | — | — | — |
| Apple in-app purchases | — | — | — | Tested | — | — | — |
| Google Play | — | — | — | — | — | — | — |
| WayForPay | — | Tested | — | Tested | — | — | — |
| Instagram | Tested | Tested | Tested | — | Tested | Tested | Tested |
| Facebook Pages | — | Tested | — | — | Tested | — | — |
| Threads | Tested | Tested | Tested | — | Tested | Tested | — |
| YouTube | Tested | Tested | — | — | — | — | — |
| X | Tested | — | — | — | — | — | — |
| Reddit organic | — | — | — | — | — | — | — |
| Telegram | — | — | — | Tested | Tested | — | Tested |
| Slack | — | Tested | — | — | — | — | — |
| Discord | — | — | — | — | — | Tested | — |
| Messenger | — | — | — | — | — | — | — |
| Instagram messaging | — | — | — | — | — | — | — |
| WhatsApp | — | — | — | Tested | — | — | — |
| AppsFlyer | — | Tested | — | — | — | — | — |
| Telegram reports | — | — | — | — | — | — | — |
| Mailgun | — | — | — | — | — | — | — |
| Slack reports | — | — | — | — | — | — | — |

## What may be said about a provider

- "Used in our hosted service on an earlier version" applies to Meta Ads, Instagram and Threads only.
- "Available to connect with your own credentials, tested with simulated responses" applies to every other row that is neither off nor blocked.
- "Verified" or "live" needs the status Live. No provider has it.
- Slack is a source of community data. Do not list it as a way to receive reports or alerts.
- LinkedIn Ads and YouTube are not available by default. Do not list them as supported without that condition.
- A logo, a filled setting or demo data is not a status.

## Why LinkedIn and YouTube are off

LinkedIn allows ad reporting data to be stored for [one year](https://learn.microsoft.com/en-us/linkedin/marketing/data-storage-requirements). YouTube requires a valid authorization [every 30 days](https://developers.google.com/youtube/terms/developer-policies). AdPulse can now enforce both, but it only counts old data until you set `ADPULSE_PROVIDER_RETENTION=enforce`. Set that before `ADPULSE_LINKEDIN_ADS_ENABLED=true` or `ADPULSE_YOUTUBE_ENABLED=true`. Your backups and exports stay your responsibility.

In self-hosted mode the switch alone turns the connector on, so check the retention setting yourself. In hosted mode the switch works only while old data is really deleted, and the server refuses to start with a switch but without that setting. Credentials never turn these connectors on, and neither does Google sign-in. If credentials exist for a connector that is off, the log shows `provider_off_with_credentials` at startup.

While a connector is off, nobody can connect it and nothing is synced. Stored data and credentials stay. Disconnecting, scheduled deletion and the retention rules keep working.

[Data lifecycle](data-lifecycle.md) lists the rule of every provider and what a disconnect deletes.

## API versions

The app logs `provider_api_version_expiring` at startup when a configured version ends within 90 days. **A version in your `.env` wins over a newer default**, so remove the old line or update it. All fields that AdPulse requests from Google Ads were compared with the published v26 definitions. The default versions of this release have not been checked with a live account yet.

Version dates were read from the providers' documentation on December 23, 2026. Meta and TikTok were read on December 30, 2026. The Reddit pages could not be read. **Meta ends Marketing API v25.0, the current default, on February 23, 2027.** Check v26.0 or v27.0 with a live account before you raise `AD_PULSE_META_API_VERSION`. AdPulse warns about it at startup. Compare a real report with the provider's own console after every version change.

## Marking a provider as live

Record the date, the AdPulse revision, the provider's API version, and the type of account. The test must cover connecting, a first sync, totals compared with the provider's own console, an expired token, disconnecting, and deletion. Use a test account for disconnecting and deletion. Production use of an earlier version is not enough for this status.

Use only accounts that you operate for testing, without customer data. `liveCheck` in the status file describes the account and the comparison for each connector. After it passes, set `status` to `live` and add `liveVerification` with `date`, `revision`, `apiVersion` and `accountType`.
