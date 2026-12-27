# Meta Instagram Follows

AdPulse treats Meta Ads Instagram follows as a Meta-reported platform metric.

- They are not pixel or Conversions API events.
- Meta may return them as a dedicated field or via action-style arrays depending on API version, account setup, and reporting level.
- Historical availability is inconsistent. Some accounts return no follow metric at all, or only return it at campaign-level rather than ad set or ad-level.
- AdPulse fails open when the metric is missing: syncs and reports continue, and follower-specific overlays only apply when Meta returns attributable follow counts.
