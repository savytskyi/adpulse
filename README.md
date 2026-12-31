<div align="center">
  <img src="docs/assets/logo.webp" width="72" height="72" alt="AdPulse logo">
  <h1>AdPulse</h1>
  <p>Open-source, self-hosted marketing analytics and attribution platform.</p>
  <p>Track advertising performance, audience growth, and revenue across ad platforms, social networks, communities, and payment providers in a single workspace.</p>
  <p>
    <a href="https://getadpulse.app/">Website</a> ·
    <a href="#try-the-demo">Local demo</a> ·
    <a href="#self-hosting">Self-hosting</a> ·
    <a href="docs/self-hosting.md">Documentation</a>
  </p>
  <p>
    <a href="https://github.com/savytskyi/adpulse/actions/workflows/ci.yml"><img src="https://github.com/savytskyi/adpulse/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
    <img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&amp;logoColor=white" alt="TypeScript">
    <img src="https://img.shields.io/badge/Node.js-339933?logo=nodedotjs&amp;logoColor=white" alt="Node.js">
    <img src="https://img.shields.io/badge/React-20232A?logo=react&amp;logoColor=61DAFB" alt="React">
    <img src="https://img.shields.io/badge/Express-000000?logo=express&amp;logoColor=white" alt="Express">
    <img src="https://img.shields.io/badge/Vite-646CFF?logo=vite&amp;logoColor=white" alt="Vite">
    <img src="https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&amp;logoColor=white" alt="PostgreSQL">
    <img src="https://img.shields.io/badge/Prisma-2D3748?logo=prisma&amp;logoColor=white" alt="Prisma">
    <img src="https://img.shields.io/badge/Docker-2496ED?logo=docker&amp;logoColor=white" alt="Docker">
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0--only-green.svg" alt="License: AGPL-3.0-only"></a>
  </p>
  <img src="docs/assets/adpulse-attribution.gif" width="640" alt="Pixel-art animation of ad traffic flowing through websites, Instagram, and apps to payment providers, with a fictional attributed revenue counter">
</div>

## Features

### Attribution

Trace connections between campaigns, lead channels, and payment sources. Compare first-touch, last-click, last-touch, linear, and community-aware attribution models. Purchases without sufficient evidence remain unattributed.

[Attribution models](docs/attribution-models.md) · [Financial reporting](docs/financial-reporting-contract.md)

[![AdPulse Flow Overview showing campaign spend, lead channels and payment sources, including unattributed revenue](docs/assets/screenshots/funnel.webp)](docs/assets/screenshots/funnel.webp)

### Marketing overview

Track ad spend, leads, audience growth, and net revenue over time. Shift payment dates to compare trends with delayed conversions.

[![Core Funnel ribbon showing ad spend, lead signals, audience growth, and net cash revenue](docs/assets/screenshots/core-funnel.webp)](docs/assets/screenshots/core-funnel.webp)

[![Business report with a time series for ad spend, new audiences, and payments](docs/assets/screenshots/overview.webp)](docs/assets/screenshots/overview.webp)

### Campaign analytics

Compare campaign spend, cost per outcome, provider-reported results, and attributed revenue across platforms.

[![Campaign leaderboard with cross-platform results, filters, spend and cost metrics](docs/assets/screenshots/campaigns.webp)](docs/assets/screenshots/campaigns.webp)

### Social and community growth

Track audience growth alongside ad spend. View recorded touchpoints and purchases in individual audience profiles where they can be linked.

[![Audience report showing daily audience acquisition, loss, and net change](docs/assets/screenshots/community.webp)](docs/assets/screenshots/community.webp)

### Insights and reporting

Review changes in campaign performance, track adjustments, export reports as CSV, and schedule report delivery.

[![Insights workspace ranking changes in campaign performance with supporting metrics](docs/assets/screenshots/insights.webp)](docs/assets/screenshots/insights.webp)

### Payments and refunds

Track gross receipts, refunds, and net cash by day and provider. Export sales data as CSV.

[![Sales report showing gross receipts, refunds, and net cash revenue over time](docs/assets/screenshots/sales.webp)](docs/assets/screenshots/sales.webp)

## Integrations

| Area | Community adapters |
| --- | --- |
| Advertising | Meta Ads, Google Ads, TikTok Ads, Reddit Ads, LinkedIn Ads¹ |
| Social and community | Instagram, Threads, Facebook Pages, Telegram, Slack, Discord, X, Reddit, YouTube¹ |
| Messaging | Messenger, Instagram messaging, WhatsApp |
| Payments | Stripe, Paddle, Shopify, Apple in-app purchases, Google Play, WayForPay |
| Mobile attribution | AppsFlyer |
| Report delivery | Telegram, Slack, email via Mailgun |

¹ LinkedIn Ads and YouTube are off by default and require provider retention enforcement before enabling.

AdPulse Community **v0.1.0** is available for self-hosted evaluation. Automated integration tests use simulated responses, with contract fixtures for some providers. Live account verification is still required for this release. Self-hosted installations require your own provider credentials, permissions, and any necessary platform approvals. [Integration status](docs/provider-support.md) · [Provider onboarding](docs/provider-onboarding.md)

## Try the demo

You’ll need Git, Docker with Compose 2.24.4 or newer, OpenSSL, and about 6 GB of free Docker disk space. Compose builds the images from source. The demo uses a separate database and generates 90 days of synthetic data without provider accounts.

```sh
git clone https://github.com/savytskyi/adpulse.git
cd adpulse
sh scripts/init-self-hosted.sh demo
sh scripts/self-hosted.sh demo up -d --build --wait
sh scripts/self-hosted.sh demo exec -T app node dist/scripts/seedDemo.js
```

Open <http://localhost:8788> and sign in as `demo-owner@example.com` using the generated password. Choose **Last 30 days**, then open **Reports → Ads** to explore Flow Overview. Seeding can take a few minutes.

### Remove the demo

These commands remove the demo, its stored data, and its environment file. Run them from your Community checkout.

```sh
sh scripts/self-hosted.sh demo destroy && rm -f .env.demo
```

## Self-hosting

From your Community checkout, use the same prerequisites as the demo to create a separate installation. The initializer generates the database credentials and application secrets.

```sh
sh scripts/init-self-hosted.sh install
sh scripts/self-hosted.sh install up -d --build --wait
sh scripts/self-hosted.sh install exec -T app node dist/scripts/manageLocalAccount.js create owner@example.com "Workspace Owner"
```

Open <http://localhost:8787> and sign in with the generated password. The default binds to loopback. For access outside the host, follow the [HTTPS setup](docs/self-hosting.md#https). Keep the generated environment file with your [backup and recovery plan](docs/self-hosting.md#backup-and-restore).

## Editions

**AdPulse Community** is this repository. It remains the self-hosted edition: you run it on your own infrastructure with your own provider credentials, under [AGPL-3.0-only](LICENSE). Every Community feature in release 0.1.0 is available without a subscription or usage limit.

**AdPulse Cloud** is the [hosted service](https://getadpulse.app/), built on Community. Cloud can add managed services and proprietary functionality that are not part of this repository. Today it adds subscription billing, hosted administration, support, and product analytics.

The two editions can differ. The [changelog](CHANGELOG.md) states what each Community release contains, and [Editions](docs/architecture.md#editions) describes how a commercial edition builds on this source.

## 📜 Project History

AdPulse was originally developed as a commercial marketing analytics and attribution platform, designed to connect advertising performance, audience growth, conversions, and revenue.

The project was subsequently adapted into a self-hosted open-source edition, making its core analytics capabilities independently accessible.

| Period | Milestone |
| :--- | :--- |
| 2025 | Initial commercial product development |
| 2025–2026 | Platform development and expansion |
| December 2026 | Public open-source Community Edition release |

The public repository was established as part of the transition to open source, with a clean Git history and a separation between public and private commercial components.

The repository creation date represents the Community Edition release rather than the original product development date.

## Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/architecture-light.svg">
  <img src="docs/assets/architecture-light.svg" alt="Provider APIs and webhooks feed the Express backend for normalization, sync, attribution, and financial reporting. React calls Express over HTTP. Prisma connects the backend to PostgreSQL for workspace data and background job leases." width="900">
</picture>

React and Vite provide the UI. Express serves the API and built frontend, and a separate migration job prepares PostgreSQL before the app starts. Prisma persists workspace-scoped records and reporting projections.

- **Provider ingestion.** Adapters normalize provider APIs and webhooks into daily ad metrics, audience snapshots, payments, touchpoints, and coverage records.
- **Financial and attribution models.** The server handles currency conversion by reporting date, payment and refund aggregation, and campaign credit from recorded touchpoints. Reports surface incomplete coverage and figures that may still change.
- **Background work.** PostgreSQL leases coordinate synchronization, attribution recomputation, scheduled reports, and retention across app processes. A worker that loses its lease gives up the work, and writes verify that the lease is still valid.
- **Workspace isolation.** Membership scopes queries, provider credentials, reports, and settings. Owner-only operations have separate authorization.

[Architecture](docs/architecture.md) · [Engineering decisions](docs/engineering-decisions.md)

### Testing

- Unit tests for data transformations, attribution, and reporting.
- Provider contract tests using simulated API responses.
- PostgreSQL integration tests for concurrency and financial workflows.
- Playwright end-to-end tests for reporting and workspace behavior using synthetic data.

See [Verification](docs/verification.md) for test instructions.

## Development and contributing

For local development, use Node.js 24 and PostgreSQL 16 or newer. Install dependencies and copy the environment templates from a fresh checkout.

```sh
(cd apps/api && npm ci && cp .env.example .env)
(cd apps/web && npm ci && cp .env.example .env)
```

Follow [Contributing](CONTRIBUTING.md) to configure the database and secrets, apply migrations, create a local account, and run both apps. The dev UI opens at <http://localhost:5173> and the API uses port `3000`.

Additional documentation: [Provider data lifecycle](docs/data-lifecycle.md) · [Workspace isolation](docs/adpulse-workspace-isolation.md) · [Regenerate screenshots](docs/showcase.md) · [Changelog](CHANGELOG.md) · [Security policy](SECURITY.md).

## License

AdPulse is licensed under the [GNU Affero General Public License, version 3 only](LICENSE). For a modified version offered over a network, see the [source link configuration](docs/self-hosting.md#running-a-modified-version). [NOTICE](NOTICE) and [THIRD_PARTY.md](THIRD_PARTY.md) describe third-party software and marks.

Self-hosting and commercial use are permitted under the AGPL. [Commercial use](COMMERCIAL.md) also describes alternative arrangements with MOVA.IO d.o.o. Contributors keep their ownership and additionally license their own work under Apache-2.0, see the [contribution terms](CONTRIBUTION_TERMS.md).
