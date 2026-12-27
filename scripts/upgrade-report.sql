-- Compare the saved report payload and its campaign rows across the upgrade.
SELECT 'runs', md5(string_agg(md5((to_jsonb(r) - 'snapshotAdFxKeys' - 'schedulerLeaseOwnerId')::text), '' ORDER BY id)) FROM public."ReportRun" r;
SELECT 'campaigns', md5(string_agg(md5(to_jsonb(c)::text), '' ORDER BY id)) FROM public."ReportCampaignRow" c;
