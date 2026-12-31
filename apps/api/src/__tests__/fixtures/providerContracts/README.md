# Provider contract fixtures

These files are **simulated**. They were written by hand from public documentation. No provider sent them, and no
test here talks to a provider. A passing contract test means that AdPulse builds the requests and reads the answers
as the documentation describes them. It does not show that a live account works. `docs/provider-support.md` lists
which integrations the hosted service uses, and which were checked live on this release.

`google-ads-v26.json` also holds a field list. That part takes 33 field names from the published
[v26 protocol definitions](https://github.com/googleapis/googleapis/tree/master/google/ads/googleads/v26), Copyright
2026 Google LLC, under the [Apache License 2.0](../../../../../../LICENSES/Apache-2.0.txt), so the test finds a report
query that asks for a field which v26 does not have. The names were selected and put into this JSON file. Everything
else in it is invented.

`tiktok-v1.3.json` lists the report rules and the metric names that AdPulse uses, as published on December 30, 2026.
