# Provider support

AdPulse already runs in production as a hosted service. This release is a new version of that application, so the two status columns below answer different questions.

| Column | Meaning |
| --- | --- |
| Hosted service | **In use**: the operator of the hosted service confirms that it works there with live accounts, on an earlier version. **Not confirmed**: we have no confirmation either way. It does not mean that the integration fails. |
| This release | **Automated tests**: tested with mocked responses, and with [contract fixtures](../apps/api/src/__tests__/fixtures/providerContracts/README.md) written from public documentation for some providers. **Live**: also checked with a real account on this version. No integration has this status yet. **Off**: also has automated tests, but is off in self-hosted mode until you switch it on, because AdPulse does not meet the provider's data rules by itself. |

Automated tests do not show that a provider accepts the requests today, or that your use is allowed under its terms. Treat an integration that is "Not confirmed" as experimental, and compare its first report with the provider's own console.

"Approval" means that the provider has to review or grant something before real accounts work. An approval of the hosted service does not cover your installation. You need your own app, credentials and agreement for every provider. AdPulse ships none.

## Advertising

| Provider | Hosted service | This release | Approval | Default API version |
| --- | --- | --- | --- | --- |
| Google Ads | Not confirmed | Automated tests | API access level for production accounts | v26, sunset November 2027 |
| Meta Ads (Facebook Ads) | **In use** | Automated tests | App Review and business verification for accounts you do not own | v25.0 |
| TikTok Ads | Not confirmed | Automated tests | Developer app and Marketing API permissions | v1.3 |
| Reddit Ads | Not confirmed | Automated tests | Developer app | v3. Reddit now documents v4. |
| LinkedIn Ads | Not confirmed | Off | Advertising API access | 202611, sunset November 16, 2027 |

## Payments

| Provider | Hosted service | This release | Approval | Notes |
| --- | --- | --- | --- | --- |
| Stripe | Not confirmed | Automated tests | None known | Payment reporting per workspace. |
| Paddle | Not confirmed | Automated tests | Seller account | |
| Shopify | Not confirmed | Automated tests | App access scopes, and protected customer data access where it applies | 2026-10, supported until October 2027. Uses expiring access tokens. Shopify calls the REST API legacy, and new public apps must use GraphQL. |
| Apple in-app purchases | Not confirmed | Automated tests | App Store Connect API key | Needs `APPLE_IAP_ROOT_CERT_PEM` |
| Google Play | Not confirmed | Automated tests | Play Console and Pub/Sub access | |
| WayForPay | Not confirmed | Automated tests | Merchant account | |

## Audience, messaging and delivery

| Provider | Hosted service | This release | Approval | Notes |
| --- | --- | --- | --- | --- |
| Telegram | Not confirmed | Automated tests | None known | Reports and channel tracking use your own bots |
| Slack, Discord | Not confirmed | Automated tests | Installation by a workspace or server admin | |
| Instagram, Threads | **In use** | Automated tests | App Review per permission | |
| Facebook Pages | Not confirmed | Automated tests | App Review per permission | |
| Messenger, Instagram messaging, WhatsApp | Not confirmed | Automated tests | App Review and business verification | Stores message data. Check your privacy obligations first. |
| X, Reddit organic | Not confirmed | Automated tests | API plan or data access approval | |
| YouTube | Not confirmed | Off | OAuth consent verification | |
| AppsFlyer | Not confirmed | Automated tests | Account with API or push access | Branch, Adjust and Singular are not implemented |
| Mailgun | Not confirmed | Automated tests | Verified sending domain | Optional |

## Other outside requests

| Service | When it is called |
| --- | --- |
| Frankfurter exchange rates | A report mixes currencies and the rate is not stored yet |
| Ahrefs domain rating | Someone looks up a domain |
| Sentry | Only after you switch telemetry on and set your own credentials |

## Why LinkedIn and YouTube are off

LinkedIn allows ad reporting data to be stored for [one year](https://learn.microsoft.com/en-us/linkedin/marketing/data-storage-requirements). YouTube requires a valid authorization [every 30 days](https://developers.google.com/youtube/terms/developer-policies). AdPulse can now enforce both, but it only counts old data until you set `ADPULSE_PROVIDER_RETENTION=enforce`. Set that before `ADPULSE_LINKEDIN_ADS_ENABLED=true` or `ADPULSE_YOUTUBE_ENABLED=true`. Your backups and exports stay your responsibility.

[Data lifecycle](data-lifecycle.md) lists the rule of every provider and what a disconnect deletes.

## API versions

The app logs `provider_api_version_expiring` at startup when a configured version ends within 90 days. **A version in your `.env` wins over a newer default**, so remove the old line or update it. All fields that AdPulse requests from Google Ads were compared with the published v26 definitions. The default versions of this release have not been checked with a live account yet.

Version dates were read from the providers' documentation on December 23, 2026. The TikTok and Reddit pages could not be checked that day. Compare a real report with the provider's own console after every version change.

## Marking a provider as live

Record the date, the AdPulse revision, the provider's API version, and the type of account. The test must cover connecting, a first sync, totals compared with the provider's own console, an expired token, disconnecting, and deletion. Use a test account for disconnecting and deletion. Production use of an earlier version is not enough for this status.
