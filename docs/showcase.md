# Regenerate the README screenshots

The screenshots come from the public app running with the same synthetic advertising, audience, attribution, and payment seed used by the release browser tests. The seed uses a rolling UTC calendar and repeatable values relative to the seed date. Generate and capture on the same UTC day for the intended comparison window. The capture script adds a fictional Signal Academy Smart Page through the normal Community API.

## What the demo may show

`demo` in [`provider-status.json`](provider-status.json) lists the scenarios of each connector.

| Scenario | Advertising | Payments | Audience and community |
| --- | --- | --- | --- |
| Large | Meta, Google, TikTok, Reddit, LinkedIn | Stripe, Paddle, Apple in-app purchases, Google Play | Instagram, Facebook Pages, Telegram, Discord |
| Minimal | Meta | Stripe, Paddle | Instagram, Facebook Pages |

The Smart Page of the capture script is synthetic too. **There is no scenario for Threads, Shopify**, YouTube, X, Reddit organic, Slack, WayForPay, messaging, AppsFlyer or report delivery, so do not show them with data. Label every demo and screenshot as synthetic. LinkedIn data in the demo does not mean that the connector is on.

## Start a fresh demo

Use Docker with Compose 2.24.4 or newer, OpenSSL, Node.js 24, and `cwebp` from the WebP tools. Run these commands from the repository root. The dedicated project and port keep this demo separate from your regular demo and self-hosted installation.

```sh
umask 077
showcase_dir=$(mktemp -d)
ADPULSE_HTTP_PORT=8792 sh scripts/init-self-hosted.sh demo "$showcase_dir/demo.env" adpulse-demo-showcase
printf '%s\n' 'AD_PULSE_SMART_LINK_ALLOWED_DESTINATION_HOSTS=signal-academy.invalid' >> "$showcase_dir/demo.env"
sh scripts/self-hosted.sh demo --env-file "$showcase_dir/demo.env" up -d --build --wait
sh scripts/self-hosted.sh demo --env-file "$showcase_dir/demo.env" exec -T app node dist/scripts/seedDemo.js > "$showcase_dir/accounts.txt"
```

The account file contains generated passwords. Keep it private and outside the checkout. The seed requires an empty demo database. To regenerate from an existing, recent seed, reuse its private account file and skip the seeding command.

## Capture

```sh
(cd e2e && npm ci && npx playwright install chromium)
ADPULSE_SHOWCASE_URL=http://localhost:8792 \
ADPULSE_SHOWCASE_ACCOUNTS="$showcase_dir/accounts.txt" \
node e2e/capture-showcase.mjs
```

The script uses the locally served app and an isolated Chromium session with a dark theme, a 1600 × 1000 viewport, and 2× pixel density. The Insights view uses 1760 pixels of width to fit its six cards. It blocks external browser requests, waits for populated panels, and saves optimized WebP screenshots under [`docs/assets/screenshots`](assets/screenshots/). The fictional Smart Page's reserved `.invalid` destinations are never followed.

Open the screenshots at about 830 CSS pixels wide, then at full size. Check the graph's labels, the distinction between cash and attributed revenue, and that loading indicators and browser chrome are absent. Review the [README](../README.md) with the images in context.

When finished, stop the demo while retaining its data for reuse.

```sh
sh scripts/self-hosted.sh demo --env-file "$showcase_dir/demo.env" stop
```
