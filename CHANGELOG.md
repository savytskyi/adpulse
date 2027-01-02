# Changelog

## Unreleased

### Added

- [Provider status file](docs/provider-status.json) with defaults, evidence, limits, live checks and demo scenarios per connector
- A commercial edition can refuse requests before the routes, for example in a read-only installation, and can build a synthetic demo of its own. Synthetic campaigns can have dates, a goal and a daily budget. The included demo is unchanged.
- A commercial edition can replace the forms that ask for a secret or delete data for good, and can compute a report with other settings without saving or sending it. The Community app shows every form as before.
- Startup warning when the configured Meta Marketing API version ends. v25.0, the current default, ends on February 23, 2027.
- Tables in which an edition can keep the costs of a workspace. This repository does not use them.
- A table in which an edition can save results that it calculated from stored payments and ads. This repository writes nothing in it, and deletes the results together with the provider data.
- A commercial edition can give people outside a workspace access to it, checked on every request, and can add pages for people without a workspace
- A commercial edition can run a program that serves only a synthetic demo in production mode, after it has checked that the database holds nothing else. `ADPULSE_SYNTHETIC_DEMO` still changes nothing for any other production server.
- Meta Ads and Instagram can be connected with the sign-in of somebody outside the workspace. The sign-in stays out of the workspace until that person has chosen accounts, and afterwards only these accounts are listed, selected and imported. A migration removes the sign-ins that an earlier version stored without a choice.

- [Contribution terms](CONTRIBUTION_TERMS.md): contributions are also licensed under Apache-2.0. [COMMERCIAL.md](COMMERCIAL.md) says whom to ask about other arrangements. The license of this repository is unchanged.
- The upgrade check accepts the schema of the public `main` branch besides the older release, see [Verification](docs/verification.md#check-a-release)
- The provider status file names the tested failure cases of every connector, and the page shows the ones without a test
- The verification of a release runs the app, the demo seed, the browsers and the PostgreSQL tests without a way to real services, and fails when one of them tries. Exchange rates come from a local test service. See [Verification](docs/verification.md#no-request-to-a-real-service).

### Changed

- In hosted mode LinkedIn Ads and YouTube are now off by default too. Each needs its own switch and `ADPULSE_PROVIDER_RETENTION=enforce`, and the server refuses a switch without it. Self-hosted installations keep their rule: the switch alone decides.
- LinkedIn Ads is no longer offered while it is off. An earlier connection stays visible so that its owner can disconnect it, and it is not synced.
- Startup warning `provider_off_with_credentials` when credentials exist for a connector that is off

- The link of a workspace invitation carries its token behind `#`, and the app sends it in the body of a request, so no log of a proxy has it. Links that were sent before still work.
- When the account of an owner is suspended or deleted, guests and everybody else lose access to the workspaces of that owner, and to no others. It returns with the account.
- A guest needs a confirmed email address to open an invitation. On a self-hosted server without email the invited address is enough, as before.

### Fixed

- Disconnecting Google Ads or YouTube could stop another workspace of somebody else, when the same person at Google had connected both, because Google ends everything of one person and Cloud project together. AdPulse now stores the stable ID of that person for Google Ads too, and ends the authorization only with the last connection that needs it or may need it. Connecting Google Ads makes one more request to Google and works without its answer. An older connection gets the ID with its next token refresh. See [Data lifecycle](docs/data-lifecycle.md#one-authorization-for-several-connections).
- Disconnecting Instagram, Facebook Pages or messages, or deleting a workspace, could stop Meta Ads in another workspace that the same person had connected, because Meta ends all permissions of a person together. AdPulse now stores the app's ID of the person for Meta Ads too, and leaves the permission alone while another connection or an open invitation needs it or may need it. The answer of a deletion is always the same for Meta, Google, Slack and Discord: `check`, in place of `shared_grant`, `revoked`, `manual` and `failed`. Connecting Meta Ads makes one more request to Meta, and fails without the ID.
- The start command refuses `ADPULSE_DEPLOYMENT=hosted` before the migrations. Before, it changed the database first and refused afterwards. Self-hosted installations start as before.
- A misspelled or unsupported `ADPULSE_DEPLOYMENT`, for example `Hosted` or `production`, counted as self-hosted until the server itself refused it. By then the start command had migrated the database, and `db:maintain` finished without an error. Every start, `db:maintain`, every other operator command, for example `ad-pulse:recompute-attribution` and `data:currencies`, and the plain Prisma commands such as `db:migrate:prod` now refuse it before they open the database. Without a value, or with a blank one, an installation is self-hosted as before.
- In hosted mode the app no longer asks Gravatar for a picture. It sent a hash of the email address and the name of everybody without a photo. The app now draws the initials itself, and uploaded photos stay. Self-hosted installations never asked Gravatar.
- Slack was listed as a way to receive reports, and nobody could connect a channel for it. The documentation and the refusal now say so. Tracking a Slack community is not affected, and a channel that an earlier version stored still gets its reports.
- A renewal of the Meta sign-in selected Instagram accounts and Facebook Pages again that somebody had deselected. It now keeps the selection.
- TikTok Ads reports used a request that TikTok refuses. They now follow the published v1.3 rules for method, dimensions, metrics and date ranges. Currency and time zone come from the ad account details, and rate limits and outages are recognized. Revenue from TikTok is missing instead of wrong, because TikTok reports no total conversion value.
- The Meta Ads version warning was logged without the version and its end date
- A failed read of Threads post results no longer replaces stored engagement with zero
- `.env.example` named Instagram settings that nothing reads. The sync settings are `AD_PULSE_SOCIAL_AUDIENCE_SYNC_ENABLED`, `AD_PULSE_SOCIAL_AUDIENCE_SYNC_INTERVAL_MS` and `AD_PULSE_SOCIAL_AUDIENCE_RECENT_SYNC_DAYS`.

## 0.1.0

First public Community release for self-hosted evaluation. Integration tests use simulated provider responses. See [provider support](docs/provider-support.md) for live verification status.

### Added

- AGPL-3.0-only license, with a link to the source in the app
- Self-hosted by default, with telemetry off. Every Community feature in this release is available without a subscription or usage limit.
- Two small interfaces through which a commercial edition can be built on this source. See [editions](docs/architecture.md#editions).
- Compose installation, synthetic demo, local account commands and an optional HTTPS proxy
- Separate gross, refund and net payment figures, with refunds counted on their own date
- Coverage and completeness states, so missing provider data is not shown as zero
- Attribution model version 2, with fractional credit per campaign
- Daily snapshots follow late sales, refunds, provider restatements and corrected exchange rates. Reports say whether figures can still change. See [finality](docs/financial-reporting-contract.md#finality).
- Workspace deletion, account deletion that removes the data, and deletion of one provider's data in Settings. See [data lifecycle](docs/data-lifecycle.md).
- Revocation at Google, Meta, Slack, Discord, X and Reddit after a disconnect
- Deletion ledger, with replay after a restored backup, and a read-only inventory of what earlier versions left behind
- Shopify compliance webhooks and expiring access tokens
- Provider request limits and pauses that all API replicas share

### Changed

- `ADPULSE_DEPLOYMENT` now defaults to `self-hosted`. `hosted` needs a commercial extension, and the server stops without it.
- Subscription billing, the staff API, product analytics, the legal pages and the FAQ and support endpoints of the hosted service are no longer part of this repository. The database tables stay.
- Scheduled X syncs run for every connected workspace. The X API charges your own developer account per request, so check your budget or set `AD_PULSE_ORGANIC_SOCIAL_SYNC_ENABLED=false`.
- Missing access answers with the code `ENTITLEMENT_REQUIRED`.
- **Disconnecting LinkedIn, YouTube, Slack or Shopify now schedules the deletion of its imported data**, because those providers require it. For Shopify that includes orders and refunds, after 14 days. Reconnect in time, export them, or [put the deletion on hold](docs/data-lifecycle.md#orders-and-refunds).
- Default API versions: Google Ads v26, LinkedIn 202611, Shopify 2026-10. The app warns 90 days before a configured version ends.
- API requests are limited per signed-in person instead of per address. Webhooks have a limit that fits busy stores.
- The migration image uses the slim Node base and no longer contains npm or the build tools. Run operator commands in it with `node dist/scripts/…`.
- "Previous day" compares a longer report with the previous period of the same length.
- Ratios that would mix filtered and unfiltered data are not available, instead of wrong.
- The payment flow shows each payment once.
- A report counts as delivered only when an email or Telegram message was really sent. Email cannot be selected on a server without an email service.
- A report scheduled late in the evening is still sent when the scheduler runs shortly after midnight.
- The synthetic demo does not start provider syncs or the report scheduler.
- Database conflicts between ad accounts that are collected at the same time no longer postpone some of them to a later pass.
- One missing exchange rate no longer hides the whole core funnel.
- LinkedIn Ads and YouTube are off by default in self-hosted mode. See [provider support](docs/provider-support.md).
- Compose now runs the attribution backfill together with the migrations.

### Fixed

- A sync that finishes after a disconnect or a new sign-in no longer changes the connection or stores its rows.
- Rebuilding metric rows of old report runs works for ad accounts that are no longer connected.
- The campaign leaderboard shows the change in CPA.

### Upgrading an existing installation

Prisma migrations cannot be reversed automatically. The migration that adds the reporting index to `ReportCampaignRow` blocks writes to that table while it builds, which can take time on a large history. Take a backup first and follow [the upgrade steps](docs/self-hosting.md#upgrade).

Remove old version lines from your environment file, or set `AD_PULSE_GOOGLE_ADS_API_VERSION=v26`, `AD_PULSE_LINKEDIN_API_VERSION=202611` and `SHOPIFY_API_VERSION=2026-10`. Reconnect Shopify stores to replace tokens that do not expire.

Earlier versions kept provider credentials after an account was deleted. Run the [inventory](docs/data-lifecycle.md#records-of-earlier-versions) after the upgrade. Nothing old is deleted until you apply it.

Reports read version 2 attribution only. Until you recompute a period, its older sales show as not attributed. See [deployment and history](docs/attribution-models.md#deployment-and-history).
