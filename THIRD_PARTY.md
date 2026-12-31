# Third-party software

AdPulse is licensed under [AGPL-3.0-only](LICENSE). The software it uses keeps its own license.

| Part | Where the license texts are |
| --- | --- |
| API packages in the application and migration images | `/app/THIRD-PARTY-NOTICES.txt`, written during the image build. The build fails if a package declares no license. |
| Packages in the web bundle | `THIRD-PARTY-NOTICES.txt` in the web build. Every installation serves it at `/THIRD-PARTY-NOTICES.txt`. |
| Debian packages and Node.js in the images | `/usr/share/doc/*/copyright` and `/usr/local/LICENSE` |

Runtime packages use MIT, ISC, BSD and Apache-2.0 licenses, which can be combined with AGPL-3.0-only. CI rejects a runtime package with a license outside the list in `scripts/check-licenses.mjs`. DOMPurify offers MPL-2.0 or Apache-2.0, and AdPulse uses it under Apache-2.0.

The migration image also contains the Prisma command line. It runs as a separate program and brings an unmodified copy of [`elkjs`](https://github.com/kieler/elkjs) under EPL-2.0. The application image and the web bundle do not contain it.

The development lockfiles include two source-available Sentry command-line tools for optional source-map uploads. The API locks `@sentry/cli` and its platform packages under FSL-1.1-MIT. The web build plugin pulls in `sentry` under FSL-1.1-Apache-2.0. The final images and browser bundle exclude these tools. Installing the full development dependencies installs them, and running the local build requires no Sentry account or upload.

The optional HTTPS proxy (Caddy, Apache-2.0) and the database (PostgreSQL License) run as separate, unmodified images.

One test fixture, [`google-ads-v26.json`](apps/api/src/__tests__/fixtures/providerContracts/README.md), lists field names from Google's published API definitions (Copyright 2026 Google LLC, [Apache-2.0](LICENSES/Apache-2.0.txt)). It is part of the source only. The images and the web bundle do not contain it.

## Scripts loaded from other services

These are not part of AdPulse, and their providers' terms apply. The browser loads them only if you switch the feature on: Google and Apple sign-in, and the tracking pixels that you add to a Smart Link page.

## Icons, fonts and marks

Icons come from Font Awesome Free (CC BY 4.0), Lucide (ISC) and Simple Icons (CC0 1.0), through React Icons (MIT). Their paths are unmodified. Provider names and logos belong to their owners. They identify an integration and do not imply a partnership or endorsement.

AdPulse includes no font files. It uses the fonts installed on the visitor's device.

The screenshots and demo data are synthetic. No customer data is included.
